const mongoose = require('mongoose');

const kalaamMergeSchema = new mongoose.Schema({
  primary: { type: mongoose.Schema.Types.ObjectId, ref: 'Kalaam', required: true },
  merged: { type: mongoose.Schema.Types.ObjectId, ref: 'Kalaam', required: true, unique: true },
  duplicateGroupId: String,
  mergedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  mergedAt: { type: Date, default: Date.now },
  primaryBefore: { type: mongoose.Schema.Types.Mixed, required: true },
  mergedBefore: { type: mongoose.Schema.Types.Mixed, required: true },
  changes: { type: mongoose.Schema.Types.Mixed, required: true },
  status: { type: String, enum: ['merged', 'restored'], default: 'merged', index: true },
  restoredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  restoredAt: { type: Date, default: null },
  auditLog: [{ action: String, by: mongoose.Schema.Types.ObjectId, at: { type: Date, default: Date.now }, details: mongoose.Schema.Types.Mixed }],
}, { timestamps: true });

module.exports = mongoose.model('KalaamMerge', kalaamMergeSchema);
