const mongoose = require('mongoose');

const jobSchema = new mongoose.Schema({
  type: { type: String, enum: ['process-batch', 'scan', 'detect-duplicates', 'generate-metadata', 'find-videos', 'retry-failed'], required: true },
  status: { type: String, enum: ['queued', 'running', 'completed', 'failed', 'cancelled'], default: 'queued', index: true },
  ids: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  total: { type: Number, default: 0 }, processed: { type: Number, default: 0 }, failed: { type: Number, default: 0 },
  currentStage: String, error: String, createdBy: mongoose.Schema.Types.ObjectId,
  lastProcessedId: mongoose.Schema.Types.ObjectId,
  failedIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  workerId: String,
  lockUntil: Date,
  startedAt: Date, completedAt: Date, heartbeatAt: Date,
}, { timestamps: true });
jobSchema.index({ status: 1, createdAt: -1 });
module.exports = mongoose.model('EnrichmentJob', jobSchema);
