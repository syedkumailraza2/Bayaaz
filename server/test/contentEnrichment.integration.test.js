const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const uri = process.env.ENRICHMENT_TEST_MONGO_URI;
const integration = uri && /test|staging|localhost|127\.0\.0\.1/i.test(uri);
const run = integration ? test : test.skip;

run('merge and restore preserve the duplicate snapshot', async () => {
  const Kalaam = require('../model/Kalaam');
  const Merge = require('../model/KalaamMerge');
  const Enrichment = require('../model/KalaamEnrichment');
  const Duplicate = require('../model/KalaamDuplicate');
  const { mergeKalaams, restoreMerge } = require('../services/kalaamMerge');
  await mongoose.connect(uri, { dbName: process.env.ENRICHMENT_TEST_DB || 'bayaaz-enrichment-test' });
  const author = new mongoose.Types.ObjectId();
  const primary = await Kalaam.create({ title: 'Primary', content: [{ stanzaNumber: 1, lines: ['primary lyrics'] }], category: 'nauha', author, tags: ['one'], isPublic: true });
  const duplicate = await Kalaam.create({ title: 'Duplicate', content: [{ stanzaNumber: 1, lines: ['duplicate lyrics'] }], category: 'nauha', author, tags: ['two'], isPublic: true });
  await Enrichment.create({ kalaam: primary._id, normalizedTitle: 'primary', normalizedLyrics: 'primary lyrics' });
  await Enrichment.create({ kalaam: duplicate._id, normalizedTitle: 'duplicate', normalizedLyrics: 'duplicate lyrics' });
  const match = await Duplicate.create({ source: primary._id, target: duplicate._id, groupId: 'integration', score: 1, classification: 'exact', reason: 'test' });
  try {
    const merged = await mergeKalaams({ primaryId: primary._id, duplicateId: duplicate._id, groupId: 'integration', userId: author });
    assert.equal(merged.merged.mergedInto.toString(), primary._id.toString());
    assert.equal((await Kalaam.findById(duplicate._id)).isPublic, false);
    const audit = await Merge.findOne({ merged: duplicate._id }); assert.equal(audit.status, 'merged');
    const restored = await restoreMerge({ mergeId: audit._id, userId: author, confirm: true });
    assert.equal(restored.restored.mergedInto, null);
    assert.equal(restored.restored.isPublic, true);
    assert.equal(restored.restored.title, 'Duplicate');
    assert.equal((await Merge.findById(audit._id)).status, 'restored');
    await assert.rejects(() => restoreMerge({ mergeId: audit._id, userId: author, confirm: true }), /already been restored/);
  } finally {
    await Promise.all([Kalaam.deleteMany({ _id: { $in: [primary._id, duplicate._id] } }), Enrichment.deleteMany({ kalaam: { $in: [primary._id, duplicate._id] } }), Duplicate.deleteOne({ _id: match._id }), Merge.deleteMany({ merged: duplicate._id })]);
    await mongoose.disconnect();
  }
});
