const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const pipeline = require('../services/contentEnrichment');

test('normalizes content and detects supported scripts', () => {
  assert.equal(pipeline.normalize(' A\r\n  B  '), 'a\nb');
  assert.equal(pipeline.detectLanguage('عنوان', 'یہ حسین ہے').script, 'Arabic');
  assert.equal(pipeline.detectLanguage('शीर्षक', 'इमाम हुसैन').script, 'Devanagari');
  assert.equal(pipeline.detectLanguage('عنوان', 'મારા ઇમામ').script, 'Gujarati');
  assert.equal(pipeline.detectLanguage('title', 'Imam Hussain mola').isTransliteration, true);
});

test('separates exact, formatting and fuzzy duplicate classifications', () => {
  const exact = pipeline.classifyDuplicate({ normalizedTitle: 'a', normalizedLyrics: 'same text' }, { normalizedTitle: 'a', normalizedLyrics: 'same text' });
  const formatting = pipeline.classifyDuplicate({ normalizedTitle: 'a', normalizedLyrics: 'same, text' }, { normalizedTitle: 'a', normalizedLyrics: 'same text' });
  const fuzzy = pipeline.classifyDuplicate({ normalizedTitle: 'same title', normalizedLyrics: 'abcdefghij' }, { normalizedTitle: 'same title', normalizedLyrics: 'abcdefghiX' });
  assert.equal(exact.classification, 'exact');
  assert.equal(formatting.classification, 'formatting');
  assert.equal(fuzzy.classification, 'similarity');
});

test('rejects malformed AI metadata and accepts taxonomy-compliant metadata', () => {
  assert.equal(pipeline.validateMetadata({ category: 'Invented', confidence: 1.2 }).valid, false);
  assert.equal(pipeline.validateMetadata({ category: 'Nauha', tags: ['Muharram'], confidence: .8 }).valid, true);
  assert.equal(pipeline.validateMetadata({ category: 'Nauha', tags: ['Unknown tag'], confidence: .8 }).valid, false);
});

test('admin route is protected by authentication and admin authorization', () => {
  const source = fs.readFileSync(require.resolve('../routes/contentEnrichment'), 'utf8');
  assert.match(source, /router\.use\(auth, requireAdmin\)/);
});
