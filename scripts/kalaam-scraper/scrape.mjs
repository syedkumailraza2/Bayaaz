#!/usr/bin/env node
// Bayaaz kalaam scraper — see README.md.
//
//   node scrape.mjs                      # all enabled sources
//   node scrape.mjs --sources nohawriteups --limit 200
//   node scrape.mjs --no-cache --delay 3000
//
// Writes (UTF-8 with BOM so Excel shows Urdu correctly):
//   docs/kalaams/kalaams.csv            records that have lyrics (ready to import)
//   docs/kalaams/kalaams-review.csv     lyrics, but the category was guessed
//   docs/kalaams/kalaams-no-lyrics.csv  title/people/video only (catalogue)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from './lib/http.mjs';
import { buildRecord, decodeEntities, htmlToText, toLines } from './lib/extract.mjs';
import { toCsv } from './lib/csv.mjs';
import wordpress from './sources/wordpress.mjs';
import blogger from './sources/blogger.mjs';
import html from './sources/html.mjs';
import youtube from './sources/youtube.mjs';

const ADAPTERS = { wordpress, blogger, html, youtube };
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

function args(argv) {
  const out = { sources: null, limit: Infinity, cache: true, delay: 1500, out: path.join(ROOT, 'docs/kalaams'), categories: 'nauha,marsiya,manqabat', config: path.join(HERE, 'sources.json') };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--sources') out.sources = next().split(',');
    else if (a === '--limit') out.limit = Number(next());
    else if (a === '--no-cache') out.cache = false;
    else if (a === '--delay') out.delay = Number(next());
    else if (a === '--out') out.out = path.resolve(next());
    else if (a === '--categories') out.categories = next();
    else if (a === '--config') out.config = path.resolve(next());
    else if (a === '-h' || a === '--help') {
      console.log(fs.readFileSync(path.join(HERE, 'README.md'), 'utf8'));
      process.exit(0);
    } else {
      console.error(`Unknown option ${a} (try --help)`);
      process.exit(1);
    }
  }
  return out;
}

const COLUMNS = ['title', 'category', 'shayar', 'reciter', 'lyrics_roman', 'lyrics_urdu', 'lyrics_hindi', 'youtube_url', 'audio_url', 'source_site', 'source_url', 'published_at', 'needs_review'];

const keyOf = (r) => `${r.title.toLowerCase().replace(/[^a-z0-9؀-ۿऀ-ॿ]+/g, '')}|${(r.reciter.split(',')[0] || '').toLowerCase().replace(/[^a-z0-9]+/g, '')}`;

/** Same kalaam from two sources: keep the one with more lyrics, fill gaps from the other. */
function merge(a, b) {
  const [win, lose] = a.lyric_lines >= b.lyric_lines ? [a, b] : [b, a];
  const out = { ...win };
  for (const c of COLUMNS) if (!out[c] && lose[c]) out[c] = lose[c];
  if (lose.source_url !== win.source_url) out.also_at = [win.also_at, lose.source_url].filter(Boolean).join(' ');
  return out;
}

async function main() {
  const opt = args(process.argv.slice(2));
  const config = JSON.parse(fs.readFileSync(opt.config, 'utf8'));
  const wanted = new Set(opt.categories.split(',').map((s) => s.trim()).filter(Boolean));
  const http = createClient({ cacheDir: path.join(HERE, '.cache'), delayMs: opt.delay, useCache: opt.cache });
  const knownPeople = new Set((config.knownReciters || []).map((n) => n.toLowerCase()));

  const verseFromHtml = (h) => toLines(htmlToText(h)).join('\n').replace(/\n{3,}/g, '\n\n').trim();

  const byKey = new Map();
  const stats = {};
  const sources = config.sources.filter((s) => (opt.sources ? opt.sources.includes(s.id) : s.enabled !== false));
  if (!sources.length) {
    console.error('No sources selected. Ids in sources.json:', config.sources.map((s) => s.id).join(', '));
    process.exit(1);
  }

  for (const src of sources) {
    const adapter = ADAPTERS[src.type];
    if (!adapter) {
      console.error(`${src.id}: unknown type "${src.type}"`);
      continue;
    }
    console.error(`\n▶ ${src.id} (${src.type}) ${src.url || ''}`);
    const st = (stats[src.id] = { seen: 0, lyrics: 0, catalogue: 0, skippedCategory: 0 });
    const ctx = {
      http,
      decode: decodeEntities,
      verseFromHtml,
      log: (m) => console.error(m),
      progress: (m) => console.error(`  … ${m} (${st.seen} posts so far)`),
    };
    try {
      for await (const item of adapter(src, ctx)) {
        st.seen += 1;
        const rec = buildRecord({ ...item, sourceSite: src.id }, { defaultCategory: src.defaultCategory || null, knownPeople, minLines: config.minLyricLines || 8 });
        // Names from explicit "Reciter:" lines teach the title parser.
        for (const r of rec.reciter.split(', ').filter(Boolean)) knownPeople.add(r.toLowerCase());
        if (!rec.category || !wanted.has(rec.category)) {
          st.skippedCategory += 1;
        } else if (!rec.title) {
          st.skippedCategory += 1;
        } else {
          rec.has_lyrics ? (st.lyrics += 1) : (st.catalogue += 1);
          const k = keyOf(rec);
          byKey.set(k, byKey.has(k) ? merge(byKey.get(k), rec) : rec);
        }
        if (st.seen >= opt.limit) break;
      }
    } catch (err) {
      console.error(`  ${src.id} stopped: ${err.stack || err.message}`);
    }
    console.error(`  ✓ ${src.id}: ${st.seen} posts → ${st.lyrics} with lyrics, ${st.catalogue} without, ${st.skippedCategory} other categories`);
  }

  const all = [...byKey.values()].sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title));
  // Guessed categories need a human decision before import.
  const guessed = (r) => /category guessed/.test(r.needs_review);
  const withLyrics = all.filter((r) => r.has_lyrics && !guessed(r));
  const review = all.filter((r) => r.has_lyrics && guessed(r));
  const without = all.filter((r) => !r.has_lyrics);
  fs.mkdirSync(opt.out, { recursive: true });
  const cols = [...COLUMNS, 'also_at'];
  fs.writeFileSync(path.join(opt.out, 'kalaams.csv'), toCsv(withLyrics, cols));
  fs.writeFileSync(path.join(opt.out, 'kalaams-review.csv'), toCsv(review, cols));
  fs.writeFileSync(path.join(opt.out, 'kalaams-no-lyrics.csv'), toCsv(without, cols.filter((c) => !c.startsWith('lyrics_'))));

  const count = (rows) => Object.entries(rows.reduce((m, r) => ((m[r.category] = (m[r.category] || 0) + 1), m), {})).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
  console.error(`\nWrote ${path.relative(process.cwd(), path.join(opt.out, 'kalaams.csv'))}: ${withLyrics.length} kalaams (${count(withLyrics)})`);
  console.error(`Wrote ${path.relative(process.cwd(), path.join(opt.out, 'kalaams-review.csv'))}: ${review.length} kalaams with a guessed category — check before importing (${count(review)})`);
  console.error(`Wrote ${path.relative(process.cwd(), path.join(opt.out, 'kalaams-no-lyrics.csv'))}: ${without.length} entries without lyrics (${count(without)})`);
  console.error(`Needs review: ${withLyrics.filter((r) => r.needs_review).length} of ${withLyrics.length} — see the needs_review column.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
