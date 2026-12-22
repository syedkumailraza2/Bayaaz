const crypto = require('crypto');
const axios = require('axios');
const Kalaam = require('../model/Kalaam');
const Enrichment = require('../model/KalaamEnrichment');
const Duplicate = require('../model/KalaamDuplicate');

const TAXONOMY = ['Nauha', 'Manqabat', 'Qasida', 'Marsiya', 'Salam', 'Hamd', 'Naat', 'Other'];
const ALLOWED_TAGS = ['Muharram', 'Ashura', 'Arbaeen', 'Ayyam-e-Fatima', 'Eid-e-Ghadeer', 'Imam Hussain', 'Imam Ali', 'Bibi Fatima', 'Hazrat Abbas', 'Ahlulbayt'];
const clamp = (n) => Math.max(0, Math.min(1, n));
const textOf = (stanzas) => (stanzas || []).flatMap(s => s.lines || []).join('\n');
const normalize = (value) => String(value || '').normalize('NFKC').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim().toLowerCase();
const compact = (value) => normalize(value).replace(/[\p{P}\p{S}]/gu, '').replace(/\s+/g, '');

function detectLanguage(title, lyrics) {
  const text = `${title} ${lyrics}`;
  const counts = {
    Arabic: (text.match(/[\u0600-\u06ff\u0750-\u077f]/g) || []).length,
    Hindi: (text.match(/[\u0900-\u097f]/g) || []).length,
    Gujarati: (text.match(/[\u0a80-\u0aff]/g) || []).length,
    Latin: (text.match(/[A-Za-z]/g) || []).length,
  };
  const total = Math.max(1, text.replace(/\s/g, '').length);
  if (counts.Hindi / total > .12) return { language: 'Hindi', script: 'Devanagari', isTransliteration: false, confidence: clamp(counts.Hindi / total + .65) };
  if (counts.Gujarati / total > .12) return { language: 'Gujarati', script: 'Gujarati', isTransliteration: false, confidence: clamp(counts.Gujarati / total + .65) };
  if (counts.Arabic / total > .12) return { language: 'Urdu', script: 'Arabic', isTransliteration: false, confidence: clamp(counts.Arabic / total + .65) };
  const roman = normalize(text);
  const urduWords = (roman.match(/\b(ishq|mola|maula|imam|hussain|ali|azadari|matam|ya|salam|karbala)\b/g) || []).length;
  if (counts.Latin > 0 && urduWords) return { language: 'Urdu', script: 'Latin', isTransliteration: true, confidence: clamp(.55 + urduWords / 20) };
  return { language: 'English', script: counts.Latin ? 'Latin' : 'Unknown', isTransliteration: false, confidence: .5 };
}

function levenshtein(a, b) {
  if (a === b) return 0; if (!a || !b) return Math.max(a.length, b.length);
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const row = [i]; for (let j = 1; j <= b.length; j++) row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = row; }
  return prev[b.length];
}
const similarity = (a, b) => 1 - levenshtein(a, b) / Math.max(a.length, b.length, 1);
const cosine = (a, b) => { const dot = a.reduce((sum, v, i) => sum + v * b[i], 0); const na = Math.sqrt(a.reduce((sum, v) => sum + v * v, 0)); const nb = Math.sqrt(b.reduce((sum, v) => sum + v * v, 0)); return na && nb ? dot / (na * nb) : 0; };

async function embeddingSimilarity(a, b) {
  if (!process.env.OPENAI_API_KEY) return null;
  const endpoint = (process.env.AI_API_URL || 'https://api.openai.com/v1/chat/completions').replace(/chat\/completions$/, 'embeddings');
  const response = await axios.post(endpoint, { model: process.env.AI_EMBEDDING_MODEL || 'text-embedding-3-small', input: [a, b] }, { timeout: Number(process.env.AI_TIMEOUT_MS || 30000), headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` } });
  const vectors = response.data?.data?.map(item => item.embedding);
  return vectors?.length === 2 ? cosine(vectors[0], vectors[1]) : null;
}

function classifyDuplicate(a, b) {
  const titleA = compact(a.normalizedTitle); const titleB = compact(b.normalizedTitle);
  const lyricsA = compact(a.normalizedLyrics); const lyricsB = compact(b.normalizedLyrics);
  if (a.normalizedTitle === b.normalizedTitle && a.normalizedLyrics === b.normalizedLyrics) return { classification: 'exact', score: 1, confidence: 'high', reason: 'Normalized title and lyrics match exactly.' };
  if (lyricsA && lyricsA === lyricsB) return { classification: 'formatting', score: 1, confidence: 'high', reason: 'Lyrics match after punctuation and whitespace removal.' };
  const score = Math.max(similarity(titleA, titleB), similarity(lyricsA, lyricsB));
  if (score >= .92) return { classification: 'similarity', score, confidence: 'high', reason: 'High fuzzy similarity in title or lyrics.' };
  if (score >= .84) return { classification: 'similarity', score, confidence: 'medium', reason: 'Potential similarity requires administrator review.' };
  return null;
}

function validateMetadata(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { valid: false, value: null, errors: ['Response must be a JSON object.'] };
  const value = {};
  const strings = ['title', 'language', 'script', 'poet', 'reciter', 'description'];
  for (const key of strings) { if (raw[key] !== undefined && raw[key] !== null && typeof raw[key] !== 'string') errors.push(`${key} must be a string or null`); else value[key] = raw[key] ?? null; }
  if (raw.isTransliteration !== undefined && raw.isTransliteration !== null && typeof raw.isTransliteration !== 'boolean') errors.push('isTransliteration must be boolean or null');
  value.isTransliteration = raw.isTransliteration ?? false;
  if (raw.category !== undefined && raw.category !== null && !TAXONOMY.includes(raw.category)) errors.push(`category must be one of: ${TAXONOMY.join(', ')}`);
  value.category = raw.category ?? 'Other';
  for (const key of ['secondaryCategories', 'tags', 'personalities', 'occasions', 'searchKeywords']) {
    if (raw[key] !== undefined && raw[key] !== null && (!Array.isArray(raw[key]) || raw[key].some(v => typeof v !== 'string'))) errors.push(`${key} must be an array of strings`);
    value[key] = Array.isArray(raw[key]) ? raw[key].filter(Boolean) : [];
  }
  const invalidTags = value.tags.filter(tag => !ALLOWED_TAGS.includes(tag));
  if (invalidTags.length) errors.push(`tags not in allowed taxonomy: ${invalidTags.join(', ')}`);
  value.confidence = Number(raw.confidence ?? 0);
  if (!Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1) errors.push('confidence must be between 0 and 1');
  return { valid: errors.length === 0, value, errors };
}

async function normalizeKalaam(kalaam) {
  const title = normalize(kalaam.title);
  const lyrics = normalize([textOf(kalaam.content), textOf(kalaam.contentUrdu), textOf(kalaam.contentHindi)].filter(Boolean).join('\n'));
  const detected = detectLanguage(kalaam.title, textOf(kalaam.content));
  return Enrichment.findOneAndUpdate({ kalaam: kalaam._id }, { $set: { normalizedTitle: title, normalizedLyrics: lyrics, language: detected.language, script: detected.script, isTransliteration: detected.isTransliteration, detectionConfidence: detected.confidence, detectionSource: 'heuristic', normalizedAt: new Date(), 'processing.stage': 'normalized' }, $setOnInsert: { kalaam: kalaam._id, status: 'pending' } }, { upsert: true, returnDocument: 'after' });
}

async function scan(ids) {
  const docs = await Kalaam.find(ids?.length ? { _id: { $in: ids } } : {}).select('title content contentUrdu contentHindi').lean();
  for (const k of docs) await normalizeKalaam(k);
  return { processed: docs.length };
}

async function detectDuplicates(ids) {
  const filter = { normalizedAt: { $exists: true } };
  if (ids?.length) filter.kalaam = { $in: ids };
  const rows = await Enrichment.find(filter).lean();
  // Block candidates before fuzzy comparison. This keeps the scan practical for
  // thousands of records while retaining exact/formatting matches and likely
  // multilingual pairs with similarly-sized lyrics.
  const buckets = new Map();
  for (const row of rows) {
    const keys = new Set([
      `title:${compact(row.normalizedTitle).slice(0, 4)}`,
      `len:${Math.round(compact(row.normalizedLyrics).length / 500)}`,
    ]);
    for (const key of keys) { if (!buckets.has(key)) buckets.set(key, []); buckets.get(key).push(row); }
  }
  const pairs = new Map();
  for (const candidates of buckets.values()) for (let i = 0; i < candidates.length; i++) for (let j = i + 1; j < candidates.length; j++) {
    const key = [candidates[i].kalaam, candidates[j].kalaam].sort().join(':'); pairs.set(key, [candidates[i], candidates[j]]);
  }
  let matches = 0;
  for (const [a, b] of pairs.values()) {
    let match = classifyDuplicate(a, b);
    if (!match && a.script !== b.script && process.env.OPENAI_API_KEY) {
      const embedding = await embeddingSimilarity(`${a.normalizedTitle}\n${a.normalizedLyrics}`, `${b.normalizedTitle}\n${b.normalizedLyrics}`);
      if (embedding !== null && embedding >= .84) match = { classification: 'multilingual', score: embedding, confidence: embedding >= .92 ? 'high' : 'medium', reason: 'Multilingual embedding similarity across detected scripts.' };
    }
    if (match) { await Duplicate.updateOne({ source: a.kalaam, target: b.kalaam }, { $set: { groupId: crypto.createHash('sha1').update([a.kalaam, b.kalaam].sort().join(':')).digest('hex').slice(0, 16), score: match.score, classification: match.classification, confidence: match.confidence, reason: match.reason } }, { upsert: true }); matches++; }
  }
  const matchesFound = await Duplicate.find({ status: 'pending' }).select('source target').lean();
  const parent = new Map(); const root = id => { if (!parent.has(id)) parent.set(id, id); if (parent.get(id) !== id) parent.set(id, root(parent.get(id))); return parent.get(id); };
  const union = (x, y) => { const rx = root(x); const ry = root(y); if (rx !== ry) parent.set(ry, rx); };
  for (const match of matchesFound) union(String(match.source), String(match.target));
  const components = new Map(); for (const id of parent.keys()) { const r = root(id); if (!components.has(r)) components.set(r, []); components.get(r).push(id); }
  for (const idsInGroup of components.values()) if (idsInGroup.length > 1) { const groupId = crypto.createHash('sha1').update(idsInGroup.sort().join(':')).digest('hex').slice(0, 16); await Duplicate.updateMany({ status: 'pending', source: { $in: idsInGroup }, target: { $in: idsInGroup } }, { $set: { groupId } }); }
  return { matches };
}

async function callAI(kalaam, enrichment) {
  if (!process.env.OPENAI_API_KEY) return null;
  const endpoint = process.env.AI_API_URL || 'https://api.openai.com/v1/chat/completions';
  const prompt = `Analyze this Muslim poetry kalaam. Return JSON only with keys title, language, script, isTransliteration, category, secondaryCategories, tags, poet, reciter, personalities, occasions, description, searchKeywords, confidence. Use category from ${TAXONOMY.join(', ')}. Never invent names; use null. Title: ${kalaam.title}\nLyrics:\n${textOf(kalaam.content)}`;
  const response = await axios.post(endpoint, { model: process.env.AI_MODEL || 'gpt-4o-mini', messages: [{ role: 'system', content: 'You are a careful metadata editor. Output valid JSON.' }, { role: 'user', content: prompt }], temperature: 0, response_format: { type: 'json_object' } }, { timeout: Number(process.env.AI_TIMEOUT_MS || 30000), headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' } });
  const parsed = JSON.parse(response.data.choices?.[0]?.message?.content || '{}');
  const checked = validateMetadata(parsed);
  if (!checked.valid) { const error = new Error(`AI metadata validation failed: ${checked.errors.join('; ')}`); error.validationErrors = checked.errors; throw error; }
  return checked.value;
}

async function enrich(ids) {
  const docs = await Kalaam.find(ids?.length ? { _id: { $in: ids } } : {}).select('title content').lean(); let processed = 0;
  for (const k of docs) { const e = await Enrichment.findOne({ kalaam: k._id }); if (!e || !['pending', 'failed'].includes(e.status)) continue; await Enrichment.updateOne({ _id: e._id }, { $set: { status: 'processing', 'processing.stage': 'metadata', 'processing.startedAt': new Date() }, $inc: { 'processing.attempts': 1 } }); try { const ai = await callAI(k, e); const suggestions = ai || { title: k.title, language: e.language, script: e.script, isTransliteration: e.isTransliteration, category: 'Other', secondaryCategories: [], tags: [], poet: null, reciter: null, personalities: [], occasions: [], description: null, searchKeywords: [], confidence: e.detectionConfidence }; await Enrichment.updateOne({ _id: e._id }, { $set: { suggestions, validationErrors: [], status: 'needs_review', 'processing.processedAt': new Date(), 'processing.lastError': null } }); processed++; } catch (err) { await Enrichment.updateOne({ _id: e._id }, { $set: { status: 'failed', validationErrors: err.validationErrors || [], 'processing.lastError': err.message, 'processing.processedAt': new Date() } }); } }
  return { processed };
}

async function findVideos(ids) {
  if (!process.env.YOUTUBE_API_KEY) return { processed: 0, skipped: true, reason: 'YOUTUBE_API_KEY is not configured' };
  const docs = await Kalaam.find(ids?.length ? { _id: { $in: ids } } : {}).select('title').lean(); let processed = 0;
  for (const k of docs) {
    const e = await Enrichment.findOne({ kalaam: k._id }); if (!e) continue;
    const query = encodeURIComponent(k.title);
    const { data } = await axios.get(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=5&q=${query}&key=${process.env.YOUTUBE_API_KEY}`, { timeout: 15000 });
    const ids = (data.items || []).map(v => v.id.videoId).filter(Boolean);
    const details = ids.length ? await axios.get(`https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${ids.join(',')}&key=${process.env.YOUTUBE_API_KEY}`, { timeout: 15000 }) : { data: { items: [] } };
    const durations = new Map((details.data.items || []).map(v => [v.id, v.contentDetails?.duration || '']));
    const suggestions = (data.items || []).map(v => ({ videoId: v.id.videoId, title: v.snippet.title, channelName: v.snippet.channelTitle, url: `https://www.youtube.com/watch?v=${v.id.videoId}`, thumbnail: v.snippet.thumbnails?.high?.url || v.snippet.thumbnails?.default?.url, duration: durations.get(v.id.videoId) || '', relevanceScore: 0.5, status: 'suggested' }));
    await Enrichment.updateOne({ _id: e._id }, { $set: { videoSuggestions: suggestions } }); processed++;
  }
  return { processed };
}

module.exports = { TAXONOMY, ALLOWED_TAGS, scan, detectDuplicates, enrich, findVideos, normalize, detectLanguage, textOf, classifyDuplicate, validateMetadata };
