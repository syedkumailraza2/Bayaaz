"use client";

// Offline cache + sync queue for the signed-in website, mirroring the app's
// OfflineSyncService:
//   - the first 40 feed items (fresh for 1 day) and the saved list (10 days)
//     are kept in IndexedDB so the feed opens and kalaams can be read offline;
//   - likes and saves made offline are queued and replayed on reconnect
//     (FIFO, stop on the first network error, drop an op after 5 failures).
import type { Kalaam } from "@/lib/api";
import { downloadMedia, isDownloadable, removeMedia, syncSavedMedia } from "@/lib/media";
import { ApiError, apiFetch } from "@/lib/session";

export type FeedKalaam = Kalaam & {
  likesCount?: number;
  likedByMe?: boolean;
  savesCount?: number;
  savedByMe?: boolean;
  /** Saved offline, not yet confirmed by the server. */
  pendingSync?: boolean;
};

export const FEED_CACHE_SIZE = 40;
const DAY = 24 * 60 * 60 * 1000;
export const FEED_TTL = DAY;
export const SAVED_TTL = 10 * DAY;
const MAX_ATTEMPTS = 5;

type ListName = "feed" | "saved";
type ListRow = { name: ListName; items: FeedKalaam[]; savedAt: number };
type Op = {
  id?: number;
  kalaamId: string;
  /** like/save are toggles; view is a read opened offline, sent once later. */
  kind: "like" | "save" | "view";
  /** Desired end state (liked / saved), so replaying a toggle can't flip twice. */
  want: boolean;
  createdAt: number;
  attempts: number;
};

// ─── Tiny IndexedDB wrapper ────────────────────────────────────────────────

const DB_NAME = "bayaaz-offline";
let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore("lists", { keyPath: "name" });
        d.createObjectStore("ops", { keyPath: "id", autoIncrement: true });
      };
      req.onsuccess = () => {
        const d = req.result;
        // Sign-out deletes the database: let go so the delete can finish.
        d.onversionchange = () => {
          d.close();
          dbPromise = null;
        };
        resolve(d);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
  }
  return dbPromise;
}

async function tx<T>(
  store: "lists" | "ops",
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  try {
    const d = await db();
    return await new Promise<T | undefined>((resolve, reject) => {
      const t = d.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } catch {
    // Private mode / storage blocked: behave as an empty cache.
    return undefined;
  }
}

// ─── Lists ─────────────────────────────────────────────────────────────────

async function readRow(name: ListName) {
  return (await tx<ListRow>("lists", "readonly", (s) => s.get(name))) ?? null;
}

const writeRow = (name: ListName, items: FeedKalaam[]) =>
  tx("lists", "readwrite", (s) => s.put({ name, items, savedAt: Date.now() } satisfies ListRow));

export async function readCached(name: ListName): Promise<FeedKalaam[]> {
  return (await readRow(name))?.items ?? [];
}

/** True when the cached list is missing or older than its TTL. */
export async function isStale(name: ListName) {
  const row = await readRow(name);
  return !row || Date.now() - row.savedAt > (name === "feed" ? FEED_TTL : SAVED_TTL);
}

/**
 * Keep the newest feed items, up to 40. A page-1 refresh puts the fresh items
 * first and keeps older cached ones behind them; later pages append.
 */
export async function writeFeedPage(page: number, items: FeedKalaam[]) {
  const prev = await readCached("feed");
  const ids = new Set(items.map((k) => k._id));
  const rest = prev.filter((k) => !ids.has(k._id));
  const next = (page === 1 ? [...items, ...rest] : [...rest, ...items]).slice(0, FEED_CACHE_SIZE);
  await writeRow("feed", next);
}

export async function replaceSaved(items: FeedKalaam[]) {
  // Keep offline saves the server hasn't seen yet.
  const pending = (await readCached("saved")).filter((k) => k.pendingSync);
  const ids = new Set(items.map((k) => k._id));
  const all = [...pending.filter((k) => !ids.has(k._id)), ...items];
  await writeRow("saved", all);
  // Keep the saved kalaams' recitations downloaded (in the background).
  void syncSavedMedia(all);
}

/** Apply a kalaam's new like/save state to every cached list. */
export async function patchCached(k: FeedKalaam) {
  if (isDownloadable(k.referenceAudio)) {
    if (k.savedByMe) void downloadMedia(k.referenceAudio, k._id);
    else void removeMedia(k.referenceAudio.url);
  }
  for (const name of ["feed", "saved"] as const) {
    const row = (await readRow(name)) ?? (name === "saved" ? { name, items: [], savedAt: 0 } : null);
    if (!row) continue;
    let items = row.items.map((x) => (x._id === k._id ? { ...x, ...pick(k) } : x));
    if (name === "saved") {
      items = items.filter((x) => x._id !== k._id);
      if (k.savedByMe) items.unshift({ ...k });
    }
    await tx("lists", "readwrite", (s) => s.put({ ...row, items }));
  }
}

const pick = (k: FeedKalaam) => ({
  likedByMe: k.likedByMe,
  likesCount: k.likesCount,
  savedByMe: k.savedByMe,
  savesCount: k.savesCount,
  pendingSync: k.pendingSync,
});

/** Look a kalaam up in the offline cache (for reading it offline). */
export async function findCached(id: string): Promise<FeedKalaam | null> {
  for (const name of ["saved", "feed"] as const) {
    const hit = (await readCached(name)).find((k) => k._id === id);
    if (hit) return hit;
  }
  return null;
}

/** Same rules as the server's `q`/`category` filter (and the app's offline filter). */
export function filterOffline(items: FeedKalaam[], q: string, category: string) {
  const needle = q.trim().toLowerCase();
  return items.filter((k) => {
    if (category && k.category !== category) return false;
    if (!needle) return true;
    const hay = [
      k.title,
      k.poet ?? "",
      ...(k.tags ?? []),
      ...(k.shayars ?? []).map((p) => p.name),
      ...(k.reciters ?? []).map((p) => p.name),
      ...(k.content ?? []).flatMap((s) => s.lines),
    ];
    return hay.some((t) => t.toLowerCase().includes(needle));
  });
}

// ─── Pending ops ───────────────────────────────────────────────────────────

/** Queue a like/save made offline. A newer intent replaces an older one. */
export async function queueOp(kalaamId: string, kind: Op["kind"], want: boolean) {
  const ops = (await tx<Op[]>("ops", "readonly", (s) => s.getAll())) ?? [];
  for (const op of ops) {
    if (op.kalaamId === kalaamId && op.kind === kind && op.id != null) {
      await tx("ops", "readwrite", (s) => s.delete(op.id!));
    }
  }
  await tx("ops", "readwrite", (s) =>
    s.add({ kalaamId, kind, want, createdAt: Date.now(), attempts: 0 } satisfies Op),
  );
}

/** Background refresh of the saved list when it's stale (like the app's syncAll). */
export async function syncSaved(force = false) {
  if (!force && !(await isStale("saved"))) return;
  try {
    await replaceSaved(await apiFetch<FeedKalaam[]>("/kalaams/saved"));
  } catch {}
}

/** Queued likes/saves (reads aren't the user's changes, so they're not counted). */
export async function pendingCount() {
  const ops = (await tx<Op[]>("ops", "readonly", (s) => s.getAll())) ?? [];
  return ops.filter((o) => o.kind !== "view").length;
}

/**
 * Count a read of this kalaam. Offline (or if the request can't get through)
 * it's queued and sent when the connection is back. Returns the new count
 * when it reached the server.
 */
export async function recordView(kalaamId: string): Promise<number | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    await queueOp(kalaamId, "view", true);
    return null;
  }
  try {
    const r = await apiFetch<{ reads: number }>(`/kalaams/${kalaamId}/view`, { method: "POST" });
    return r.reads;
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) await queueOp(kalaamId, "view", true);
    return null;
  }
}

let draining: Promise<number> | null = null;

/** Replay queued likes/saves. Returns how many were sent. */
export function drainPendingOps(): Promise<number> {
  draining ??= (async () => {
    let sent = 0;
    try {
      const ops = ((await tx<Op[]>("ops", "readonly", (s) => s.getAll())) ?? []).sort(
        (a, b) => a.createdAt - b.createdAt,
      );
      for (const op of ops) {
        try {
          if (op.kind === "view") {
            // Not a toggle: send once.
            await apiFetch(`/kalaams/${op.kalaamId}/view`, { method: "POST" });
            await tx("ops", "readwrite", (s) => s.delete(op.id!));
            continue;
          }
          const path = `/kalaams/${op.kalaamId}/${op.kind}`;
          type R = { liked?: boolean; saved?: boolean; likesCount?: number; savesCount?: number };
          let r = await apiFetch<R>(path, { method: "POST" });
          const state = () => (op.kind === "like" ? r.liked : r.saved);
          // The endpoints toggle; if we landed on the wrong side, toggle back.
          if (state() !== op.want) r = await apiFetch<R>(path, { method: "POST" });
          await tx("ops", "readwrite", (s) => s.delete(op.id!));
          sent += 1;
          if (op.kind === "save") await clearPending(op.kalaamId);
        } catch (e) {
          if (e instanceof ApiError && e.status === 0) break; // still offline
          if (e instanceof ApiError && (e.status === 401 || e.status === 404)) {
            await tx("ops", "readwrite", (s) => s.delete(op.id!)); // can't ever succeed
            continue;
          }
          op.attempts += 1;
          await tx("ops", "readwrite", (s) => {
            if (op.attempts >= MAX_ATTEMPTS) s.delete(op.id!);
            else s.put(op);
          });
          break; // retry the rest next time
        }
      }
    } finally {
      draining = null;
    }
    return sent;
  })();
  return draining;
}

async function clearPending(kalaamId: string) {
  const row = await readRow("saved");
  if (!row) return;
  const items = row.items.map((k) => (k._id === kalaamId ? { ...k, pendingSync: false } : k));
  await tx("lists", "readwrite", (s) => s.put({ ...row, items }));
}

