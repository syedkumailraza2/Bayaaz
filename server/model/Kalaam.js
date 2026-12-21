const mongoose = require('mongoose');

const CATEGORIES = ['nauha', 'marsiya', 'qasida', 'qata'];

const stanzaSchema = new mongoose.Schema({
  stanzaNumber: { type: Number, required: true },
  lines: [{ type: String, required: true }],
}, { _id: false });

// Reference recitation attached to a kalaam. `url` is the absolute (or
// app-relative `/uploads/reference/<id>.<ext>`) location the audio can be
// fetched from. `sourceType` mirrors the client's local label so we can
// rehydrate it on a new device exactly as the uploader intended.
const referenceAudioSchema = new mongoose.Schema({
  url: { type: String, required: true },
  sourceType: { type: String, enum: ['audio_file', 'video_file', 'youtube'], required: true },
  sourceUrl: { type: String, default: null },
  durationMs: { type: Number, default: 0, min: 0 },
  extension: { type: String, default: '' },
  uploadedAt: { type: Date, default: Date.now },
}, { _id: false });

// Embedded copy of a Person (model/Person.js): the id for joins/renames plus
// name + slug so feeds and the website can render links without a lookup.
const personRefSchema = new mongoose.Schema({
  person: { type: mongoose.Schema.Types.ObjectId, ref: 'Person', required: true },
  name: { type: String, required: true },
  slug: { type: String, required: true },
}, { _id: false });

const kalaamSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true },
  content: { type: [stanzaSchema], required: true, validate: v => v.length > 0 },
  // Optional copies of the lyrics in Urdu (Nastaliq) and Hindi (Devanagari)
  // script, when the source had them. `content` stays the main text (usually
  // Roman Urdu). Shown on the website for search; feeds leave them out.
  contentUrdu: { type: [stanzaSchema], default: undefined },
  contentHindi: { type: [stanzaSchema], default: undefined },
  category: { type: String, required: true, enum: CATEGORIES },
  // Optional year associated with the kalaam (accepts Gregorian or Hijri text).
  year: { type: String, trim: true, maxlength: 24, default: undefined },
  isPublic: { type: Boolean, default: true },
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // Legacy free-text poet. Kept in sync with `shayars` (names joined by
  // ", ") so older app builds still show and search it.
  poet: { type: String, trim: true },
  // Who wrote it (shayar) and who recites it (nauha khwan / reciter).
  // Both can hold several people; names come from the shared People table.
  shayars: { type: [personRefSchema], default: [] },
  reciters: { type: [personRefSchema], default: [] },
  tags: [{ type: String, trim: true }],
  // Stored as an array of user IDs so we can answer "did *I* like this?"
  // without a join. Routes return only `likesCount` + `likedByMe` to keep
  // payloads small.
  likes: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: [] },
  // Distinct users who have opened this kalaam at least once. Paired with
  // `reads` so the counter only bumps the first time each user views the
  // kalaam, instead of incrementing on every detail-screen open.
  readers: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: [] },
  reads: { type: Number, default: 0, min: 0 },
  // Likes and reads from visitors without an account (the website), keyed by
  // a random per-browser device id so each browser counts once. Not loaded
  // by default (they can grow); `anonLikesCount` is the running total that
  // feeds `likesCount` everywhere.
  anonLikes: { type: [String], default: [], select: false },
  anonLikesCount: { type: Number, default: 0, min: 0 },
  anonReaders: { type: [String], default: [], select: false },
  // Denormalised count of users who have this kalaam in their savedKalaams.
  // Save authority still lives on User.savedKalaams (so per-user listing is
  // a single doc read); this mirror lets feed/detail payloads expose the
  // count without an N+1 aggregation. Kept in sync inside the save route.
  savesCount: { type: Number, default: 0, min: 0 },
  // Optional follow-voice / timeline reference. Set when the uploader
  // attaches an audio/video/YouTube file in the create-kalaam screen, so
  // any device opening the kalaam can fetch and play it locally.
  referenceAudio: { type: referenceAudioSchema, default: null },
  mergedInto: { type: mongoose.Schema.Types.ObjectId, ref: 'Kalaam', default: null, index: true },
  mergedAt: { type: Date, default: null },
}, { timestamps: true });

kalaamSchema.index({ 'shayars.person': 1 });
kalaamSchema.index({ 'reciters.person': 1 });
// Feed: newest public first.
kalaamSchema.index({ isPublic: 1, createdAt: -1 });

// Any write clears the in-memory read cache (services/kalaamCache.js), so
// likes, saves and edits show up on the next request. Read-count updates pass
// `{ keepCache: true }` and patch the cached count instead.
const kalaamCache = require('../services/kalaamCache');
function clearCache() {
  const opts = typeof this?.getOptions === 'function' ? this.getOptions() : {};
  if (!opts.keepCache) kalaamCache.clearAll();
}
kalaamSchema.post(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'replaceOne', 'deleteOne', 'deleteMany'],
  { document: false, query: true },
  clearCache,
);
kalaamSchema.post(['save', 'deleteOne', 'updateOne'], { document: true, query: false }, clearCache);
kalaamSchema.post('insertMany', clearCache);

// Shape a kalaam for the client: omit the raw `likes` array (which can grow
// unbounded) and emit `likesCount` + `likedByMe`. Pass the requesting user's
// id (or null) so we can compute the boolean cheaply. Optionally pass a Set
// of the requesting user's savedKalaam ids so we can also compute
// `savedByMe` without a per-item DB round trip.
kalaamSchema.statics.formatForClient = function (
  kalaamDoc,
  currentUserId,
  userSavedIds = null,
) {
  if (!kalaamDoc) return kalaamDoc;
  const obj = typeof kalaamDoc.toObject === 'function'
    ? kalaamDoc.toObject({ virtuals: false })
    : { ...kalaamDoc };
  const likes = Array.isArray(obj.likes) ? obj.likes : [];
  // Signed-in likes + anonymous (device) likes.
  obj.likesCount = likes.length + (obj.anonLikesCount || 0);
  obj.likedByMe = !!currentUserId &&
    likes.some(uid => uid && uid.toString() === currentUserId.toString());
  delete obj.likes;
  obj.savesCount = typeof obj.savesCount === 'number' ? obj.savesCount : 0;
  // Lean reads skip schema defaults; fill the ones clients rely on.
  obj.reads = obj.reads || 0;
  obj.shayars = obj.shayars || [];
  obj.reciters = obj.reciters || [];
  obj.tags = obj.tags || [];
  obj.year = typeof obj.year === 'string' && obj.year.trim() ? obj.year.trim() : null;
  if (obj.isPublic === undefined) obj.isPublic = true;
  if (obj.referenceAudio === undefined) obj.referenceAudio = null;
  obj.savedByMe = !!(userSavedIds && obj._id && userSavedIds.has(obj._id.toString()));
  // `readers` can grow unbounded — clients only need the aggregate count
  // (already exposed via `reads`), so strip it from the payload.
  delete obj.readers;
  delete obj.anonLikes;
  delete obj.anonReaders;
  delete obj.anonLikesCount;
  return obj;
};

module.exports = mongoose.model('Kalaam', kalaamSchema);
