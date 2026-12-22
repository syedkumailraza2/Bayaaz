const Job = require('../model/EnrichmentJob');
const Enrichment = require('../model/KalaamEnrichment');
const pipeline = require('./contentEnrichment');

const active = new Set();
const workerId = `${process.pid}-${Math.random().toString(36).slice(2)}`;
const leaseMs = 60 * 1000;

async function execute(jobId) {
  if (active.has(String(jobId))) return;
  active.add(String(jobId));
  const now = new Date();
  const job = await Job.findOneAndUpdate({ _id: jobId, $or: [{ status: 'queued' }, { status: 'running', lockUntil: { $lt: now } }] }, { $set: { status: 'running', workerId, lockUntil: new Date(Date.now() + leaseMs), startedAt: now, heartbeatAt: now } }, { returnDocument: 'after' });
  if (!job) { active.delete(String(jobId)); return; }
  try {
    let ids = job.ids.length ? job.ids.map(String) : undefined;
    if (job.type === 'retry-failed' && !ids) { const failed = await Enrichment.find({ status: 'failed' }).select('kalaam').lean(); ids = failed.map(e => String(e.kalaam)); }
    const steps = job.type === 'process-batch' ? ['scan', 'generate-metadata'] : [job.type.replace('retry-failed', 'generate-metadata')];
    for (const step of steps) {
      job.currentStage = step; job.heartbeatAt = new Date(); job.lockUntil = new Date(Date.now() + leaseMs); await job.save();
      let result;
      const perRecord = ids && ['scan', 'generate-metadata', 'find-videos'].includes(step);
      if (perRecord) {
        for (const id of ids) { try { if (step === 'scan') result = await pipeline.scan([id]); else if (step === 'generate-metadata') result = await pipeline.enrich([id]); else result = await pipeline.findVideos([id]); job.lastProcessedId = id; job.processed += 1; if (!result?.processed && step !== 'scan' && !job.failedIds.some(existing => String(existing) === String(id))) job.failedIds.push(id); job.heartbeatAt = new Date(); job.lockUntil = new Date(Date.now() + leaseMs); await job.save(); } catch (err) { if (!job.failedIds.some(existing => String(existing) === String(id))) job.failedIds.push(id); job.error = err.message; job.heartbeatAt = new Date(); job.lockUntil = new Date(Date.now() + leaseMs); await job.save(); } }
      } else if (step === 'scan') result = await pipeline.scan(ids);
      else if (step === 'detect-duplicates') result = await pipeline.detectDuplicates(ids);
      job.processed = Math.max(job.processed, result?.processed || ids?.length || 0); job.total = Math.max(job.total, ids?.length || 0); job.heartbeatAt = new Date(); job.lockUntil = new Date(Date.now() + leaseMs); await job.save();
    }
    job.status = 'completed'; job.completedAt = new Date(); job.currentStage = null; job.lockUntil = null; await job.save();
  } catch (err) { job.status = 'failed'; job.error = err.message; job.completedAt = new Date(); job.lockUntil = null; await job.save(); }
  finally { active.delete(String(jobId)); }
}

async function createJob({ type, ids, userId }) {
  const existing = await Job.findOne({ status: { $in: ['queued', 'running'] }, type, createdBy: userId }).lean();
  if (existing) { const error = new Error('An active job of this type already exists'); error.statusCode = 409; throw error; }
  const job = await Job.create({ type, ids: ids || [], total: ids?.length || 0, createdBy: userId });
  setImmediate(() => execute(job._id).catch(() => {}));
  return job;
}

async function recoverInterruptedJobs() {
  await Job.updateMany({ status: 'running', heartbeatAt: { $lt: new Date(Date.now() - 10 * 60 * 1000) } }, { $set: { status: 'queued', error: 'Recovered after worker interruption' } });
  const queued = await Job.find({ status: 'queued' }).select('_id').limit(20).lean();
  for (const job of queued) setImmediate(() => execute(job._id).catch(() => {}));
}

module.exports = { createJob, execute, recoverInterruptedJobs };
