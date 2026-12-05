// Turns a scraped post (title + HTML/text + labels) into a kalaam record:
// title, category, shayar, reciter, lyrics (by script), media links.
// Sites format these very differently, so everything here is heuristic and
// every record carries `needs_review` reasons for a human pass before import.
import * as cheerio from 'cheerio';

// ── Text helpers ─────────────────────────────────────────────────────────────

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#038': '&', '#8211': '–', '#8212': '—', '#8216': '‘', '#8217': '’', '#8220': '“', '#8221': '”', '#8230': '…' };
export function decodeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => ENTITY['#' + d] ?? String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITY[n.toLowerCase()] ?? m);
}

const clean = (s) => decodeEntities(s).replace(/^[*_~\s]+|[*_~\s]+$/g, '').replace(/(^|\s)[*_~]+(?=\S)|(?<=\S)[*_~]+(?=\s|$)/g, '$1').replace(/[​-‏‪-‮﻿]/g, '').replace(/[ \t ]+/g, ' ').trim();

const BLOCKS = 'p, div, li, h1, h2, h3, h4, h5, h6, blockquote, tr, section, pre, article';
export const HARD_BREAK = '\u00a7\u00a7'; // marks an empty block (<div><br></div>, <p>&nbsp;</p>)

/** HTML → text; "\n\n" ends a block, HARD_BREAK marks an empty spacer block. */
export function htmlToText(html) {
  // Source newlines are just formatting; only tags decide line breaks.
  const $ = cheerio.load(String(html || '').replace(/\s*\n\s*/g, ' '), null, false);
  $('script, style, noscript, iframe, svg, button, form, nav, footer, hr, .sharedaddy, .jp-relatedposts, .epvc-post-count, .qrcswholewtapper, .wp-block-embed').remove();
  // Empty leaf blocks are deliberate stanza gaps.
  $(BLOCKS).each((_, el) => {
    const $el = $(el);
    if (!$el.find(BLOCKS).length && !$el.text().replace(/[\s\u00a0]+/g, '')) $el.replaceWith(`\n${HARD_BREAK}\n`);
  });
  $('br').replaceWith('\n');
  $(BLOCKS).each((_, el) => {
    $(el).prepend('\n').append('\n\n');
  });
  return $.root().text();
}

export function toLines(text) {
  return String(text || '').split(/\r?\n/).map(clean);
}

/**
 * Lines → stanzas. Normally a blank line separates stanzas; but when a site
 * puts every line in its own <p>/<div> (nearly all "stanzas" are one line),
 * only the explicit spacer blocks (HARD_BREAK) separate stanzas.
 */
function toStanzas(lines) {
  const split = (isBreak) => {
    const out = [];
    let cur = [];
    for (const l of lines) {
      if (isBreak(l)) {
        if (cur.length) out.push(cur);
        cur = [];
      } else if (l && l !== HARD_BREAK) cur.push(l);
    }
    if (cur.length) out.push(cur);
    return out;
  };
  const normal = split((l) => !l || l === HARD_BREAK);
  const singles = normal.filter((st) => st.length === 1).length;
  if (normal.length >= 6 && singles / normal.length >= 0.7) {
    const byHard = split((l) => l === HARD_BREAK);
    // No spacer blocks at all: group every 4 lines rather than 1 per stanza.
    if (byHard.length <= 1) {
      const flat = byHard[0] || [];
      const out = [];
      for (let i = 0; i < flat.length; i += 4) out.push(flat.slice(i, i + 4));
      return out;
    }
    return byHard;
  }
  return normal;
}

export function scriptOf(s) {
  const ar = (s.match(/[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/g) || []).length;
  const dev = (s.match(/[ऀ-ॿ]/g) || []).length;
  const lat = (s.match(/[a-z]/gi) || []).length;
  const max = Math.max(ar, dev, lat);
  if (!max) return 'other';
  return max === ar ? 'urdu' : max === dev ? 'hindi' : 'roman';
}

// ── Metadata lines ───────────────────────────────────────────────────────────

const SEP = String.raw`\s*(?:[:|=\-–—.]+|\bby\b)\s*`;
const POET_RE = new RegExp(String.raw`^(?:poet(?:ry)?|shayar|shair|sha'?ir|shaa?ir|kalam|kalaam|lyrics?|lyricist|written|writer|poet name)(?:\s+by)?${SEP}(.+)$`, 'i');
const POET_BARE_RE = /^poet\s+([A-Z][\w.'’ -]{2,60})$/; // "Poet John Shah"
const RECITER_BARE_RE = /^(?:(?:noh(?:a|ay|ey)|nau?ha|manqabat)\s+)?reciters?\s+([a-z][\w.'’ &-]{2,60})$/i; // "noha reciter farhan ali waris"
const RECITER_RE = new RegExp(String.raw`^(?:reciters?|recited|recitation|nau?ha\s*kh(?:u|w)?a(?:a)?n|nohay?\s*kh(?:u|w)?a(?:a)?n|manqabat\s*kh(?:u|w)?a(?:a)?n|marsiya\s*kh(?:u|w)?a(?:a)?n|vocals?|voice|singer|sung|presented|zakir)(?:\s+by)?${SEP}(.+)$`, 'i');
const SOZ_RE = new RegExp(String.raw`^(?:soz|tarz|composer|composition|composed|music|nauhagar|editing|edit|video|camera|dop|director|recording|recorded|mix(?:ing)?|mastering|production|produced|studio|label)(?:\s+by)?${SEP}(.+)$`, 'i');
const UR_POET_RE = /^(?:شاعر|کلام|شاعرِ اہلبیت|شاعر اہلبیت)\s*[:|\-–۔]\s*(.+)$/;
const UR_RECITER_RE = /^(?:نوحہ خواں|نوحہ خوان|منقبت خواں|مرثیہ خواں|آواز|نوحہ خواں حضرات)\s*[:|\-–۔]\s*(.+)$/;

const JUNK_RE = /^(noh(a|ay|ey)|nau?ha|manqabat|marsiya|kalaam?|kalam|title|salaam?)\s*[:=-]|^(noh(a|ay|ey)|nau?ha|manqabat)\b.*\b(19|20)\d{2}\b|\blyrics\b|^bismillah|^bis?mill?ah|^full (kalaam?|kalam|lyrics)$|^(qh?afiya|radeef|radif|bahr|behr|matla|maqta)\s*[:=-]|^(new|latest)\s+(noh(a|ay)|nau?ha|manqabat|marsiya|kalaam?|salaam?)\b|https?:\/\/|www\.|\.com\b|@\w|subscribe|follow us|stay with us|channel|e-?mail|cell\s*:|contact|whats ?app|copyright|©|strike|infringement|prohibited|all rights|download|instagram|facebook|tiktok|twitter|youtube|managed by|for booking|views\b|like,? share|share \/|social media|mobitising|^#|^\s*[-=_*•]{3,}\s*$/i;
// Lines describing the event/recording rather than verse.
const INFO_RE = /\b(19|20)\d{2}\b|\b14[0-9]{2}\b|\b(party|anjuman|sangat|imam ?bargah?|imambargah|hall|bazar|official|album|presents?|salar|records|studio|production|jaloos|juloos|markazi|ayyam|ayam|hijri|muharram ul haram|rajab ul murajab|jamadi ul|lyrics)\b|نیا نوحہ|انجمن|امام بارگاہ|ماتمی سنگت/i;

const PERSON_SPLIT = /\s*(?:,|&|\band\b|\bwith\b|\/|،|\+)\s*/i;

function cleanPerson(s) {
  return clean(s)
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/^[\s|:;,.\-–—]+/, '')
    .replace(/^(janab|jb\.?|mr\.?|syed\s+sahab)\s+/i, '')
    .replace(/\s+(new\s+)?(noh(a|ay|ey)s?|nau?has?|manqabat|marsiya|lyrics|official|(19|20)\d{2}|14\d\d)\b.*$/i, '')
    .replace(/[|:;,.\-–—]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const titleCase = (n) => (n === n.toLowerCase() ? n.replace(/\b\w/g, (c) => c.toUpperCase()) : n);

function splitPeople(s) {
  return String(s || '')
    .split(PERSON_SPLIT)
    .map(cleanPerson)
    .map(titleCase)
    .filter((n) => n.length >= 3 && n.length <= 60 && !/https?:|www\.|\d{4}/.test(n));
}

// ── Title / category ─────────────────────────────────────────────────────────

const CATEGORY_RULES = [
  ['marsiya', /\bmarsi(?:y|ya|yah|a|ah)s?\b|مرثیہ|मर्सिया/i],
  ['manqabat', /\bmanq(?:a|u)?bat(?:s)?\b|منقبت|मनक़बत|मनकबत/i],
  ['salaam', /\bsal(?:a|aa)m\b|سلام/i],
  ['qasida', /\bqas(?:e|i|ee)da\b|قصیدہ/i],
  ['nauha', /\bn(?:a|o|ou|au)u?h(?:a|ay|ey|e|ah)s?\b|\bnooha\b|نوحہ|नौहा|नोहा/i],
];

// Posts on kalaam blogs that aren't kalaams.
const NOT_KALAAM_RE = /\b(dua|duas|du'?a|ziyarat|ziarat|amaal|aamal|hadees|hadith|tafseer|majlis|speech|bayan|lecture|protest|article|history|biography|why|what is|wallpaper|status)\b/i;

// Used only when title/labels/URL say nothing: score the verses' vocabulary.
const MOOD = {
  nauha: /\b(pyas[ae]?|pyaas[ae]?|lash[ae]?|laash[ae]?|matam|maatam|ro(?:o|ye|te|ti|na)|aansu|ansu|girya|shaam|zindan|qaid|teer|khoon|shaheed|shahadat|maqtal|kafan|ghareeb|gham|hai hai|wa hussain|wahussaina|ujr[ae]|bain|sughra|sakina|asghar|akbar|alvida|alwida|dard)\b|ہائے|ماتم|پیاس|لاشہ|زنداں/gi,
  manqabat: /\b(midhat|qaseeda|qasida|maula|mola|haider|wiladat|viladat|mubarak|jashn|eid|madad|ya ali|ali ali|mushkil ?kusha|shaan|karam|marhaba|qasam|darbar|ghadeer|naad e ali|zindabad)\b|مولا|ولادت|مبارک/gi,
  naat: /\b(mustafa|muhammad|nabi|rasool|rasul|madina|madeene|sallallahu|salle ala|aaqa|sarkar|habib)\b/gi,
};
export function scoreCategory(text) {
  const score = Object.fromEntries(Object.entries(MOOD).map(([k, re]) => [k, (String(text).match(re) || []).length]));
  const [best, n] = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  if (n < 3) return null;
  return best; // 'naat' is not a Bayaaz category and gets filtered out
}

export function detectCategory(...texts) {
  const hay = texts.flat().filter(Boolean).join(' \n ');
  for (const [cat, re] of CATEGORY_RULES) if (re.test(hay)) return cat;
  return null;
}

const TITLE_NOISE_RE = /^(?:(?:new|latest|exclusive|official|full|hd|4k|live|old|best|famous|heart ?touching|most)\s+)*(?:noh(?:a|ay|ey|e)|nau?ha|nooha|manqabat|marsiya|marsia|salaam?|qasida|kalam|kalaam|soz|lyrics?|video|audio|mp3|official video|whatsapp status|status)?s?(?:\s+(?:19|20)\d{2})?(?:\s+\d{4})?$/i;
const LANG_NOISE_RE = /^(?:lyrics\s+)?(?:in\s+)?(?:english|urdu|hindi|roman|arabic|translation)(?:\s*(?:and|&|,)\s*(?:english|urdu|hindi|roman|arabic|translation))*$|لیرکس|لیریکس/i;
const DATE_RE = /\b(19|20)\d{2}\b|\b14\d\d\b|\b(muharram|moharram|rajab|ramzan|ramadan|safar|shaban|shawwal|jamadi|rabi|zilhaj|zilqad|ayyam|ayam|ashra|ashoor|chehlum|arbaeen|majlis|juloos|jaloos)\b|\b\d{1,2}(st|nd|rd|th)?\s+(muharram|safar|rajab|ramzan)/i;
const GROUP_RE = /\b(party|anjuman|sangat|brothers|sisters|group|ustad|haji|matami|hussaini?a? ?(?:hall|group))\b/i;

/**
 * Split "Reciter | Title | Noha | 2023 | 1444 Lyrics" into parts.
 * `knownPeople` (lowercase names) helps tell reciter segments from titles.
 */
export function parseTitle(raw, knownPeople = new Set()) {
  const t = clean(raw).replace(/\s+lyrics?$/i, '').replace(/^lyrics?\s*[:|-]\s*/i, '');
  const parts = t.split(/\s+[|I]\s+|\s*\|\s*|\s+[–—-]\s+/).map((p) => p.trim()).filter(Boolean);
  const people = [];
  const rest = [];
  const names = [...knownPeople].sort((a, b) => b.length - a.length);
  for (let i = 0; i < parts.length; i += 1) {
    for (const n of names) {
      const re = new RegExp(`(^|\\s|\\()${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|\\s|\\))`, 'i');
      const m = parts[i].match(re);
      if (m && parts[i].toLowerCase().trim() !== n) {
        people.push(parts[i].substr(m.index + m[1].length, n.length));
        parts[i] = (parts[i].slice(0, m.index) + ' ' + parts[i].slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
      }
    }
  }
  for (const p of parts) {
    if (!p) continue;
    const k = p.toLowerCase().replace(/\s+/g, ' ');
    if (TITLE_NOISE_RE.test(p) || LANG_NOISE_RE.test(p)) continue;
    if (knownPeople.has(k) || GROUP_RE.test(p)) people.push(p);
    else if (DATE_RE.test(p) && p.split(/\s+/).length <= 8) continue;
    else rest.push(p);
  }
  // Strip "Noha"/"New Noha" words glued to the title segment.
  const strip = (s) => s.replace(/\b(new|latest|exclusive|official)?\s*(noh(?:a|ay|ey)|nau?ha|manqabat|marsiya|salaam?)\s*(?:(19|20)\d{2})?\b/gi, ' ').replace(/\s+/g, ' ').replace(/^[\s:,-]+|[\s:,-]+$/g, '');
  const candidates = rest.map(strip).filter((s) => s.length >= 3);
  const best = candidates.sort((a, b) => b.length - a.length)[0] || strip(parts[0] || t) || t;
  const title = best.replace(/\s+lyrics?(\s+in\s+\w+)?$/i, '').replace(/\s*\(\s*\)\s*/g, ' ').trim();
  return { title, people };
}

// ── Lyrics + metadata from body ──────────────────────────────────────────────

/**
 * Pull shayar/reciter lines and the verse block out of a post body.
 * Returns { shayars, reciters, lyrics: {roman, urdu, hindi}, lineCount }.
 */
export function extractBody(text, { title = '' } = {}) {
  const shayars = [];
  const reciters = [];
  const kept = [];
  const titleKey = title.toLowerCase().replace(/[^a-z؀-ۿऀ-ॿ]+/g, '');

  for (const line of toLines(text)) {
    if (!line || line === HARD_BREAK) {
      kept.push(line);
      continue;
    }
    let m;
    if ((m = line.match(UR_POET_RE)) || ((m = line.match(POET_RE)) && m[1].length <= 60) || (m = line.match(POET_BARE_RE))) {
      shayars.push(...splitPeople(m[1]));
      continue;
    }
    if ((m = line.match(UR_RECITER_RE)) || ((m = line.match(RECITER_RE)) && m[1].length <= 80) || (m = line.match(RECITER_BARE_RE))) {
      reciters.push(...splitPeople(m[1]));
      continue;
    }
    if (SOZ_RE.test(line) && line.length <= 80) continue;
    if (JUNK_RE.test(line)) continue;
    if (/^#\S+/.test(line) || /^[\d\s:./-]+$/.test(line)) continue;
    const key = line.toLowerCase().replace(/[^a-z؀-ۿऀ-ॿ]+/g, '');
    if (titleKey && key.length > 8 && (key === titleKey || (key.includes(titleKey) && line.includes('|')))) continue;
    if (line.includes(' | ')) continue; // title-style meta lines
    kept.push(line);
  }

  const verse = toStanzas(kept).filter((st) => {
    const long = st.filter((l) => l.length > 110).length;
    if (long >= 1 && long / st.length >= 0.34) return false; // prose paragraph
    const info = st.filter((l) => INFO_RE.test(l)).length;
    if (info / st.length >= 0.4) return false; // venue/date/anjuman block
    return true;
  });

  const lyrics = { roman: [], urdu: [], hindi: [] };
  let lineCount = 0;
  for (const st of verse) {
    const groups = {};
    for (const l of st) {
      const script = scriptOf(l);
      if (lyrics[script]) (groups[script] ||= []).push(l);
    }
    for (const [script, ls] of Object.entries(groups)) {
      lyrics[script].push(ls.join('\n'));
      if (script === 'roman' || !groups.roman) lineCount += ls.length;
    }
  }
  return {
    shayars,
    reciters,
    lyrics: Object.fromEntries(Object.entries(lyrics).map(([k, v]) => [k, v.join('\n\n')])),
    lineCount,
  };
}

// ── Media links ──────────────────────────────────────────────────────────────

export function youtubeIds(s) {
  const ids = new Set();
  const re = /(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?(?:[^"'\s]*&)?v=|shorts\/|live\/|v\/)|youtu\.be\/)([\w-]{11})/g;
  let m;
  while ((m = re.exec(String(s || '')))) ids.add(m[1]);
  return [...ids];
}

export function audioLinks(s) {
  const out = new Set();
  const re = /https?:\/\/[^\s"'<>]+?(?:\.mp3|\.m4a|\.aac|\.ogg|\.wav)(?:\?[^\s"'<>]*)?|https?:\/\/(?:www\.)?soundcloud\.com\/(?!search)[^\s"'<>]+|https?:\/\/(?:www\.)?mediafire\.com\/file\/[^\s"'<>]+/gi;
  for (const m of String(s || '').match(re) || []) out.add(m.replace(/&amp;/g, '&'));
  return [...out];
}

// ── Record ───────────────────────────────────────────────────────────────────

const uniq = (arr) => {
  const seen = new Set();
  return arr.filter((x) => {
    const k = x.toLowerCase().replace(/\s+/g, ' ');
    if (!x || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/**
 * item: { sourceSite, sourceUrl, rawTitle, html?, text?, labels?, publishedAt?,
 *         lyrics?: {roman,urdu,hindi}, shayars?, reciters?, youtube?, audio?,
 *         defaultReciter?, category? }
 */
export function buildRecord(item, { defaultCategory = null, knownPeople = new Set(), minLines = 8 } = {}) {
  const review = [];
  const labels = item.labels || [];
  const slug = decodeURIComponent(String(item.sourceUrl || '').split(/[?#]/)[0].split('/').filter(Boolean).pop() || '').replace(/\.html?$/, '').replace(/[-_]+/g, ' ');
  const { title, people: titlePeople } = parseTitle(item.rawTitle || '', knownPeople);
  const text = item.text ?? htmlToText(item.html || '');
  const body = extractBody(text, { title: item.rawTitle || title });

  const lyrics = item.lyrics && Object.values(item.lyrics).some(Boolean) ? item.lyrics : body.lyrics;
  const lineCount = item.lyrics ? Object.values(item.lyrics).join('\n').split('\n').filter(Boolean).length : body.lineCount;

  const labelPeople = labels.filter((l) => knownPeople.has(l.toLowerCase()));
  let reciters = uniq([...(item.reciters || []), ...body.reciters]);
  if (!reciters.length) reciters = uniq([...titlePeople, ...labelPeople]);
  if (!reciters.length) {
    const s = ` ${slug.toLowerCase()} `;
    const hit = [...knownPeople].sort((a, b) => b.length - a.length).find((n) => s.includes(` ${n} `));
    if (hit) reciters = [hit.replace(/\b\w/g, (c) => c.toUpperCase())];
  }
  if (!reciters.length && item.defaultReciter) reciters = [item.defaultReciter];
  const shayars = uniq([...(item.shayars || []), ...body.shayars]);

  const titleish = `${item.rawTitle} ${slug}`;
  const explicit = item.category
    || (NOT_KALAAM_RE.test(titleish) && !detectCategory(item.rawTitle, labels, slug) ? 'other' : null)
    || detectCategory(item.rawTitle, labels, slug)
    || (/\bnaat\b/i.test(titleish) ? 'naat' : null);
  const versesText = Object.values(lyrics).join('\n');
  // The source's default only applies to text that actually reads like verse
  // (scored), never to articles/duas that happen to be on a nauha blog.
  const scored = explicit ? null : scoreCategory(versesText);
  const category = explicit || scored || (lineCount >= minLines * 2 && defaultCategory) || null;

  const yt = uniq([...(item.youtube || []), ...youtubeIds(item.html || ''), ...youtubeIds(text)]);
  const audio = uniq([...(item.audio || []), ...audioLinks(item.html || ''), ...audioLinks(text)]);

  if (!shayars.length) review.push('no shayar');
  if (!reciters.length) review.push('no reciter');
  if (shayars.length && reciters.length && shayars.every((s) => reciters.some((r) => r.toLowerCase() === s.toLowerCase()))) review.push('shayar same as reciter');
  if (!explicit) review.push('category guessed');
  if (yt.length > 1) review.push('several videos');

  return {
    title,
    category,
    shayar: shayars.join(', '),
    reciter: reciters.join(', '),
    lyrics_roman: lyrics.roman || '',
    lyrics_urdu: lyrics.urdu || '',
    lyrics_hindi: lyrics.hindi || '',
    youtube_url: yt[0] ? `https://www.youtube.com/watch?v=${yt[0]}` : '',
    audio_url: audio[0] || '',
    source_site: item.sourceSite,
    source_url: item.sourceUrl,
    published_at: item.publishedAt || '',
    has_lyrics: lineCount >= minLines,
    lyric_lines: lineCount,
    needs_review: review.join('; '),
  };
}
