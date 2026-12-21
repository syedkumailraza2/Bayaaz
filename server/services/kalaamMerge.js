const mongoose = require('mongoose');
const Kalaam = require('../model/Kalaam');
const Merge = require('../model/KalaamMerge');
const Duplicate = require('../model/KalaamDuplicate');

const clone = value => JSON.parse(JSON.stringify(value));
const unique = values => [...new Set((values || []).filter(Boolean))];
const mergeRefs = (a, b) => { const out = []; const seen = new Set(); for (const ref of [...(a || []), ...(b || [])]) { const key = String(ref.person || ref.name); if (!seen.has(key)) { seen.add(key); out.push(ref); } } return out; };

async function mergeKalaams({ primaryId, duplicateId, groupId, userId }) {
  if (!mongoose.isValidObjectId(primaryId) || !mongoose.isValidObjectId(duplicateId) || primaryId === duplicateId) throw new Error('A valid, distinct primary and duplicate kalaam are required');
  const existing = await Merge.findOne({ merged: duplicateId }).lean();
  if (existing) throw new Error('This kalaam has already been merged and is recoverable from the merge audit');
  const [primary, duplicate] = await Promise.all([Kalaam.findById(primaryId), Kalaam.findById(duplicateId)]);
  if (!primary || !duplicate) throw new Error('Both kalaams must exist');
  if (primary.mergedInto || duplicate.mergedInto) throw new Error('Cannot merge a kalaam that is already merged');
  const primaryBefore = clone(primary.toObject()); const duplicateBefore = clone(duplicate.toObject());
  const changes = { tagsAdded: [], variantsPreserved: [], referencePreserved: false };
  primary.tags = unique([...(primary.tags || []), ...(duplicate.tags || [])]); changes.tagsAdded = primary.tags;
  primary.shayars = mergeRefs(primary.shayars, duplicate.shayars);
  primary.reciters = mergeRefs(primary.reciters, duplicate.reciters);
  primary.poet = primary.poet || duplicate.poet;
  if (!primary.referenceAudio && duplicate.referenceAudio) { primary.referenceAudio = duplicate.referenceAudio; changes.referencePreserved = true; }
  if (!primary.contentUrdu && duplicate.contentUrdu) { primary.contentUrdu = duplicate.contentUrdu; changes.variantsPreserved.push('contentUrdu'); }
  if (!primary.contentHindi && duplicate.contentHindi) { primary.contentHindi = duplicate.contentHindi; changes.variantsPreserved.push('contentHindi'); }
  duplicate.isPublic = false; duplicate.mergedInto = primary._id; duplicate.mergedAt = new Date();
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await primary.save({ session }); await duplicate.save({ session });
      await Merge.create([{ primary: primary._id, merged: duplicate._id, duplicateGroupId: groupId || null, mergedBy: userId, primaryBefore, mergedBefore: duplicateBefore, changes }], { session });
      await Duplicate.updateMany({ $or: [{ source: primary._id, target: duplicate._id }, { source: duplicate._id, target: primary._id }], ...(groupId ? { groupId } : {}) }, { $set: { status: 'confirmed', reviewedBy: userId, reviewedAt: new Date() } }, { session });
    });
  } finally { await session.endSession(); }
  return { primary, merged: duplicate, changes };
}

async function restoreMerge({ mergeId, userId, confirm }) {
  if (confirm !== true) throw Object.assign(new Error('Explicit confirm: true is required to restore a merge'), { statusCode: 400 });
  if (!mongoose.isValidObjectId(mergeId)) throw Object.assign(new Error('Invalid merge ID'), { statusCode: 400 });
  const record = await Merge.findById(mergeId); if (!record) throw Object.assign(new Error('Merge record not found'), { statusCode: 404 });
  if (record.status === 'restored') throw Object.assign(new Error('This merge has already been restored'), { statusCode: 409 });
  const duplicate = await Kalaam.findById(record.merged); if (!duplicate) throw new Error('Merged kalaam no longer exists and cannot be restored');
  if (duplicate.mergedInto?.toString() !== record.primary.toString()) throw Object.assign(new Error('Merge relationship no longer matches the audit record'), { statusCode: 409 });
  const beforeRestore = clone(duplicate.toObject());
  const snapshot = clone(record.mergedBefore); delete snapshot._id; delete snapshot.createdAt; delete snapshot.updatedAt; delete snapshot.__v;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      Object.assign(duplicate, snapshot); duplicate.mergedInto = null; duplicate.mergedAt = null; await duplicate.save({ session });
      record.status = 'restored'; record.restoredBy = userId; record.restoredAt = new Date(); record.auditLog.push({ action: 'restored', by: userId, details: { beforeRestore, restoredFields: Object.keys(snapshot) } }); await record.save({ session });
      await Duplicate.updateMany({ $or: [{ source: record.primary, target: record.merged }, { source: record.merged, target: record.primary }] }, { $set: { status: 'pending' } }, { session });
    });
  } finally { await session.endSession(); }
  return { restored: duplicate, merge: record };
}

module.exports = { mergeKalaams, restoreMerge };
