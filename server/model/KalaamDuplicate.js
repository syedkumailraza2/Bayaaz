const mongoose = require('mongoose');

const duplicateSchema = new mongoose.Schema({
  source: { type: mongoose.Schema.Types.ObjectId, ref: 'Kalaam', required: true },
  target: { type: mongoose.Schema.Types.ObjectId, ref: 'Kalaam', required: true },
  groupId: { type: String, required: true, index: true },
  score: { type: Number, min: 0, max: 1, required: true },
  confidence: { type: String, enum: ['high', 'medium', 'low'], default: 'medium' },
  classification: { type: String, enum: ['exact', 'formatting', 'similarity', 'multilingual'], required: true },
  reason: { type: String, required: true },
  status: { type: String, enum: ['pending', 'confirmed', 'rejected', 'linked'], default: 'pending', index: true },
  reviewedBy: mongoose.Schema.Types.ObjectId, reviewedAt: Date,
}, { timestamps: true });
duplicateSchema.index({ source: 1, target: 1 }, { unique: true });
module.exports = mongoose.model('KalaamDuplicate', duplicateSchema);
