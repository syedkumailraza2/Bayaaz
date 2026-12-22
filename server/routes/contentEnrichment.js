const express = require('express');
const auth = require('../middleware/auth');
const requireAdmin = require('../middleware/requireAdmin');
const Kalaam = require('../model/Kalaam');
const Enrichment = require('../model/KalaamEnrichment');
const Duplicate = require('../model/KalaamDuplicate');
const Job = require('../model/EnrichmentJob');
const pipeline = require('../services/contentEnrichment');
const { createJob } = require('../services/enrichmentJobs');
const { mergeKalaams } = require('../services/kalaamMerge');
const { restoreMerge } = require('../services/kalaamMerge');
const { youtubeId, watchUrl } = require('../services/youtube');

const router = express.Router();
router.use(auth, requireAdmin);
const requestCounts = new Map();
router.use((req, res, next) => { const key = String(req.user.id); const now = Date.now(); const recent = (requestCounts.get(key) || []).filter(t => now - t < 60_000); const limit = req.method === 'GET' ? 120 : 30; if (recent.length >= limit) return res.status(429).json({ message: 'Too many enrichment requests; try again in a minute.' }); recent.push(now); requestCounts.set(key, recent); next(); });
const idsFrom = (body) => { if (!Array.isArray(body?.ids)) return undefined; if (body.ids.length > 100 || body.ids.some(id => !require('mongoose').isValidObjectId(id))) { const error = new Error('ids must contain at most 100 valid kalaam IDs'); error.statusCode = 400; throw error; } return body.ids; };
const run = (fn) => async (req, res) => { try { res.json(await fn(idsFrom(req.body))); } catch (err) { res.status(500).json({ message: err.message }); } };
const enqueue = (type) => async (req, res) => { try { const ids = idsFrom(req.body); const job = await createJob({ type, ids, userId: req.user.id }); res.status(202).json(job); } catch (err) { res.status(err.statusCode || 500).json({ message: err.message }); } };

router.get('/overview', async (req, res) => {
  try {
    const [total, statuses, duplicates, missingMetadata, missingVideo] = await Promise.all([
      Kalaam.countDocuments(), Enrichment.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Duplicate.countDocuments({ status: 'pending' }),
      Kalaam.countDocuments({ $or: [{ tags: { $exists: false } }, { tags: { $size: 0 } }] }),
      Kalaam.countDocuments({ referenceAudio: null }),
    ]);
    res.json({ total, statuses: Object.fromEntries(statuses.map(s => [s._id, s.count])), duplicateGroups: duplicates, missingMetadata, missingVideo });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

router.get('/items', async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1); const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const filter = {}; if (req.query.status) filter.status = req.query.status;
    const [items, total] = await Promise.all([Enrichment.find(filter).populate('kalaam', 'title category tags poet referenceAudio').sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), Enrichment.countDocuments(filter)]);
    res.json({ items, page, limit, total, hasMore: page * limit < total });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

router.post('/scan', enqueue('scan'));
router.post('/detect-duplicates', enqueue('detect-duplicates'));
router.post('/detect-language', enqueue('scan'));
router.post('/generate-metadata', enqueue('generate-metadata'));
router.post('/find-videos', enqueue('find-videos'));
router.post('/process-batch', enqueue('process-batch'));
router.post('/retry-failed', enqueue('retry-failed'));
router.get('/jobs', async (req, res) => { try { res.json({ jobs: await Job.find({ createdBy: req.user.id }).sort({ createdAt: -1 }).limit(50).lean() }); } catch (err) { res.status(500).json({ message: err.message }); } });
router.get('/jobs/:id', async (req, res) => { try { const job = await Job.findOne({ _id: req.params.id, createdBy: req.user.id }).lean(); if (!job) return res.status(404).json({ message: 'Job not found' }); res.json(job); } catch (err) { res.status(500).json({ message: err.message }); } });
router.get('/review-queue', async (req, res) => { req.query.status = 'needs_review'; const filter = { status: 'needs_review' }; res.json({ items: await Enrichment.find(filter).populate('kalaam', 'title category content').sort({ updatedAt: -1 }).limit(100).lean() }); });
router.get('/duplicates', async (req, res) => { try { res.json({ items: await Duplicate.find({ status: req.query.status || 'pending' }).populate('source target', 'title category content').sort({ score: -1 }).limit(500).lean() }); } catch (err) { res.status(500).json({ message: err.message }); } });
router.get('/duplicate-groups', async (req, res) => { try { const rows = await Duplicate.find({ status: req.query.status || 'pending' }).populate('source target', 'title category content').sort({ groupId: 1, score: -1 }).limit(1000).lean(); const ids = rows.flatMap(r => [r.source?._id, r.target?._id]).filter(Boolean); const enrichment = await Enrichment.find({ kalaam: { $in: ids } }).select('kalaam language script isTransliteration').lean(); const lang = new Map(enrichment.map(e => [String(e.kalaam), e])); const groups = new Map(); for (const row of rows) { if (!groups.has(row.groupId)) groups.set(row.groupId, { groupId: row.groupId, matches: [], records: new Map() }); const group = groups.get(row.groupId); group.matches.push(row); for (const record of [row.source, row.target]) if (record?._id) { const detected = lang.get(String(record._id)); group.records.set(String(record._id), { ...record, language: detected?.language || null, script: detected?.script || null, isTransliteration: detected?.isTransliteration || false }); } } res.json({ groups: [...groups.values()].map(g => ({ groupId: g.groupId, matches: g.matches, records: [...g.records.values()] })) }); } catch (err) { res.status(500).json({ message: err.message }); } });

const REVIEW_FIELDS = ['title', 'language', 'script', 'category', 'tags', 'poet', 'reciter', 'description', 'personalities', 'occasions'];
async function approveOne(id, fields, userId) {
  const e = await Enrichment.findById(id); if (!e) throw Object.assign(new Error('Enrichment not found'), { statusCode: 404 });
  const source = fields || {}; const selected = {}; for (const field of REVIEW_FIELDS) if (Object.prototype.hasOwnProperty.call(source, field)) selected[field] = source[field];
  const current = e.approvedMetadata?.toObject ? e.approvedMetadata.toObject() : (e.approvedMetadata || {}); const next = { ...current, ...selected };
  if (next.category && !pipeline.TAXONOMY.includes(next.category)) throw Object.assign(new Error('Invalid enrichment category'), { statusCode: 400 });
  const updates = {}; if (selected.title) updates.title = selected.title; if (selected.tags) updates.tags = selected.tags; if (selected.poet !== undefined) updates.poet = selected.poet || undefined;
  if (selected.category) { const map = { nauha: 'nauha', marsiya: 'marsiya', qasida: 'qasida', manqabat: 'qasida', salam: 'nauha', hamd: 'qasida', naat: 'qasida', other: 'qata' }; updates.category = map[String(selected.category).toLowerCase()]; }
  if (Object.keys(updates).length) await Kalaam.updateOne({ _id: e.kalaam }, { $set: updates });
  e.approvedMetadata = next; e.status = 'approved'; e.auditLog.push({ action: 'approved_fields', by: userId, details: { selected: Object.keys(selected), updates } }); await e.save(); return e;
}
router.patch('/:id/approve', async (req, res) => { try { res.json(await approveOne(req.params.id, req.body.fields || {}, req.user.id)); } catch (err) { res.status(err.statusCode || 500).json({ message: err.message }); } });
router.post('/bulk-approve', async (req, res) => { try { const ids = idsFrom(req.body) || []; if (!ids.length) return res.status(400).json({ message: 'Select at least one enrichment record' }); const results = []; for (const id of ids) results.push(await approveOne(id, req.body.fields || {}, req.user.id)); res.json({ approved: results.length, items: results }); } catch (err) { res.status(err.statusCode || 500).json({ message: err.message }); } });
router.patch('/:id/reject', async (req, res) => { try { const e = await Enrichment.findByIdAndUpdate(req.params.id, { $set: { status: 'rejected' }, $push: { auditLog: { action: 'rejected', by: req.user.id, details: req.body.reason || null } } }, { returnDocument: 'after' }); if (!e) return res.status(404).json({ message: 'Enrichment not found' }); res.json(e); } catch (err) { res.status(500).json({ message: err.message }); } });
router.patch('/duplicates/:id', async (req, res) => { try { if (!['confirmed', 'rejected', 'linked'].includes(req.body.status)) return res.status(400).json({ message: 'Invalid duplicate status' }); const d = await Duplicate.findByIdAndUpdate(req.params.id, { $set: { status: req.body.status, reviewedBy: req.user.id, reviewedAt: new Date() } }, { returnDocument: 'after', runValidators: true }); if (!d) return res.status(404).json({ message: 'Duplicate match not found' }); res.json(d); } catch (err) { res.status(500).json({ message: err.message }); } });
router.post('/duplicates/:groupId/merge', async (req, res) => { try { if (req.body.confirm !== true) return res.status(400).json({ message: 'Explicit confirm: true is required to merge records' }); const result = await mergeKalaams({ primaryId: req.body.primaryId, duplicateId: req.body.duplicateId, groupId: req.params.groupId, userId: req.user.id }); res.json(result); } catch (err) { res.status(err.statusCode || 400).json({ message: err.message }); } });
router.post('/merges/:id/restore', async (req, res) => { try { res.json(await restoreMerge({ mergeId: req.params.id, userId: req.user.id, confirm: req.body.confirm })); } catch (err) { res.status(err.statusCode || 500).json({ message: err.message }); } });

router.patch('/:id/videos/:videoId', async (req, res) => { try {
  if (!['selected', 'verified', 'rejected'].includes(req.body.status)) return res.status(400).json({ message: 'Invalid video status' });
  const e = await Enrichment.findById(req.params.id); if (!e) return res.status(404).json({ message: 'Enrichment not found' }); const video = e.videoSuggestions.find(v => v.videoId === req.params.videoId); if (!video) return res.status(404).json({ message: 'Video candidate not found' });
  const verifiedId = req.body.status === 'verified' ? youtubeId(video.url) : null; if (req.body.status === 'verified' && !verifiedId) return res.status(400).json({ message: 'Candidate URL is not a valid YouTube URL' });
  video.status = req.body.status; e.auditLog.push({ action: `video_${req.body.status}`, by: req.user.id, details: { videoId: video.videoId } }); await e.save();
  if (req.body.status === 'verified') { const url = watchUrl(verifiedId); await Kalaam.updateOne({ _id: e.kalaam }, { $set: { referenceAudio: { url, sourceType: 'youtube', sourceUrl: url, uploadedAt: new Date() } } }); }
  res.json(e);
} catch (err) { res.status(500).json({ message: err.message }); } });
router.post('/:id/videos/manual', async (req, res) => { try { const id = youtubeId(req.body.url); if (!id) return res.status(400).json({ message: 'A valid YouTube URL is required' }); const e = await Enrichment.findById(req.params.id); if (!e) return res.status(404).json({ message: 'Enrichment not found' }); const url = watchUrl(id); e.videoSuggestions.push({ videoId: id, title: req.body.title || 'Manually added video', channelName: req.body.channelName || '', url, thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, duration: req.body.duration || '', relevanceScore: 1, status: 'verified' }); e.auditLog.push({ action: 'video_manual_verified', by: req.user.id, details: { videoId: id } }); await e.save(); await Kalaam.updateOne({ _id: e.kalaam }, { $set: { referenceAudio: { url, sourceType: 'youtube', sourceUrl: url, uploadedAt: new Date() } } }); res.json(e); } catch (err) { res.status(500).json({ message: err.message }); } });

module.exports = router;
