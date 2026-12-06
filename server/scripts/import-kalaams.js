#!/usr/bin/env node
/**
 * Import scraped kalaams (scripts/kalaam-scraper → docs/kalaams/kalaams.csv).
 *
 *   node scripts/import-kalaams.js                 # dry run
 *   node scripts/import-kalaams.js --apply         # write to MONGO_URI
 *   node scripts/import-kalaams.js --file other.csv --author someone@x.com
 *
 * - manqabat → qasida (no manqabat category yet).
 * - Shayar / reciter are optional: only the people a row has are attached.
 *   Missing people are created in the People table.
 * - Skips rows whose title + category already exist, so re-runs are safe.
 * - Writes docs/kalaams/imported.csv (csv row → new kalaam id) on --apply.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Kalaam = require('../model/Kalaam');
const Person = require('../model/Person');
const User = require('../model/User');
const { youtubeId, watchUrl } = require('../services/youtube');
const { normalizeContent } = require('../services/lyrics');

const ROOT = path.join(__dirname, '..', '..');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const APPLY = args.includes('--apply');
const FILE = path.resolve(opt('--file', path.join(ROOT, 'docs/kalaams/kalaams.csv')));
const AUTHOR = opt('--author', 'syedkumailraza28@gmail.com');

const CATEGORY_MAP = { nauha: 'nauha', marsiya: 'marsiya', manqabat: 'qasida', qasida: 'qasida', qata: 'qata' };

// Same person, different spellings seen in the scraped data.
const ALIASES = {
  'syed nadeem raza sarwar': 'Nadeem Sarwar',
};

function parseCsv(text) {
  const t = text.replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    if (q) {
      if (c === '"') {
        if (t[i + 1] === '"') { cur += '"'; i += 1; } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\r') { /* CRLF */ }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const head = rows.shift();
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((k, i) => [k, r[i] ?? ''])));
}

function tidyName(raw) {
  let n = String(raw || '')
    .replace(/^.*\blyrics\b\s*/i, '') // "Jab … Hai Lyrics Kazmi Brothers" → "Kazmi Brothers"
    .replace(/\s+(new\s+)?(noh(a|ay|ey)s?|nau?has?|manqabat|marsiya|lyrics|official|(19|20)\d{2}|14\d\d)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (n === n.toUpperCase() || n === n.toLowerCase()) n = n.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  n = n.replace(/\b(Ali|Hasan|Mir|Raza|Abbas) (\w)/g, (m, a, b) => `${a} ${b.toUpperCase()}`); // "Farhan Ali waris"
  return ALIASES[n.toLowerCase()] || n;
}

const names = (s) => [...new Set(String(s || '').split(',').map(tidyName).filter((n) => n.length >= 3))];

// Lyrics text (blank line between stanzas) → [{ stanzaNumber, lines }].
function stanzas(text) {
  return String(text || '')
    .split(/\n\s*\n/)
    .map((st) => st.split('\n').map((l) => l.trim()).filter(Boolean))
    .filter((lines) => lines.length)
    .map((lines, i) => ({ stanzaNumber: i + 1, lines }));
}

// Main text: Roman Urdu (spelling cleaned up), else Urdu, else Hindi.
function toContent(row) {
  return normalizeContent(stanzas(row.lyrics_roman || row.lyrics_urdu || row.lyrics_hindi));
}

// Extra scripts, only when they aren't already the main text.
function extraScripts(row) {
  const out = {};
  if (row.lyrics_roman && row.lyrics_urdu) out.contentUrdu = stanzas(row.lyrics_urdu);
  if ((row.lyrics_roman || row.lyrics_urdu) && row.lyrics_hindi) out.contentHindi = stanzas(row.lyrics_hindi);
  return out;
}

(async () => {
  const rows = parseCsv(fs.readFileSync(FILE, 'utf8'));
  await mongoose.connect(process.env.MONGO_URI);
  const author = await User.findOne({ email: AUTHOR });
  if (!author) throw new Error(`No user ${AUTHOR}`);

  const existing = new Set((await Kalaam.find({}, 'title category').lean())
    .map((k) => `${k.category}|${k.title.toLowerCase().trim()}`));

  const plan = [];
  const skipped = [];
  for (const [i, row] of rows.entries()) {
    const category = CATEGORY_MAP[row.category];
    const content = toContent(row);
    const title = row.title.trim();
    const key = `${category}|${title.toLowerCase()}`;
    if (!category) { skipped.push([i, title, `category ${row.category}`]); continue; }
    if (!content.length) { skipped.push([i, title, 'no lyrics']); continue; }
    if (existing.has(key)) { skipped.push([i, title, 'already in DB']); continue; }
    existing.add(key);
    const reciters = names(row.reciter);
    let shayars = names(row.shayar);
    // The source copied the reciter into the poet field — not real data.
    if (/shayar same as reciter/.test(row.needs_review)) shayars = shayars.filter((s) => !reciters.includes(s));
    plan.push({ i, row, title, category, content, shayars, reciters });
  }

  const newPeople = new Set();
  for (const p of plan) {
    for (const n of [...p.shayars, ...p.reciters]) if (!(await Person.resolve(n))) newPeople.add(n);
  }
  const by = (k) => plan.reduce((m, p) => ((m[p[k]] = (m[p[k]] || 0) + 1), m), {});
  console.log(`${rows.length} rows in ${path.relative(process.cwd(), FILE)}`);
  console.log(`→ import ${plan.length}:`, by('category'));
  console.log(`  with shayar ${plan.filter((p) => p.shayars.length).length}, with reciter ${plan.filter((p) => p.reciters.length).length}, with neither ${plan.filter((p) => !p.shayars.length && !p.reciters.length).length}, with YouTube ${plan.filter((p) => youtubeId(p.row.youtube_url)).length}`);
  console.log(`  new people (${newPeople.size}): ${[...newPeople].join(', ') || '—'}`);
  console.log(`→ skip ${skipped.length}`);
  for (const [, t, why] of skipped) console.log(`    - ${t} (${why})`);

  if (!APPLY) {
    console.log('\nDry run — nothing written. Re-run with --apply.');
    await mongoose.disconnect();
    return;
  }

  const log = [['row', 'title', 'category', 'kalaam_id', 'source_url']];
  for (const p of plan) {
    const k = new Kalaam({
      title: p.title,
      category: p.category,
      content: p.content,
      ...extraScripts(p.row),
      isPublic: true,
      author: author._id,
      tags: [],
    });
    k.shayars = await Person.refsFromNames(p.shayars, { create: true });
    k.reciters = await Person.refsFromNames(p.reciters, { create: true });
    k.poet = k.shayars.map((s) => s.name).join(', ') || undefined;
    const yt = youtubeId(p.row.youtube_url);
    if (yt) {
      k.referenceAudio = { url: watchUrl(yt), sourceType: 'youtube', sourceUrl: watchUrl(yt), durationMs: 0, extension: '', uploadedAt: new Date() };
    }
    await k.save();
    log.push([p.i + 2, p.title, p.category, String(k._id), p.row.source_url]);
  }
  const out = path.join(path.dirname(FILE), 'imported.csv');
  const cell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const prev = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').replace(/^﻿/, '').split('\r\n').slice(1).filter(Boolean) : [];
  fs.writeFileSync(out, '﻿' + [log[0].join(','), ...prev, ...log.slice(1).map((r) => r.map(cell).join(','))].join('\r\n') + '\r\n');
  console.log(`\nImported ${plan.length} kalaams. Ids → ${path.relative(process.cwd(), out)}`);
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
