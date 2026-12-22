#!/usr/bin/env node
// Build a review-only, DB-shaped qasida export from scraped Roman Urdu lyrics.
// Nothing is written to MongoDB. A YouTube result is required for every row.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const require = createRequire(import.meta.url);
require('../../server/node_modules/dotenv').config({ path: path.join(ROOT, 'server/.env') });

const OUT = path.join(ROOT, 'docs/kalaams/qasida-review.json');
const SEARCH_API = 'https://www.googleapis.com/youtube/v3/search';
const VIDEOS_API = 'https://www.googleapis.com/youtube/v3/videos';

function parseArgs(argv) {
  const out = { limit: Infinity, author: null, output: OUT, topic: '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--limit') out.limit = Number(argv[++i]);
    else if (argv[i] === '--author') out.author = argv[++i];
    else if (argv[i] === '--out') out.output = path.resolve(argv[++i]);
    else if (argv[i] === '--topic') out.topic = argv[++i];
  }
  return out;
}

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i += 1) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { cell += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const header = rows.shift() || [];
  return rows.filter(r => r.length > 1).map(r => Object.fromEntries(header.map((key, i) => [key, r[i] || ''])));
}

function stanzas(text) {
  return String(text || '').split(/\n\s*\n/).map((block, i) => ({
    stanzaNumber: i + 1,
    lines: block.split(/\n/).map(line => line.trim()).filter(Boolean),
  })).filter(stanza => stanza.lines.length);
}

function tokens(value) {
  return new Set(String(value || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(token => token.length > 2 && !['qasida', 'qasida', 'manqabat', 'lyrics', 'official', 'video'].includes(token)));
}

function overlap(a, b) {
  if (!a.size || !b.size) return 0;
  let count = 0;
  for (const token of a) if (b.has(token)) count += 1;
  return count / Math.max(a.size, 1);
}

function scoreVideo(row, item, rank) {
  const sourceTitle = tokens(row.title);
  const candidateTitle = tokens(item.snippet?.title);
  const reciter = tokens(row.reciter);
  const haystack = String(item.snippet?.title || '').toLowerCase();
  return overlap(sourceTitle, candidateTitle) * 0.65
    + overlap(reciter, candidateTitle) * 0.25
    + (/qasida|manqabat|qaseeda/.test(haystack) ? 0.08 : 0)
    + Math.max(0, 0.02 - rank * 0.004);
}

function matchesTopic(row, topic) {
  if (!topic) return true;
  const text = `${row.title} ${row.lyrics_roman}`.toLowerCase();
  if (topic.toLowerCase().includes('13') && topic.toLowerCase().includes('rajab')) {
    return /(?:13|terah|tera|tehra)\s+(?:13\s+)?rajab|rajab\s+(?:13|terah|tera|tehra)/i.test(text);
  }
  return text.includes(topic.toLowerCase());
}

function isoDurationToMs(value) {
  const match = String(value || '').match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return 0;
  return ((Number(match[1] || 0) * 3600) + (Number(match[2] || 0) * 60) + Number(match[3] || 0)) * 1000;
}

async function youtubeSearch(query, key) {
  const url = new URL(SEARCH_API);
  url.search = new URLSearchParams({ part: 'snippet', type: 'video', maxResults: '5', q: query, key }).toString();
  const response = await fetch(url);
  if (!response.ok) throw new Error(`YouTube search failed (${response.status})`);
  return (await response.json()).items || [];
}

async function videoDurations(ids, key) {
  if (!ids.length) return new Map();
  const url = new URL(VIDEOS_API);
  url.search = new URLSearchParams({ part: 'contentDetails', id: ids.join(','), key }).toString();
  const response = await fetch(url);
  if (!response.ok) throw new Error(`YouTube details failed (${response.status})`);
  return new Map(((await response.json()).items || []).map(item => [item.id, isoDurationToMs(item.contentDetails?.duration)]));
}

function dbRecord(row, video, durationMs, author) {
  const videoId = video.id.videoId;
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  return {
    title: row.title.trim(),
    category: 'qasida',
    content: stanzas(row.lyrics_roman),
    year: null,
    isPublic: false,
    author: author || null,
    poet: row.shayar || null,
    shayars: [],
    reciters: [],
    tags: [],
    referenceAudio: {
      url,
      sourceType: 'youtube',
      sourceUrl: url,
      durationMs,
      extension: '',
      uploadedAt: new Date().toISOString(),
    },
    _review: {
      lyricsSource: row.source_url,
      lyricsSourceSite: row.source_site,
      reciter: row.reciter || null,
      shayar: row.shayar || null,
      youtubeTitle: video.snippet?.title || '',
      youtubeChannel: video.snippet?.channelTitle || '',
      youtubeVideoId: videoId,
      scraperNotes: row.needs_review || null,
    },
  };
}

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new Error('YOUTUBE_API_KEY is missing from server/.env');
  const files = ['kalaams.csv', 'kalaams-review.csv'].map(name => path.join('/private/tmp/bayaaz-qasida-scrape', name));
  const rows = files.flatMap(file => fs.existsSync(file) ? parseCsv(fs.readFileSync(file, 'utf8')) : [])
    .filter(row => row.category === 'manqabat' && row.lyrics_roman && !/[\u0600-\u06ff\u0900-\u097f]/.test(row.lyrics_roman) && matchesTopic(row, opt.topic))
    .filter((row, index, all) => all.findIndex(other => other.title.trim().toLowerCase() === row.title.trim().toLowerCase()) === index)
    .slice(0, opt.limit);
  if (!rows.length) throw new Error('No Roman Urdu manqabat/qasida rows found in the scrape output.');

  const found = [];
  for (const [index, row] of rows.entries()) {
    const query = [opt.topic, row.title, row.reciter, 'qasida'].filter(Boolean).join(' ');
    try {
      const candidates = await youtubeSearch(query, key);
      const ranked = candidates.map((item, rank) => ({ item, score: scoreVideo(row, item, rank) })).sort((a, b) => b.score - a.score);
      const best = ranked[0];
      if (best?.item?.id?.videoId) found.push({ row, video: best.item, score: best.score });
      console.error(`[${index + 1}/${rows.length}] ${best ? 'video found' : 'no video'} — ${row.title}`);
    } catch (error) {
      console.error(`[${index + 1}/${rows.length}] YouTube error — ${row.title}: ${error.message}`);
    }
  }

  const durations = await videoDurations(found.map(entry => entry.video.id.videoId), key);
  const records = found.map(entry => dbRecord(entry.row, entry.video, durations.get(entry.video.id.videoId) || 0, opt.author));
  fs.mkdirSync(path.dirname(opt.output), { recursive: true });
  fs.writeFileSync(opt.output, `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    criteria: 'Roman Urdu lyrics, category qasida, and a YouTube Data API video result; review before import.',
    count: records.length,
    records,
  }, null, 2)}\n`);
  console.error(`\nWrote ${records.length} review records to ${path.relative(ROOT, opt.output)}`);
  console.error('Nothing was written to MongoDB. Remove _review and resolve author/person IDs before importing.');
}

main().catch(error => { console.error(error.stack || error.message); process.exit(1); });
