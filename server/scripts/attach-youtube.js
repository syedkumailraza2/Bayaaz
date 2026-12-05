#!/usr/bin/env node
/**
 * Find a YouTube recitation for kalaams that have no reference audio/video
 * and attach it as a link-only YouTube reference (same as the web admin).
 *
 *   YOUTUBE_API_KEY=... node scripts/attach-youtube.js            # dry run
 *   YOUTUBE_API_KEY=... node scripts/attach-youtube.js --apply
 *   ... --limit 20         # at most N searches this run
 *
 * Uses the official YouTube Data API (search.list = 100 quota units; the
 * free daily quota is 10,000, so ~95 searches/day). Results are cached in
 * docs/kalaams/youtube-search-cache.json, so re-runs never repeat a search;
 * when the quota runs out it stops and you re-run the next day.
 *
 * Only confident matches are attached (title words match, and the reciter
 * matches when the kalaam has one). The rest go to
 * docs/kalaams/youtube-review.csv with the best candidate for a human check.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Kalaam = require('../model/Kalaam');
const { watchUrl } = require('../services/youtube');

const KEY = process.env.YOUTUBE_API_KEY;
const APPLY = process.argv.includes('--apply');
const limitArg = process.argv.indexOf('--limit');
const LIMIT = limitArg > 0 ? Number(process.argv[limitArg + 1]) : Infinity;
const OUT_DIR = path.join(__dirname, '..', '..', 'docs', 'kalaams');
const CACHE = path.join(OUT_DIR, 'youtube-search-cache.json');

const CATEGORY_WORD = { nauha: 'noha', marsiya: 'marsiya', qasida: 'manqabat', qata: 'qata' };
const STOP = new Set(['e', 'a', 'ae', 'ke', 'ki', 'ka', 'ko', 'se', 'me', 'mein', 'main', 'hai', 'hain', 'ho', 'o', 'as', 'sa', 'the', 'noha', 'nauha', 'nohay', 'manqabat', 'lyrics', 'official', 'video', 'new', 'hd']);

const decode = (s) => String(s || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
// Roman Urdu spellings vary (hussain/husain, zehra/zahra): compare loosely.
const norm = (w) => w.toLowerCase()
  .replace(/[^a-z0-9]/g, '')
  .replace(/(.)\1+/g, '$1')
  .replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/aa/g, 'a')
  .replace(/z(e|a)h?r/g, 'zahr').replace(/ey$|ay$/g, 'e');
const words = (s) => decode(s).split(/[^A-Za-z0-9']+/).map(norm).filter((w) => w.length > 1 && !STOP.has(w));

function titleScore(kalaamTitle, videoTitle) {
  const want = [...new Set(words(kalaamTitle))];
  if (!want.length) return 0;
  const have = new Set(words(videoTitle));
  return want.filter((w) => have.has(w)).length / want.length;
}

function reciterMatch(reciters, snippet) {
  if (!reciters.length) return null; // unknown → not required
  const hay = new Set(words(`${snippet.title} ${snippet.channelTitle} ${snippet.description}`));
  return reciters.some((r) => {
    const ws = words(r);
    return ws.length && ws.filter((w) => hay.has(w)).length / ws.length >= 0.6;
  });
}

async function search(q) {
  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=5&q=${encodeURIComponent(q)}&key=${KEY}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = body?.error?.errors?.[0]?.reason || res.status;
    const err = new Error(`YouTube API: ${reason}`);
    err.quota = reason === 'quotaExceeded' || reason === 'dailyLimitExceeded';
    throw err;
  }
  return (body.items || []).map((it) => ({ id: it.id.videoId, ...it.snippet, title: decode(it.snippet.title) }));
}

const csvCell = (v) => (/[",\r\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''));

(async () => {
  if (!KEY) {
    console.error('Set YOUTUBE_API_KEY (YouTube Data API v3 key) — see scripts/kalaam-scraper/README.md.');
    process.exit(1);
  }
  const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {};
  await mongoose.connect(process.env.MONGO_URI);
  const todo = await Kalaam.find({ isPublic: true, $or: [{ referenceAudio: null }, { referenceAudio: { $exists: false } }] })
    .select('title category reciters shayars').sort({ createdAt: 1 }).lean();
  console.log(`${todo.length} public kalaams without reference media`);

  const attached = [];
  const review = [];
  let searches = 0;
  for (const k of todo) {
    const reciters = (k.reciters || []).map((p) => p.name);
    const q = [k.title, reciters[0], CATEGORY_WORD[k.category]].filter(Boolean).join(' ');
    let results = cache[q];
    if (!results) {
      if (searches >= LIMIT) continue;
      try {
        results = await search(q);
      } catch (err) {
        if (err.quota) {
          console.log('Daily YouTube quota used up — re-run tomorrow to continue (finished searches are cached).');
          break;
        }
        console.log(`  ${k.title}: ${err.message}`);
        continue;
      }
      searches += 1;
      cache[q] = results;
      fs.writeFileSync(CACHE, JSON.stringify(cache, null, 1));
    }

    const scored = results.map((v) => ({ v, t: titleScore(k.title, v.title), r: reciterMatch(reciters, v) }))
      .sort((a, b) => (b.t + (b.r ? 0.3 : 0)) - (a.t + (a.r ? 0.3 : 0)));
    const best = scored[0];
    const confident = best && best.t >= 0.75 && best.r !== false;
    const row = { id: String(k._id), title: k.title, reciter: reciters.join(', '), query: q, video: best ? watchUrl(best.v.id) : '', video_title: best?.v.title || '', channel: best?.v.channelTitle || '', title_match: best ? best.t.toFixed(2) : '', reciter_match: best ? String(best.r) : '' };
    if (confident) {
      attached.push(row);
      if (APPLY) {
        await Kalaam.updateOne({ _id: k._id, referenceAudio: null }, {
          $set: { referenceAudio: { url: watchUrl(best.v.id), sourceType: 'youtube', sourceUrl: watchUrl(best.v.id), durationMs: 0, extension: '', uploadedAt: new Date() } },
        });
      }
    } else review.push(row);
  }

  const cols = ['id', 'title', 'reciter', 'video', 'video_title', 'channel', 'title_match', 'reciter_match', 'query'];
  fs.writeFileSync(path.join(OUT_DIR, 'youtube-review.csv'), '﻿' + [cols.join(','), ...review.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n') + '\r\n');
  console.log(`${searches} new searches (${searches * 100} quota units)`);
  console.log(`${APPLY ? 'Attached' : 'Would attach'} ${attached.length} confident matches:`);
  for (const r of attached) console.log(`  ✓ ${r.title}  →  ${r.video_title} [${r.channel}]`);
  console.log(`${review.length} unsure → docs/kalaams/youtube-review.csv`);
  if (!APPLY) console.log('\nDry run — nothing written. Re-run with --apply.');
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
