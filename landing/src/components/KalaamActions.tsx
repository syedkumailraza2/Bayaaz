"use client";

// Like / Save / read count on the kalaam page. Counts are live (socket) and
// stored on the server for everyone:
//   - Like and reads work without an account (one per browser via a device id).
//   - Save needs an account: signed-out visitors get a sign-in popup.
// Offline, likes/saves are queued and sent when the connection returns.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Kalaam } from "@/lib/api";
import { watchKalaam } from "@/lib/live";
import { drainPendingOps, patchCached, queueOp, recordView, type FeedKalaam } from "@/lib/offline";
import { ApiError, apiFetch, getToken } from "@/lib/session";

type Kind = "like" | "save";
type State = {
  signedIn: boolean;
  ready: boolean;
  liked: boolean;
  likes: number;
  saved: boolean;
  saves: number;
  reads: number | null;
  pending: boolean;
};

const fmt = (n: number) => n.toLocaleString("en-US");

export default function KalaamActions({ kalaam, path }: { kalaam: Kalaam; path: string }) {
  const [s, setS] = useState<State>({
    signedIn: false,
    ready: false,
    liked: false,
    likes: 0,
    saved: false,
    saves: 0,
    reads: null,
    pending: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [askLogin, setAskLogin] = useState(false);

  useEffect(() => {
    const signedIn = !!getToken();
    setS((x) => ({ ...x, signedIn }));
    // The page HTML is cached and the same for everyone: load live counts and
    // this visitor's like/save state, then count the read.
    apiFetch<FeedKalaam & { reads?: number }>(`/kalaams/${kalaam._id}`)
      .then((k) =>
        setS((x) => ({
          ...x,
          liked: !!k.likedByMe,
          likes: k.likesCount ?? 0,
          saved: !!k.savedByMe,
          saves: k.savesCount ?? 0,
          reads: k.reads ?? 0,
          ready: true,
        })),
      )
      .catch(() => setS((x) => ({ ...x, ready: true })))
      // Counted now, or queued and sent later if this page was opened offline.
      .then(() => recordView(kalaam._id))
      .then((reads) => reads !== null && setS((x) => ({ ...x, reads })))
      .catch(() => {});

    // Other people's likes/saves/reads arrive live.
    const stop = watchKalaam(kalaam._id, (e) =>
      setS((x) => ({
        ...x,
        likes: e.likesCount ?? x.likes,
        saves: e.savesCount ?? x.saves,
        reads: e.reads ?? x.reads,
      })),
    );
    const online = () => void drainPendingOps().then(() => setS((x) => ({ ...x, pending: false })));
    window.addEventListener("online", online);
    return () => {
      stop();
      window.removeEventListener("online", online);
    };
  }, [kalaam._id]);

  async function toggle(kind: Kind) {
    if (kind === "save" && !s.signedIn) {
      setAskLogin(true);
      return;
    }
    const prev = s;
    const want = kind === "like" ? !s.liked : !s.saved;
    const next =
      kind === "like"
        ? { liked: want, likes: Math.max(0, s.likes + (want ? 1 : -1)) }
        : { saved: want, saves: Math.max(0, s.saves + (want ? 1 : -1)) };
    setError(null);
    setS((x) => ({ ...x, ...next }));

    // Keep the signed-in feed / offline copy in step.
    const cached = (extra: Partial<FeedKalaam>) =>
      s.signedIn
        ? patchCached({
            ...(kalaam as FeedKalaam),
            likedByMe: kind === "like" ? want : s.liked,
            likesCount: kind === "like" ? next.likes : s.likes,
            savedByMe: kind === "save" ? want : s.saved,
            savesCount: kind === "save" ? next.saves : s.saves,
            ...extra,
          })
        : Promise.resolve();
    const stash = async () => {
      await queueOp(kalaam._id, kind, want);
      await cached({ pendingSync: kind === "save" && want });
      setS((x) => ({ ...x, pending: true }));
    };
    if (!navigator.onLine) return stash();
    try {
      if (kind === "like") {
        const r = await apiFetch<{ liked: boolean; likesCount: number }>(`/kalaams/${kalaam._id}/like`, { method: "POST" });
        setS((x) => ({ ...x, liked: r.liked, likes: r.likesCount }));
        await cached({ likedByMe: r.liked, likesCount: r.likesCount });
      } else {
        const r = await apiFetch<{ saved: boolean; savesCount: number }>(`/kalaams/${kalaam._id}/save`, { method: "POST" });
        setS((x) => ({ ...x, saved: r.saved, saves: r.savesCount }));
        await cached({ savedByMe: r.saved, savesCount: r.savesCount, pendingSync: false });
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) return stash();
      setS(prev);
      if (e instanceof ApiError && e.status === 401) {
        setS((x) => ({ ...x, signedIn: false }));
        if (kind === "save") setAskLogin(true);
        return;
      }
      setError((e as Error).message);
    }
  }

  const pill = "inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors border disabled:opacity-60";
  const off = "bg-white border-outline-variant/60 text-on-surface-variant hover:border-primary hover:text-primary";

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => toggle("like")}
          disabled={!s.ready}
          aria-pressed={s.liked}
          aria-label={`${s.liked ? "Unlike" : "Like"} (${s.likes} ${s.likes === 1 ? "like" : "likes"})`}
          className={`${pill} ${s.liked ? "bg-red-50 border-red-200 text-red-600" : off}`}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill={s.liked ? "currentColor" : "none"} stroke="currentColor" strokeWidth={s.liked ? 0 : 2}>
            <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
          </svg>
          <span>{s.liked ? "Liked" : "Like"}</span>
          <span className="tabular-nums opacity-80">{fmt(s.likes)}</span>
        </button>
        <button
          type="button"
          onClick={() => toggle("save")}
          disabled={!s.ready}
          aria-pressed={s.signedIn ? s.saved : undefined}
          aria-haspopup={s.signedIn ? undefined : "dialog"}
          aria-label={`${s.saved ? "Saved" : "Save"} (${s.saves} ${s.saves === 1 ? "save" : "saves"})`}
          className={`${pill} ${s.saved ? "bg-primary text-on-primary border-primary" : off}`}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill={s.saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth={s.saved ? 0 : 2}>
            <path d="M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2z" />
          </svg>
          <span>{s.saved ? "Saved" : "Save"}</span>
          <span className="tabular-nums opacity-80">{fmt(s.saves)}</span>
        </button>
        <span className="inline-flex items-center gap-1.5 text-sm text-outline" title="Reads">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
            <path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z" />
          </svg>
          <span className="tabular-nums">{s.reads === null ? "—" : fmt(s.reads)}</span>
          {s.reads === 1 ? "read" : "reads"}
        </span>
      </div>
      <p className="mt-2 text-xs text-outline min-h-[1rem]" role="status">
        {error ??
          (s.pending
            ? "You're offline — this will sync when you're back online."
            : s.saved
              ? "In your Saved list, readable offline."
              : "")}
      </p>

      {askLogin ? <LoginPrompt path={path} onClose={() => setAskLogin(false)} /> : null}
    </div>
  );
}

/** "Sign in to save" popup for visitors without an account. */
function LoginPrompt({ path, onClose }: { path: string; onClose: () => void }) {
  const primary = useRef<HTMLAnchorElement>(null);
  const next = encodeURIComponent(path);

  useEffect(() => {
    primary.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40 p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-login-title"
        className="w-full max-w-[380px] rounded-2xl bg-white p-6 shadow-xl"
      >
        <div className="w-12 h-12 rounded-full bg-[#E8F3EE] text-primary grid place-items-center">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
            <path d="M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2z" />
          </svg>
        </div>
        <h2 id="save-login-title" className="mt-4 text-xl font-bold text-primary">
          Sign in to save
        </h2>
        <p className="mt-2 text-sm text-on-surface-variant">
          Saved kalaams go to your Saved list, sync with the BAYAAZ app, and stay readable offline.
        </p>
        <div className="mt-6 flex flex-col gap-2.5">
          <Link
            ref={primary}
            href={`/login?next=${next}`}
            className="w-full text-center bg-primary text-on-primary rounded-xl py-3 font-semibold hover:shadow-lg transition"
          >
            Sign in
          </Link>
          <Link
            href={`/login?mode=signup&next=${next}`}
            className="w-full text-center hairline rounded-xl py-3 font-semibold text-primary hover:bg-surface-container-low"
          >
            Create a free account
          </Link>
          <button type="button" onClick={onClose} className="w-full py-2 text-sm text-outline hover:text-primary">
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
