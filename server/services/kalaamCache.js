// In-memory cache for public kalaam reads (feed pages, single kalaams, the
// website index and stats).
//
// Why: the API and the database are in different regions, so every database
// round trip is slow. Most requests ask for the same few things (page 1 of the
// feed, popular kalaams), so they're served from memory for a short time.
//
// Correctness:
//  - Only shared data is cached. Per-user bits (likedByMe, savedByMe) are
//    still computed for each request.
//  - Any write to a kalaam clears everything (see the hooks in
//    model/Kalaam.js), so a like or an edit shows up on the next request.
//    Read counts are the exception: views patch the cached count instead,
//    since every new visitor counts a read.
//  - One server instance is assumed. With several instances each keeps its
//    own copy, so other instances may lag by up to the TTL.

class TtlCache {
  constructor({ ttlMs, max = 500 }) {
    this.ttlMs = ttlMs;
    this.max = max;
    this.map = new Map();
  }

  get(key) {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expires < Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key, value) {
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value); // oldest
    this.map.set(key, { value, expires: Date.now() + this.ttlMs });
    return value;
  }

  delete(key) {
    this.map.delete(key);
  }

  clear() {
    this.map.clear();
  }
}

const feed = new TtlCache({ ttlMs: 30_000, max: 300 });
const detail = new TtlCache({ ttlMs: 120_000, max: 1000 });
const index = new TtlCache({ ttlMs: 120_000, max: 2 });
const stats = new TtlCache({ ttlMs: 300_000, max: 2 });

/**
 * Cached value for `key`, or the result of `load()` (stored on success).
 * Concurrent misses share one load, so a burst of identical requests hits
 * the database once.
 */
const pending = new Map();
async function remember(cache, key, load) {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const tag = `${cache.ttlMs}:${key}`;
  if (pending.has(tag)) return pending.get(tag);
  const p = (async () => {
    try {
      const value = await load();
      if (value !== null && value !== undefined) cache.set(key, value);
      return value;
    } finally {
      pending.delete(tag);
    }
  })();
  pending.set(tag, p);
  return p;
}

function clearAll() {
  feed.clear();
  detail.clear();
  index.clear();
  stats.clear();
}

/** After a read is counted: update the cached kalaam's count in place. */
function patchReads(id, reads) {
  const hit = detail.get(String(id));
  if (hit) hit.reads = reads;
}

module.exports = { feed, detail, index, stats, remember, clearAll, patchReads, TtlCache };
