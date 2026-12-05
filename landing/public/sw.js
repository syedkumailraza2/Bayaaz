// BAYAAZ service worker: lets the website open without a connection.
//
//   - Build assets (/_next/static, fonts, icons) → cache first (file names are
//     content-hashed, so a cached copy is always correct).
//   - Pages → network first, cached copy when offline. Every page you open is
//     kept, so kalaams you've read stay readable.
//   - A kalaam page you haven't opened yet → /feed?read=<id>, which shows it
//     from the feed/saved data cached in IndexedDB (see src/lib/offline.ts).
//   - Anything else offline → /offline.html.
//
// API calls (api.mybayaaz.com) are cross-origin and never touched here;
// the feed's IndexedDB cache handles data.

const VERSION = "v1";
const STATIC_CACHE = `bayaaz-static-${VERSION}`;
const PAGE_CACHE = `bayaaz-pages-${VERSION}`;
const PRECACHE = ["/feed", "/login", "/offline.html", "/icon.png", "/icon-192.png"];
const MAX_PAGES = 150;
const NETWORK_TIMEOUT_MS = 6000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(PAGE_CACHE)
      .then((c) => Promise.all(PRECACHE.map((u) => c.add(u).catch(() => {}))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            // Old versions of our own caches only — the page's downloaded
            // recitations (bayaaz-media-*) are managed by src/lib/media.ts.
            .filter((k) => /^bayaaz-(static|pages)-/.test(k) && ![STATIC_CACHE, PAGE_CACHE].includes(k))
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// The page sends the asset URLs it loaded before this worker took control,
// so the very first visit is already enough to work offline.
self.addEventListener("message", (event) => {
  if (event.data?.type !== "cache-urls") return;
  const urls = (event.data.urls || []).filter(isStaticAsset);
  event.waitUntil(
    caches.open(STATIC_CACHE).then((c) =>
      Promise.all(
        urls.map((u) => c.match(u).then((hit) => hit || c.add(u).catch(() => {}))),
      ),
    ),
  );
});

function isStaticAsset(url) {
  const u = new URL(url, self.location.origin);
  if (u.origin !== self.location.origin) return false;
  return (
    u.pathname.startsWith("/_next/static/") ||
    u.pathname.startsWith("/_next/image") ||
    /\.(?:png|jpg|jpeg|svg|webp|ico|woff2?|ttf)$/.test(u.pathname)
  );
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return;
  // React Server Component fetches: if they fail, Next falls back to a full
  // page load, which the navigation handler below answers.
  if (req.headers.get("RSC") || url.searchParams.has("_rsc")) return;

  if (req.mode === "navigate") {
    event.respondWith(handleNavigation(req, url));
  } else if (isStaticAsset(req.url)) {
    event.respondWith(cacheFirst(req));
  }
});

async function cacheFirst(req) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

async function handleNavigation(req, url) {
  const cache = await caches.open(PAGE_CACHE);
  try {
    const res = await Promise.race([fetch(req), timeout(NETWORK_TIMEOUT_MS)]);
    if (res.ok && res.type === "basic") {
      // Key by path so /feed and /feed?read=… share one entry.
      await cache.put(url.pathname, res.clone());
      trimPages(cache);
    }
    return res;
  } catch {
    const hit = await cache.match(url.pathname);
    if (hit) return hit;
    const id = url.pathname.match(/^\/kalaam\/.*?([a-f0-9]{24})\/?$/i)?.[1];
    if (id) return Response.redirect(`/feed?read=${id}`, 302);
    return (await cache.match("/offline.html")) || new Response("You're offline.", { status: 503 });
  }
}

async function trimPages(cache) {
  const keys = await cache.keys();
  const keep = new Set(PRECACHE.map((p) => new URL(p, self.location.origin).href));
  const extra = keys.filter((k) => !keep.has(k.url));
  for (const k of extra.slice(0, Math.max(0, extra.length - MAX_PAGES))) await cache.delete(k);
}
