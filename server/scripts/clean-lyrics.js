#!/usr/bin/env node
/**
 * One-off clean-up of kalaam lyrics already in the database.
 *
 *   node scripts/clean-lyrics.js                         # dry run: shows what would change
 *   node scripts/clean-lyrics.js --apply --backup b.json # writes; saves the old lyrics first
 *
 * 1. Roman Urdu spelling (services/lyrics.js): "ghuT" → "ghut", "meiN" →
 *    "mein", "kay" → "ke", "say" → "se" …  Titles are left alone so page
 *    addresses don't change.
 * 2. Urdu / Hindi script lyrics: copied from the scraper CSV
 *    (docs/kalaams/kalaams.csv) for kalaams listed in docs/kalaams/imported.csv.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Kalaam = require('../model/Kalaam');
const { normalizeContent } = require('../services/lyrics');

const ROOT = path.join(__dirname, '..', '..');
const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const BACKUP = args.includes('--backup') ? path.resolve(args[args.indexOf('--backup') + 1]) : null;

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

const stanzas = (text) => String(text || '')
  .split(/\n\s*\n/)
  .map((st) => st.split('\n').map((l) => l.trim()).filter(Boolean))
  .filter((lines) => lines.length)
  .map((lines, i) => ({ stanzaNumber: i + 1, lines }));

const plain = (content) => JSON.stringify((content || []).map((s) => s.lines));

// kalaam id → { urdu, hindi } text from the scraper CSV.
function scriptsFromCsv() {
  const csv = path.join(ROOT, 'docs/kalaams/kalaams.csv');
  const imported = path.join(ROOT, 'docs/kalaams/imported.csv');
  if (!fs.existsSync(csv) || !fs.existsSync(imported)) return new Map();
  const rows = parseCsv(fs.readFileSync(csv, 'utf8'));
  const map = new Map();
  for (const m of parseCsv(fs.readFileSync(imported, 'utf8'))) {
    const r = rows[Number(m.row) - 2];
    if (!r || r.title.trim() !== m.title.trim()) continue; // CSV changed since import
    map.set(m.kalaam_id, { urdu: r.lyrics_urdu, hindi: r.lyrics_hindi, roman: r.lyrics_roman });
  }
  return map;
}

(async () => {
  if (APPLY && !BACKUP) throw new Error('--apply needs --backup <file> for the old lyrics');
  await mongoose.connect(process.env.MONGO_URI);
  const scripts = scriptsFromCsv();
  const kalaams = await Kalaam.find({}, 'title content contentUrdu contentHindi');

  const changes = [];
  for (const k of kalaams) {
    const set = {};
    for (const field of ['content', 'contentUrdu', 'contentHindi']) {
      if (!Array.isArray(k[field]) || !k[field].length) continue;
      const cleaned = normalizeContent(k[field].map((s) => ({ stanzaNumber: s.stanzaNumber, lines: [...s.lines] })));
      if (plain(cleaned) !== plain(k[field])) set[field] = cleaned;
    }

    const src = scripts.get(String(k._id));
    // Only when the main text is the Roman version (so it's an extra script).
    if (src?.roman) {
      if (src.urdu && !k.contentUrdu?.length) set.contentUrdu = stanzas(src.urdu);
      if (src.hindi && !k.contentHindi?.length) set.contentHindi = stanzas(src.hindi);
    }
    if (Object.keys(set).length) changes.push({ k, set });
  }

  const n = (key) => changes.filter((c) => c.set[key]).length;
  console.log(`${kalaams.length} kalaams; ${changes.length} to update`);
  console.log(`  main text normalized: ${n('content')}, Urdu normalized/added: ${n('contentUrdu')}, Hindi normalized/added: ${n('contentHindi')}`);
  for (const { k, set } of changes.filter((c) => c.set.content).slice(0, 8)) {
    const before = k.content.flatMap((s) => s.lines);
    const after = set.content.flatMap((s) => s.lines);
    const i = before.findIndex((l, j) => l !== after[j]);
    console.log(`  - ${k.title}\n      ${before[i]}\n    → ${after[i]}`);
  }

  if (!APPLY) {
    console.log('\nDry run — nothing written. Re-run with --apply --backup <file>.');
    await mongoose.disconnect();
    return;
  }

  fs.writeFileSync(BACKUP, JSON.stringify(changes.map(({ k }) => ({
    _id: String(k._id),
    content: k.content,
    contentUrdu: k.contentUrdu ?? null,
    contentHindi: k.contentHindi ?? null,
  })), null, 1));
  console.log(`\nBackup of ${changes.length} kalaams → ${BACKUP}`);
  // updateOne keeps updatedAt (timestamps) moving, so the website refreshes.
  for (const { k, set } of changes) await Kalaam.updateOne({ _id: k._id }, { $set: set });
  console.log(`Updated ${changes.length} kalaams.`);
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err.message);
  await mongoose.disconnect();
  process.exit(1);
});
