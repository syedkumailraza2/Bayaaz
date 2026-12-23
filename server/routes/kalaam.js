const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Kalaam = require('../model/Kalaam');
const User = require('../model/User');
const Person = require('../model/Person');
const auth = require('../middleware/auth');
const requireAdmin = require('../middleware/requireAdmin');
const { isAdmin } = require('../middleware/requireAdmin');
const r2 = require('../services/r2');
const { youtubeId, watchUrl } = require('../services/youtube');
const kalaamCache = require('../services/kalaamCache');

const router = express.Router();

// ─── Reference media ───────────────────────────────────────────────────────
// Reference audio/video lives in Cloudflare R2. The upload flow:
//   1. Client POSTs `/kalaams/:id/reference/presign` with `extension`.
//   2. Server returns a 10-minute presigned PUT URL and the final public URL.
//   3. Client PUTs file bytes directly to R2 over that URL.
//   4. Client POSTs `/kalaams/:id/reference` with the public URL to persist.
// We validate that the URL belongs to our configured R2 public base
// (`R2_PUBLIC_BASE_URL`) so a malicious client can't make us advertise an
// arbitrary host.
const ALLOWED_REF_EXTS = r2.ALLOWED_EXTS;

const isValidReferenceUrl = (raw) => r2.isManagedPublicUrl(raw);

// Resolves the requesting user id from a Bearer token if one is provided,
// otherwise returns null. Used by public endpoints so we can still compute
// `likedByMe` for signed-in clients without forcing auth on the route.
const tryAuth = (req) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return null;
  try {
    return jwt.verify(token, process.env.JWT_SECRET).id;
  } catch {
    return null;
  }
};

// Anonymous visitors (the website without an account) send a random
// per-browser id so their like/read counts once. Signed-in requests may send
// it too, so a like made before signing in isn't counted twice.
const DEVICE_ID_RE = /^[A-Za-z0-9-]{16,64}$/;
const deviceIdOf = (req) => {
  const id = req.headers['x-device-id'];
  return typeof id === 'string' && DEVICE_ID_RE.test(id) ? id : null;
};

// Total likes = signed-in likes + anonymous device likes.
const likesTotal = async (kalaamId) => {
  const k = await Kalaam.findById(kalaamId).select('likes anonLikesCount').lean();
  return k ? (k.likes?.length || 0) + (k.anonLikesCount || 0) : null;
};

// Single User.findById to materialise the requester's saved set so list and
// detail responses can compute `savedByMe` for every item without a per-item
// query. Returns null when no user is signed in.
const loadSavedSet = async (userId) => {
  if (!userId) return null;
  const u = await User.findById(userId).select('savedKalaams').lean();
  if (!u || !Array.isArray(u.savedKalaams)) return new Set();
  return new Set(u.savedKalaams.map(id => id.toString()));
};

// Owner of the kalaam, or an admin (admins manage everyone's content).
const canManage = async (kalaam, userId) =>
  kalaam.author.toString() === userId || (await isAdmin(userId));

// Public website content is limited to public Kalaams with a playable video
// reference. The admin list intentionally does not use this restriction.
const PUBLIC_VIDEO_FILTER = { 'referenceAudio.sourceType': { $in: ['youtube', 'video_file'] } };

const buildFilter = ({ q, tag, category }, { includePrivate = false } = {}) => {
  const filter = includePrivate ? {} : { isPublic: true, ...PUBLIC_VIDEO_FILTER };
  if (category) filter.category = category;
  if (tag) filter.tags = tag;
  if (q && q.trim()) {
    const escaped = q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    filter.$or = [
      { title: regex },
      { poet: regex },
      { tags: regex },
      { 'content.lines': regex },
    ];
  }
  return filter;
};

const fmt = (doc, userId, savedSet = null) =>
  Kalaam.formatForClient(doc, userId, savedSet);
const fmtMany = (docs, userId, savedSet = null) =>
  docs.map(d => fmt(d, userId, savedSet));

// Broadcast an engagement update (like / save / view) to everyone watching
// this kalaam's detail screen. The client joins `kalaam:<id>` on open and
// applies the patch optimistically + reconciles on the broadcast.
const emitKalaamEngagement = (req, kalaamId, patch) => {
  const io = req.app.get('io');
  if (!io) return;
  io.to(`kalaam:${kalaamId}`).emit('kalaam:engagement', {
    kalaamId: String(kalaamId),
    ...patch,
  });
};

// GET /api/kalaams — public feed with search, filter, and pagination
//   q?: free-text (title, poet, tags, lines)
//   tag?: exact tag match
//   category?: nauha | marsiya | qasida | qata
//   page?: 1-indexed (default 1)
//   limit?: page size (default 20, max 100)
router.get('/', async (req, res) => {
  try {
    const {
      q,
      tag,
      category,
      page: pageRaw = '1',
      limit: limitRaw = '20',
    } = req.query;

    const page = Math.max(1, parseInt(pageRaw, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(limitRaw, 10) || 20));

    const filter = buildFilter({ q, tag, category });

    const userId = tryAuth(req);
    // The page itself is the same for everyone → cached briefly; the
    // per-user flags are added below.
    const key = JSON.stringify([q || '', tag || '', category || '', page, limit]);
    const [{ items, total }, savedSet] = await Promise.all([
      kalaamCache.remember(kalaamCache.feed, key, async () => {
        const [docs, count] = await Promise.all([
          Kalaam.find(filter)
            .select('-contentUrdu -contentHindi')
            .populate('author', 'name avatar')
            .sort({ createdAt: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .lean(),
          Kalaam.countDocuments(filter),
        ]);
        return { items: docs, total: count };
      }),
      loadSavedSet(userId),
    ]);

    res.json({
      items: fmtMany(items, userId, savedSet),
      page,
      limit,
      total,
      hasMore: page * limit < total,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/kalaams/index — lightweight list of every public kalaam, used by
// the website to build its sitemap and static kalaam pages. No pagination:
// the projection is tiny (a few hundred bytes per kalaam).
router.get('/index', async (req, res) => {
  try {
    const out = await kalaamCache.remember(kalaamCache.index, 'all', async () => {
      const items = await Kalaam.find({ isPublic: true, ...PUBLIC_VIDEO_FILTER })
        .select('title category year poet shayars reciters updatedAt')
        .sort({ updatedAt: -1 })
        .lean();
      return items.map(k => ({
        id: String(k._id),
        title: k.title,
        category: k.category,
        year: k.year || null,
        poet: k.poet || null,
        shayars: personLinks(k.shayars),
        reciters: personLinks(k.reciters),
        updatedAt: k.updatedAt,
      }));
    });
    res.set('Cache-Control', 'public, max-age=300');
    res.json(out);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Apply shayars / reciters from a create/update body.
//   shayars, reciters — arrays of names (or a comma-separated string)
//   poet              — legacy string from older app builds; used for
//                       shayars when `shayars` isn't sent
// Only admins may add new people to the People table; for everyone else
// unknown names are dropped from the lists (but kept in the legacy `poet`).
async function applyPeople(kalaam, body, userId) {
  const create = await isAdmin(userId);
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  if (has('shayars')) {
    kalaam.shayars = await Person.refsFromNames(body.shayars, { create });
    kalaam.poet = kalaam.shayars.map((p) => p.name).join(', ') || undefined;
  } else if (has('poet')) {
    kalaam.poet = body.poet;
    kalaam.shayars = await Person.refsFromNames(body.poet, { create });
  }
  if (has('reciters')) {
    kalaam.reciters = await Person.refsFromNames(body.reciters, { create });
  }
}

const personLinks = (refs) => (refs || []).map((p) => ({ name: p.name, slug: p.slug }));

// GET /api/kalaams/stats — public counters for the website's KPI strip.
// Cheap counts only; cached 5 min at the edge.
router.get('/stats', async (req, res) => {
  try {
    const Session = require('../model/Session');
    const out = await kalaamCache.remember(kalaamCache.stats, 'all', async () => {
      // Poets / reciters = distinct People on public kalaams (not app users).
      const [kalaams, poets, reciters, majalis] = await Promise.all([
        Kalaam.countDocuments({ isPublic: true, ...PUBLIC_VIDEO_FILTER }),
        Kalaam.distinct('shayars.person', { isPublic: true, ...PUBLIC_VIDEO_FILTER }),
        Kalaam.distinct('reciters.person', { isPublic: true, ...PUBLIC_VIDEO_FILTER }),
        Session.estimatedDocumentCount(),
      ]);
      return { kalaams, poets: poets.length, reciters: reciters.length, majalis };
    });
    res.set('Cache-Control', 'public, max-age=300');
    res.json(out);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/kalaams/admin/all — admin-only list incl. private kalaams.
// The admin list includes every Kalaam, including private, audio-only, and
// media-less records. Public filtering belongs to the public endpoints above.
router.get('/admin/all', auth, requireAdmin, async (req, res) => {
  try {
    const { q, tag, category, page: pageRaw = '1', limit: limitRaw = '50' } = req.query;
    const page = Math.max(1, parseInt(pageRaw, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(limitRaw, 10) || 50));
    const filter = buildFilter({ q, tag, category }, { includePrivate: true });
    const [items, total] = await Promise.all([
      Kalaam.find(filter)
        .select('-contentUrdu -contentHindi')
        .populate('author', 'name avatar')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Kalaam.countDocuments(filter),
    ]);
    res.json({
      items: fmtMany(items, req.user.id, new Set()),
      page,
      limit,
      total,
      hasMore: page * limit < total,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/kalaams/saved — kalaams saved by current user
router.get('/saved', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).populate({
      path: 'savedKalaams',
      populate: { path: 'author', select: 'name avatar' },
      options: { sort: { createdAt: -1 } },
    });
    const saved = (user.savedKalaams || []).filter(
      k => k && (k.isPublic || k.author?._id?.toString() === req.user.id),
    );
    // Everything in this response is, by definition, saved by the requester.
    const savedSet = new Set(saved.map(k => k._id.toString()));
    res.json(fmtMany(saved, req.user.id, savedSet));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/kalaams/:id/save — toggle save/unsave.
// Returns `{ saved, savedCount, savesCount }` where:
//   savedCount  = total kalaams the requester has saved (their library size)
//   savesCount  = total users who have saved THIS kalaam (the live counter)
router.post('/:id/save', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    const kalaamId = req.params.id;
    const idx = user.savedKalaams.findIndex(
      id => id.toString() === kalaamId,
    );
    let saved;
    if (idx === -1) {
      user.savedKalaams.push(kalaamId);
      saved = true;
    } else {
      user.savedKalaams.splice(idx, 1);
      saved = false;
    }
    await user.save();

    // Re-aggregate the kalaam-level count from the source of truth (User
    // collection) instead of $inc'ing, so existing rows that predate the
    // savesCount field self-heal on first interaction and double-taps can't
    // drift the counter.
    const savesCount = await User.countDocuments({ savedKalaams: kalaamId });
    await Kalaam.findByIdAndUpdate(kalaamId, { savesCount }).catch(() => {});

    emitKalaamEngagement(req, kalaamId, { savesCount });

    res.json({ saved, savedCount: user.savedKalaams.length, savesCount });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/kalaams/:id/like — toggle like. Works with or without an
// account: signed-in likes are keyed by user id, anonymous ones by the
// X-Device-Id header (one like per browser). Returns { liked, likesCount }.
router.post('/:id/like', async (req, res) => {
  try {
    const uid = tryAuth(req);
    const deviceId = deviceIdOf(req);
    if (!uid && !deviceId) {
      return res.status(400).json({ message: 'Sign in or send an X-Device-Id header to like.' });
    }
    const kalaam = await Kalaam.findById(req.params.id).select('likes +anonLikes').lean();
    if (!kalaam) return res.status(404).json({ message: 'Not found' });

    const byUser = !!uid && kalaam.likes.some(x => x.toString() === uid);
    const byDevice = !!deviceId && (kalaam.anonLikes || []).includes(deviceId);
    const _id = kalaam._id;
    let liked;
    if (byUser || byDevice) {
      // Unlike — clear both, so a like made before signing in goes away too.
      if (byUser) await Kalaam.updateOne({ _id }, { $pull: { likes: uid } });
      if (byDevice) {
        await Kalaam.updateOne(
          { _id, anonLikes: deviceId },
          { $pull: { anonLikes: deviceId }, $inc: { anonLikesCount: -1 } },
        );
      }
      liked = false;
    } else if (uid) {
      await Kalaam.updateOne({ _id }, { $addToSet: { likes: uid } });
      liked = true;
    } else {
      // Conditional push keeps the counter exact under double taps.
      await Kalaam.updateOne(
        { _id, anonLikes: { $ne: deviceId } },
        { $push: { anonLikes: deviceId }, $inc: { anonLikesCount: 1 } },
      );
      liked = true;
    }
    const likesCount = await likesTotal(_id);
    emitKalaamEngagement(req, _id, { likesCount });
    res.json({ liked, likesCount });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/kalaams/:id/view — count a read once per reader: per user when
// signed in, per browser (X-Device-Id) otherwise. A browser that read it
// anonymously and then signs in isn't counted again. Returns { reads }.
router.post('/:id/view', async (req, res) => {
  try {
    const userId = tryAuth(req);
    const deviceId = deviceIdOf(req);
    if (!userId && !deviceId) {
      // Nothing to dedupe on — return the current count without touching it.
      const k = await Kalaam.findById(req.params.id).select('reads');
      if (!k) return res.status(404).json({ message: 'Not found' });
      return res.json({ reads: k.reads || 0 });
    }

    const notYet = {};
    const add = {};
    if (userId) {
      notYet.readers = { $ne: userId };
      add.readers = userId;
    }
    if (deviceId) {
      notYet.anonReaders = { $ne: deviceId };
      add.anonReaders = deviceId;
    }
    // Atomic: only bumps when this user/browser hasn't read it before.
    // keepCache: a read doesn't clear the cache; the cached count is patched.
    const bumped = await Kalaam.findOneAndUpdate(
      { _id: req.params.id, ...notYet },
      { $addToSet: add, $inc: { reads: 1 } },
      { returnDocument: 'after', select: 'reads', keepCache: true },
    );
    if (bumped) {
      kalaamCache.patchReads(bumped._id, bumped.reads);
      emitKalaamEngagement(req, bumped._id, { reads: bumped.reads });
      return res.json({ reads: bumped.reads });
    }

    // Already counted: remember the other key too (e.g. now signed in).
    const existing = await Kalaam.findByIdAndUpdate(
      req.params.id,
      { $addToSet: add },
      { returnDocument: 'after', select: 'reads', keepCache: true },
    );
    if (!existing) return res.status(404).json({ message: 'Not found' });
    return res.json({ reads: existing.reads || 0 });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/kalaams/:id/visibility — toggle public/private (owner or admin)
router.patch('/:id/visibility', auth, async (req, res) => {
  try {
    const kalaam = await Kalaam.findById(req.params.id);
    if (!kalaam) return res.status(404).json({ message: 'Not found' });
    if (!(await canManage(kalaam, req.user.id))) return res.status(403).json({ message: 'Forbidden' });
    kalaam.isPublic = !kalaam.isPublic;
    await kalaam.save();
    await kalaam.populate('author', 'name avatar');
    const savedSet = await loadSavedSet(req.user.id);
    res.json(fmt(kalaam, req.user.id, savedSet));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/kalaams/mine — current user's kalaams (public + private)
router.get('/mine', auth, async (req, res) => {
  try {
    const [kalaams, savedSet] = await Promise.all([
      Kalaam.find({ author: req.user.id })
        .populate('author', 'name avatar')
        .sort({ createdAt: -1 }),
      loadSavedSet(req.user.id),
    ]);

    res.json(fmtMany(kalaams, req.user.id, savedSet));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/kalaams/:id
router.get('/:id', async (req, res) => {
  try {
    const userId = tryAuth(req);
    const id = String(req.params.id);
    // Shared copy (incl. the anonymous like list, for likedByMe) is cached;
    // private kalaams are never cached.
    const [kalaam, savedSet] = await Promise.all([
      kalaamCache.remember(kalaamCache.detail, id, async () => {
        if (!mongoose.isValidObjectId(id)) return null;
        const doc = await Kalaam.findById(id).select('+anonLikes').populate('author', 'name avatar').lean();
        const hasReferenceVideo = doc && ['youtube', 'video_file'].includes(doc.referenceAudio?.sourceType);
        return doc && doc.isPublic !== false && hasReferenceVideo ? doc : doc ? { _private: doc } : null;
      }),
      loadSavedSet(userId),
    ]);
    if (!kalaam) return res.status(404).json({ message: 'Kalaam not found' });

    let doc = kalaam;
    if (kalaam._private) {
      kalaamCache.detail.delete(id);
      doc = kalaam._private;
      const authorId = doc.author?._id ? String(doc.author._id) : String(doc.author);
      if (!userId || (authorId !== userId && !(await isAdmin(userId)))) {
        return res.status(403).json({ message: 'Private kalaam' });
      }
    }

    const { anonLikes = [], ...shared } = doc;
    const out = fmt(shared, userId, savedSet);
    const deviceId = deviceIdOf(req);
    if (!out.likedByMe && deviceId) out.likedByMe = anonLikes.includes(deviceId);
    res.json(out);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/kalaams — create (admins only)
router.post('/', auth, requireAdmin, async (req, res) => {
  try {
    const { title, content, category, year, isPublic, tags } = req.body;
    const kalaam = new Kalaam({
      title,
      content,
      category,
      year: typeof year === 'string' && year.trim() ? year.trim() : undefined,
      isPublic: isPublic !== undefined ? isPublic : true,
      tags: Array.isArray(tags) ? tags : [],
      author: req.user.id,
    });
    await applyPeople(kalaam, req.body, req.user.id);
    await kalaam.save();
    await kalaam.populate('author', 'name avatar');
    // A freshly created kalaam can't be in anyone's saved list yet, so an
    // empty savedSet is correct (and skips the User lookup).
    res.status(201).json(fmt(kalaam, req.user.id, new Set()));
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// PUT /api/kalaams/:id — update (owner or admin)
router.put('/:id', auth, async (req, res) => {
  try {
    const kalaam = await Kalaam.findById(req.params.id);
    if (!kalaam) return res.status(404).json({ message: 'Not found' });
    if (!(await canManage(kalaam, req.user.id))) return res.status(403).json({ message: 'Forbidden' });

    const { title, content, category, year, isPublic, tags } = req.body;
    Object.assign(kalaam, {
      title,
      content,
      category,
      isPublic,
      tags: Array.isArray(tags) ? tags : kalaam.tags,
    });
    if (Object.prototype.hasOwnProperty.call(req.body, 'year')) {
      kalaam.year = typeof year === 'string' && year.trim() ? year.trim() : undefined;
    }
    await applyPeople(kalaam, req.body, req.user.id);
    await kalaam.save();
    await kalaam.populate('author', 'name avatar');
    const savedSet = await loadSavedSet(req.user.id);
    res.json(fmt(kalaam, req.user.id, savedSet));
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// DELETE /api/kalaams/:id — delete (owner or admin)
router.delete('/:id', auth, async (req, res) => {
  try {
    const kalaam = await Kalaam.findById(req.params.id);
    if (!kalaam) return res.status(404).json({ message: 'Not found' });
    if (!(await canManage(kalaam, req.user.id))) return res.status(403).json({ message: 'Forbidden' });

    // The reference media (if any) lives in Supabase Storage; the client
    // is responsible for deleting the corresponding object before/after
    // this call. We just clear the DB pointer.
    await kalaam.deleteOne();
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/kalaams/:id/reference/presign — issue a short-lived signed URL
// the client can PUT the reference file bytes to directly on R2. R2 keys
// stay on the server.
//
// JSON body:
//   extension — file extension without leading dot ('m4a', 'mp4', etc.)
//
// Owner only. Returns `{ uploadUrl, publicUrl, key, contentType, expiresInSec }`.
// The client must PUT with `Content-Type: <contentType>` exactly, otherwise
// S3 rejects the signature.
router.post('/:id/reference/presign', auth, async (req, res) => {
  try {
    const { extension } = req.body || {};
    const kalaam = await Kalaam.findById(req.params.id);
    if (!kalaam) return res.status(404).json({ message: 'Not found' });
    if (!(await canManage(kalaam, req.user.id))) {
      return res.status(403).json({ message: 'Forbidden' });
    }
    const presign = await r2.presignReferenceUpload({
      kalaamId: req.params.id,
      extension,
    });
    res.json(presign);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/kalaams/:id/reference — record a follow-voice reference URL.
// The client uploads the file to R2 (via the presigned URL from the
// `/presign` endpoint) first, then calls this endpoint with the resulting
// public URL.
//
// JSON body:
//   url         — R2 public URL (required, must match R2_PUBLIC_BASE_URL host)
//   sourceType  — 'audio_file' | 'video_file' | 'youtube'
//   sourceUrl?  — original YouTube URL, when sourceType=='youtube'
//   durationMs? — client-measured duration in ms
//   extension?  — file extension without leading dot (e.g. 'm4a')
//
// Owner only. Returns the updated kalaam with `referenceAudio.url`.
router.post('/:id/reference', auth, async (req, res) => {
  try {
    const { url, sourceType, sourceUrl, durationMs, extension } = req.body || {};
    // YouTube link only (web admin): no file was uploaded, so `url` is the
    // canonical watch URL itself. The app fetches the audio on-device.
    const linkOnlyId = sourceType === 'youtube' && !url ? youtubeId(sourceUrl) : null;
    if (sourceType === 'youtube' && !url && !linkOnlyId) {
      return res.status(400).json({ message: 'Not a valid YouTube link' });
    }
    if (!linkOnlyId && !isValidReferenceUrl(url)) {
      return res
        .status(400)
        .json({ message: 'Invalid reference URL — must be on the configured R2 public host' });
    }

    const kalaam = await Kalaam.findById(req.params.id);
    if (!kalaam) return res.status(404).json({ message: 'Not found' });
    if (!(await canManage(kalaam, req.user.id))) {
      return res.status(403).json({ message: 'Forbidden' });
    }

    const previousUrl = kalaam.referenceAudio && kalaam.referenceAudio.url;
    if (linkOnlyId) {
      kalaam.referenceAudio = {
        url: watchUrl(linkOnlyId),
        sourceType: 'youtube',
        sourceUrl: watchUrl(linkOnlyId),
        durationMs: 0,
        extension: '',
        uploadedAt: new Date(),
      };
      await kalaam.save();
      if (previousUrl) r2.deleteByPublicUrl(previousUrl).catch(() => {});
      await kalaam.populate('author', 'name avatar');
      return res.json(fmt(kalaam, req.user.id, await loadSavedSet(req.user.id)));
    }

    const safeSourceType = ['audio_file', 'video_file', 'youtube'].includes(sourceType)
      ? sourceType
      : 'audio_file';
    const safeDuration = Number.isFinite(parseInt(durationMs, 10))
      ? Math.max(0, parseInt(durationMs, 10))
      : 0;
    let safeExt = String(extension || '').toLowerCase().replace(/^\./, '');
    if (!ALLOWED_REF_EXTS.has(safeExt)) safeExt = 'm4a';

    kalaam.referenceAudio = {
      url,
      sourceType: safeSourceType,
      sourceUrl: sourceUrl || null,
      durationMs: safeDuration,
      extension: safeExt,
      uploadedAt: new Date(),
    };
    await kalaam.save();
    // Replacing a reference: drop the old R2 object (no-op for YouTube links).
    if (previousUrl && previousUrl !== url) {
      r2.deleteByPublicUrl(previousUrl).catch((err) => {
        console.warn('[r2] delete failed for', previousUrl, err.message);
      });
    }
    await kalaam.populate('author', 'name avatar');

    const savedSet = await loadSavedSet(req.user.id);
    res.json(fmt(kalaam, req.user.id, savedSet));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// DELETE /api/kalaams/:id/reference — clear the follow-voice reference pointer
// and delete the corresponding R2 object best-effort. R2 cleanup failures
// don't fail the request — the DB pointer is the source of truth, an
// orphaned object is a minor cost issue, not a correctness one.
router.delete('/:id/reference', auth, async (req, res) => {
  try {
    const kalaam = await Kalaam.findById(req.params.id);
    if (!kalaam) return res.status(404).json({ message: 'Not found' });
    if (!(await canManage(kalaam, req.user.id))) {
      return res.status(403).json({ message: 'Forbidden' });
    }
    const previousUrl = kalaam.referenceAudio && kalaam.referenceAudio.url;
    kalaam.referenceAudio = null;
    await kalaam.save();
    if (previousUrl) {
      r2.deleteByPublicUrl(previousUrl).catch((err) => {
        console.warn('[r2] delete failed for', previousUrl, err.message);
      });
    }
    await kalaam.populate('author', 'name avatar');
    const savedSet = await loadSavedSet(req.user.id);
    res.json(fmt(kalaam, req.user.id, savedSet));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
