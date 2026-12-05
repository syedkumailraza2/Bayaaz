"use client";

// Offline reference audio/video, like the app's ReferenceAudioService: the
// uploaded recitation of every saved kalaam is downloaded into Cache Storage
// and played from there (a blob URL, so seeking works offline too).
// YouTube references can't be downloaded and stay online-only.
//
// Downloads need the media host (R2) to allow cross-origin GET from this site
// (CORS). If it doesn't, the file is marked "blocked" and plays online only.
import type { ReferenceMedia } from "@/lib/api";

const CACHE = "bayaaz-media-v1";
const INDEX_KEY = "bayaaz:media-index";
/** Files whose host refused a cross-origin download (remembered across reloads). */
const BLOCKED_KEY = "bayaaz:media-blocked";
const EVENT = "bayaaz:media";
/** Total budget for downloaded recitations; oldest are removed first. */
export const MEDIA_CACHE_LIMIT = 300 * 1024 * 1024;

export type MediaState = "none" | "downloading" | "ready" | "blocked" | "error";
type Entry = { kalaamId: string; bytes: number; at: number };

export const isDownloadable = (m: ReferenceMedia | null | undefined): m is ReferenceMedia =>
  !!m && (m.sourceType === "audio_file" || m.sourceType === "video_file") && /^https?:\/\//.test(m.url);

const supported = () => typeof window !== "undefined" && "caches" in window;

function readIndex(): Record<string, Entry> {
  try {
    return JSON.parse(localStorage.getItem(INDEX_KEY) || "{}");
  } catch {
    return {};
  }
}
function writeIndex(idx: Record<string, Entry>) {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(idx));
  } catch {}
}

function blocked(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(BLOCKED_KEY) || "[]"));
  } catch {
    return new Set();
  }
}
function setBlocked(url: string, on: boolean) {
  const b = blocked();
  if (on === b.has(url)) return;
  if (on) b.add(url);
  else b.delete(url);
  try {
    localStorage.setItem(BLOCKED_KEY, JSON.stringify([...b]));
  } catch {}
}

const states = new Map<string, MediaState>();
const inflight = new Map<string, Promise<MediaState>>();

function emit(url: string, state: MediaState) {
  states.set(url, state);
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { url, state } }));
}

/** Current download state of a media URL. */
export async function mediaState(url: string): Promise<MediaState> {
  const known = states.get(url);
  if (known && known !== "none") return known;
  if (!supported()) return "none";
  try {
    const hit = await (await caches.open(CACHE)).match(url);
    return hit ? "ready" : blocked().has(url) ? "blocked" : "none";
  } catch {
    return "none";
  }
}

/** Calls `cb` when a media URL's download state changes. */
export function onMediaState(cb: (url: string, state: MediaState) => void): () => void {
  const h = (e: Event) => {
    const d = (e as CustomEvent<{ url: string; state: MediaState }>).detail;
    cb(d.url, d.state);
  };
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
}

/** Download a kalaam's recitation for offline use (no-op if already there). */
export function downloadMedia(media: ReferenceMedia, kalaamId: string): Promise<MediaState> {
  if (!supported() || !isDownloadable(media)) return Promise.resolve("none");
  const url = media.url;
  const running = inflight.get(url);
  if (running) return running;
  const job = (async (): Promise<MediaState> => {
    const cache = await caches.open(CACHE);
    if (await cache.match(url)) {
      states.set(url, "ready");
      return "ready";
    }
    if (!navigator.onLine) return "none";
    emit(url, "downloading");
    let res: Response;
    try {
      // CORS mode: we need the bytes, not an opaque response.
      res = await fetch(url, { mode: "cors", credentials: "omit" });
    } catch {
      // A network error here is (almost always) CORS being refused.
      setBlocked(url, true);
      emit(url, "blocked");
      return "blocked";
    }
    if (!res.ok) {
      emit(url, "error");
      return "error";
    }
    try {
      const blob = await res.blob();
      await makeRoom(blob.size);
      await cache.put(
        url,
        new Response(blob, {
          headers: {
            "Content-Type": res.headers.get("Content-Type") || blob.type || "application/octet-stream",
            "Content-Length": String(blob.size),
          },
        }),
      );
      const idx = readIndex();
      idx[url] = { kalaamId, bytes: blob.size, at: Date.now() };
      writeIndex(idx);
      setBlocked(url, false);
      emit(url, "ready");
      return "ready";
    } catch {
      emit(url, "error"); // e.g. storage quota
      return "error";
    }
  })().finally(() => inflight.delete(url));
  inflight.set(url, job);
  return job;
}

/** Drop oldest downloads until `incoming` more bytes fit in the budget. */
async function makeRoom(incoming: number) {
  const idx = readIndex();
  let total = Object.values(idx).reduce((n, e) => n + e.bytes, 0);
  const oldest = Object.entries(idx).sort((a, b) => a[1].at - b[1].at);
  const cache = await caches.open(CACHE);
  for (const [url, e] of oldest) {
    if (total + incoming <= MEDIA_CACHE_LIMIT) break;
    await cache.delete(url);
    delete idx[url];
    total -= e.bytes;
    emit(url, "none");
  }
  writeIndex(idx);
}

export async function removeMedia(url: string) {
  if (!supported()) return;
  await (await caches.open(CACHE)).delete(url);
  const idx = readIndex();
  delete idx[url];
  writeIndex(idx);
  emit(url, "none");
}

/**
 * Keep exactly the saved kalaams' recitations on the device: download new
 * ones, remove ones that are no longer saved.
 */
export async function syncSavedMedia(saved: { _id: string; referenceAudio?: ReferenceMedia | null }[]) {
  if (!supported()) return;
  const want = new Map<string, { media: ReferenceMedia; id: string }>();
  for (const k of saved) if (isDownloadable(k.referenceAudio)) want.set(k.referenceAudio.url, { media: k.referenceAudio, id: k._id });
  for (const url of Object.keys(readIndex())) if (!want.has(url)) await removeMedia(url);
  // One at a time, so a long saved list doesn't flood the connection.
  for (const { media, id } of want.values()) await downloadMedia(media, id);
}

/** A playable URL for the downloaded copy, or null. Revoke it when done. */
export async function cachedMediaUrl(url: string): Promise<string | null> {
  if (!supported()) return null;
  try {
    const hit = await (await caches.open(CACHE)).match(url);
    return hit ? URL.createObjectURL(await hit.blob()) : null;
  } catch {
    return null;
  }
}

/** Remove every download (sign-out). */
export async function clearMedia() {
  if (!supported()) return;
  try {
    await caches.delete(CACHE);
  } catch {}
  try {
    localStorage.removeItem(INDEX_KEY);
    localStorage.removeItem(BLOCKED_KEY);
  } catch {}
  states.clear();
}
