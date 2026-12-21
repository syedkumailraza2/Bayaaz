const mongoose = require('mongoose');

const videoSchema = new mongoose.Schema({
  videoId: String, title: String, channelName: String, url: String,
  thumbnail: String, duration: String, relevanceScore: Number,
  status: { type: String, enum: ['suggested', 'rejected', 'selected', 'verified'], default: 'suggested' },
}, { _id: false });

const metadataSchema = new mongoose.Schema({
  title: String, language: String, script: String, isTransliteration: Boolean,
  category: String, secondaryCategories: [String], tags: [String], poet: String,
  reciter: String, personalities: [String], occasions: [String], description: String,
  searchKeywords: [String], confidence: Number,
}, { _id: false });

const enrichmentSchema = new mongoose.Schema({
  kalaam: { type: mongoose.Schema.Types.ObjectId, ref: 'Kalaam', required: true, unique: true, index: true },
  status: { type: String, enum: ['pending', 'processing', 'needs_review', 'approved', 'rejected', 'failed'], default: 'pending', index: true },
  normalizedTitle: { type: String, default: '' },
  normalizedLyrics: { type: String, default: '' },
  normalizedAt: Date,
  language: String, script: String, isTransliteration: Boolean, detectionConfidence: Number,
  detectionSource: { type: String, enum: ['heuristic', 'ai', 'manual'], default: 'heuristic' },
  suggestions: { type: metadataSchema, default: null },
  validationErrors: { type: [String], default: [] },
  approvedMetadata: { type: metadataSchema, default: null },
  videoSuggestions: { type: [videoSchema], default: [] },
  processing: { stage: String, attempts: { type: Number, default: 0 }, lastError: String, startedAt: Date, processedAt: Date },
  auditLog: [{ action: String, by: mongoose.Schema.Types.ObjectId, at: { type: Date, default: Date.now }, details: mongoose.Schema.Types.Mixed }],
}, { timestamps: true });

enrichmentSchema.index({ status: 1, updatedAt: -1 });
enrichmentSchema.index({ language: 1, script: 1 });
module.exports = mongoose.model('KalaamEnrichment', enrichmentSchema);
