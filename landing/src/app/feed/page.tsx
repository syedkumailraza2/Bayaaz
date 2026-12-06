"use client";

// Signed-in feed: Home (latest kalaams), Explore (search + categories) and
// Saved — the web version of the app's Home tab and My Bayaaz saved list. Works offline like
// the app: cached feed/saved from IndexedDB, likes/saves queued until online.
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppHeader, BottomNav, type Tab } from "@/components/AppNav";
import CategoryPeople from "@/components/CategoryPeople";
import CategoryTile from "@/components/CategoryTile";
import ReferencePlayer from "@/components/ReferencePlayer";
import TeleprompterButton from "@/components/Teleprompter";
import {
  CATEGORIES,
  CATEGORY_INFO,
  joinNames,
  getKalaamIndex,
  kalaamPath,
  peopleInCategory,
  type Category,
  type KalaamIndexItem,
} from "@/lib/api";
import {
  drainPendingOps,
  filterOffline,
  findCached,
  patchCached,
  pendingCount,
  queueOp,
  readCached,
  recordView,
  replaceSaved,
  syncSaved,
  writeFeedPage,
  type FeedKalaam,
} from "@/lib/offline";
import { ApiError, apiFetch, currentUser, getStoredUser, onUserChange, type SessionUser } from "@/lib/session";

const INDEX_KEY = "bayaaz:kalaam-index";

type Page = { items: FeedKalaam[]; page: number; total: number; hasMore: boolean };

export default function FeedPage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [tab, setTab] = useState<Tab>("feed");
  const [category, setCategory] = useState<Category>("nauha");
  const [index, setIndex] = useState<KalaamIndexItem[] | null>(null);
  const [query, setQuery] = useState("");
  const [q, setQ] = useState(""); // debounced
  const [items, setItems] = useState<FeedKalaam[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [fromCache, setFromCache] = useState(false);
  const [pending, setPending] = useState(0);
  const [reading, setReading] = useState<FeedKalaam | null>(null);
  const req = useRef(0);
  // Explore searches all kalaams; with no search it shows the category page.
  const fq = tab === "explore" ? q : "";
  const fc = "";
  const browsing = tab === "explore" && !fq;
  const listName = tab === "saved" ? "saved" : "feed";

  // Auth gate: show the cached user at once, then confirm with the server.
  useEffect(() => {
    const cached = getStoredUser();
    if (!cached) {
      router.replace("/login");
      return;
    }
    setUser(cached);
    currentUser().then((u) => (u ? setUser(u) : router.replace("/login")));
    return onUserChange(setUser);
  }, [router]);

  useEffect(() => {
    const t = setTimeout(() => setQ(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  const showCached = useCallback(
    async (id: number) => {
      const cached = filterOffline(await readCached(listName), fq, fc);
      if (id !== req.current) return;
      setItems(cached);
      setPage(1);
      setHasMore(false);
      setTotal(cached.length);
      setFromCache(true);
    },
    [listName, fq, fc],
  );

  const load = useCallback(
    async (nextPage: number) => {
      const id = ++req.current;
      setError(null);
      if (browsing) {
        setItems([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      // Show what's on the device right away (like the app), then refresh.
      if (nextPage === 1) await showCached(id);
      if (!navigator.onLine) {
        if (id === req.current) setLoading(false);
        return;
      }
      try {
        let data: Page;
        if (tab === "saved") {
          const saved = await apiFetch<FeedKalaam[]>("/kalaams/saved");
          await replaceSaved(saved);
          const items = await readCached("saved");
          data = { items, page: 1, total: items.length, hasMore: false };
        } else {
          const qs = new URLSearchParams({ page: String(nextPage), limit: "20" });
          if (fq) qs.set("q", fq);
          if (fc) qs.set("category", fc);
          data = await apiFetch<Page>(`/kalaams?${qs}`);
          // Only the unfiltered feed is kept for offline use (first 40).
          if (!fq && !fc) await writeFeedPage(nextPage, data.items);
        }
        if (id !== req.current) return; // a newer request superseded this one
        setItems((prev) => (nextPage === 1 ? data.items : [...prev, ...data.items]));
        setPage(nextPage);
        setHasMore(data.hasMore);
        setTotal(data.total);
        setFromCache(false);
      } catch (e) {
        if (id !== req.current) return;
        if (e instanceof ApiError && e.status === 0) setOnline(false);
        else setError((e as Error).message);
      } finally {
        if (id === req.current) setLoading(false);
      }
    },
    [tab, fq, fc, browsing, showCached],
  );

  const sync = useCallback(async () => {
    if (navigator.onLine) {
      await drainPendingOps(); // queued likes/saves and offline reads
      // Keep saved kalaams on the device even if the Saved tab is never opened.
      void syncSaved();
    }
    setPending(await pendingCount());
  }, []);

  // Online/offline tracking: replay queued likes/saves, then refresh.
  useEffect(() => {
    setOnline(navigator.onLine);
    const up = () => {
      setOnline(true);
      sync().then(() => load(1));
    };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, [load, sync]);

  // Category pages need the public kalaam index (cached for offline use).
  useEffect(() => {
    if (tab !== "explore" || index) return;
    try {
      const cached = localStorage.getItem(INDEX_KEY);
      if (cached) setIndex(JSON.parse(cached));
    } catch {}
    if (!navigator.onLine) return;
    getKalaamIndex().then((fresh) => {
      if (!fresh.length) return;
      setIndex(fresh);
      try {
        localStorage.setItem(INDEX_KEY, JSON.stringify(fresh));
      } catch {}
    });
  }, [tab, index]);

  // Keep the tab in the URL (?tab=explore) so reloads and links land on it.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t === "explore" || t === "saved") setTab(t);
  }, []);

  function selectTab(t: Tab) {
    setTab(t);
    const url = new URL(window.location.href);
    url.searchParams.delete("read");
    if (t === "feed") url.searchParams.delete("tab");
    else url.searchParams.set("tab", t);
    window.history.replaceState(null, "", url);
    window.scrollTo({ top: 0 });
  }

  // /feed?read=<id>: the service worker sends unopened kalaam pages here
  // when offline; show the copy cached on this device.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("read");
    if (id) findCached(id).then((k) => k && setReading(k));
  }, []);

  useEffect(() => {
    if (!user) return;
    sync().then(() => load(1));
  }, [user, load, sync]);

  async function toggle(k: FeedKalaam, kind: "like" | "save") {
    const want = kind === "like" ? !k.likedByMe : !k.savedByMe;
    const optimistic: FeedKalaam =
      kind === "like"
        ? { ...k, likedByMe: want, likesCount: Math.max(0, (k.likesCount ?? 0) + (want ? 1 : -1)) }
        : { ...k, savedByMe: want, savesCount: Math.max(0, (k.savesCount ?? 0) + (want ? 1 : -1)) };
    const apply = (next: FeedKalaam) => {
      setItems((list) =>
        tab === "saved" && !next.savedByMe
          ? list.filter((x) => x._id !== next._id)
          : list.map((x) => (x._id === next._id ? next : x)),
      );
      setReading((r) => (r && r._id === next._id ? next : r));
    };
    apply(optimistic);

    const stash = async () => {
      // Offline: keep the change on this device and send it when back online.
      const queued = { ...optimistic, pendingSync: kind === "save" && want };
      await queueOp(k._id, kind, want);
      await patchCached(queued);
      setPending(await pendingCount());
    };
    if (!navigator.onLine) return stash();
    try {
      let next: FeedKalaam;
      if (kind === "like") {
        const r = await apiFetch<{ liked: boolean; likesCount: number }>(`/kalaams/${k._id}/like`, { method: "POST" });
        next = { ...optimistic, likedByMe: r.liked, likesCount: r.likesCount };
      } else {
        const r = await apiFetch<{ saved: boolean; savesCount: number }>(`/kalaams/${k._id}/save`, { method: "POST" });
        next = { ...optimistic, savedByMe: r.saved, savesCount: r.savesCount };
      }
      apply(next);
      await patchCached(next);
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) {
        setOnline(false);
        return stash();
      }
      apply(k); // roll back
      setError((e as Error).message);
    }
  }

  function open(k: FeedKalaam, e: React.MouseEvent) {
    // Offline, read from the device instead of loading the page.
    if (online && navigator.onLine) return;
    e.preventDefault();
    setReading(k);
  }

  if (!user) {
    return <p className="p-8 text-on-surface-variant">Loading…</p>;
  }

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      <AppHeader tab={tab} onSelect={selectTab} user={user} className="sticky top-0" />

      {!online || pending ? (
        <div
          role="status"
          className={`text-sm px-4 py-2 text-center ${online ? "bg-[#E8F3EE] text-primary" : "bg-amber-50 text-amber-900 border-b border-amber-200"}`}
        >
          {!online ? "You're offline — showing kalaams saved on this device." : "Syncing your changes…"}
          {pending ? ` ${pending} ${pending === 1 ? "change" : "changes"} will sync when you're back online.` : ""}
        </div>
      ) : null}

      <main className="flex-1 max-w-[820px] w-full mx-auto px-4 sm:px-6 pt-6 pb-32 md:pb-10">
        {tab === "explore" ? (
          <section aria-label="Explore">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search title, poet, lyrics…"
              aria-label="Search kalaams"
              className="w-full rounded-2xl hairline bg-white px-4 py-3 text-[15px] outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
            />
            <ul className="mt-4 flex gap-3 overflow-x-auto pt-1 pb-2 -mx-4 px-4 sm:mx-0 sm:px-0 snap-x" aria-label="Categories">
              {CATEGORIES.map((c) => {
                const selected = category === c && !fq;
                return (
                  <li key={c} className="snap-start">
                    <button
                      type="button"
                      onClick={() => {
                        setCategory(c);
                        setQuery("");
                      }}
                      aria-pressed={selected}
                      className="group flex flex-col items-center gap-2 w-[84px]"
                    >
                      <span
                        className={`rounded-[14px] p-[3px] transition ${
                          selected ? "ring-2 ring-primary" : "ring-2 ring-transparent group-hover:ring-outline-variant"
                        }`}
                      >
                        <CategoryTile category={c} size={72} />
                      </span>
                      <span
                        className={`text-[13px] ${selected ? "font-semibold text-primary" : "font-medium text-on-surface-variant"}`}
                      >
                        {CATEGORY_INFO[c].plural}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {browsing ? <CategoryOverview category={category} index={index} /> : null}

        {error ? (
          <div role="alert" className="mt-5 rounded-xl border border-red-300 bg-red-50 px-3 py-2.5 text-sm text-red-700 flex justify-between gap-3">
            <span>{error}</span>
            <button type="button" className="font-semibold underline" onClick={() => load(1)}>
              Retry
            </button>
          </div>
        ) : null}

        {!browsing && (!loading || items.length) ? (
          <p className="mt-5 text-xs font-mono uppercase tracking-[0.12em] text-outline">
            {total} {total === 1 ? "kalaam" : "kalaams"}
            {loading ? " · updating…" : fromCache ? " · on this device" : ""}
          </p>
        ) : null}

        <ul className="mt-3 space-y-3">
          {items.map((k) => (
            <KalaamCard key={k._id} k={k} onToggle={toggle} onOpen={open} />
          ))}
        </ul>

        {!browsing && loading && !items.length ? <p className="py-8 text-center text-on-surface-variant">Loading…</p> : null}

        {!browsing && !loading && !items.length && !error ? (
          <p className="py-12 text-center text-on-surface-variant">
            {!online && !fq && !fc
              ? tab === "saved"
                ? "No saved kalaams on this device yet."
                : "Nothing cached yet — open the feed once while online to read it offline."
              : tab === "saved"
                ? "Nothing saved yet — tap Save on a kalaam to keep it here and offline."
                : "No kalaams match your search."}
          </p>
        ) : null}

        {!loading && hasMore ? (
          <div className="py-6 text-center">
            <button
              type="button"
              onClick={() => load(page + 1)}
              className="hairline bg-white rounded-xl px-6 py-2.5 font-semibold hover:bg-surface-container-low"
            >
              Load more
            </button>
          </div>
        ) : null}
      </main>

      <BottomNav tab={tab} onSelect={selectTab} />

      {reading ? <Reader k={reading} onClose={() => setReading(null)} onToggle={toggle} /> : null}
    </div>
  );
}

type Toggle = (k: FeedKalaam, kind: "like" | "save") => void;

/** Same content as the public /[category] page, inside the Explore tab. */
function CategoryOverview({ category, index }: { category: Category; index: KalaamIndexItem[] | null }) {
  const info = CATEGORY_INFO[category];
  if (!index) return <p className="py-8 text-center text-on-surface-variant">Loading…</p>;
  const count = index.filter((k) => k.category === category).length;
  return (
    <section aria-label={`${info.label} lyrics`} className="mt-6">
      <div className="inline-flex items-center gap-2 px-3 py-1 bg-[#E8F3EE] rounded-full border border-[#054A29]/10">
        <span className="w-1.5 h-1.5 rounded-full bg-[#054A29]" />
        <span className="font-mono text-[11px] tracking-[0.05em] text-[#054A29] font-bold uppercase">
          {count} {info.plural}
        </span>
      </div>
      <h2 className="mt-4 text-3xl md:text-4xl font-extrabold tracking-tight text-primary">{info.label} Lyrics</h2>
      <p className="mt-3 text-on-surface-variant">{info.intro}</p>
      <div className="mt-8">
        <CategoryPeople category={category} people={peopleInCategory(index, category)} kalaamCount={count} />
      </div>
    </section>
  );
}

function KalaamCard({
  k,
  onToggle,
  onOpen,
}: {
  k: FeedKalaam;
  onToggle: Toggle;
  onOpen: (k: FeedKalaam, e: React.MouseEvent) => void;
}) {
  const people = joinNames(k.reciters) || joinNames(k.shayars) || k.poet;
  const preview = k.content?.[0]?.lines?.slice(0, 2) ?? [];
  const urdu = preview.some((l) => /[؀-ۿ]/.test(l));
  return (
    <li className="bg-white rounded-2xl hairline hover:shadow-md transition-shadow">
      <Link href={kalaamPath(k)} onClick={(e) => onOpen(k, e)} className="flex gap-3.5 p-4 pb-2">
        <CategoryTile category={k.category} size={67} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.12em] text-secondary">
            <span>{CATEGORY_INFO[k.category]?.label ?? k.category}</span>
            {k.referenceAudio ? <span className="text-outline">· ▶ Audio</span> : null}
          </div>
          <h2 className="mt-1 text-lg font-bold text-on-surface break-words leading-snug">{k.title}</h2>
          {people ? <p className="text-sm text-on-surface-variant mt-0.5 truncate">{people}</p> : null}
          {preview.length ? (
            <p
              lang={urdu ? "ur" : undefined}
              dir={urdu ? "rtl" : undefined}
              className={`mt-2 text-on-surface-variant line-clamp-2 ${urdu ? "font-urdu text-lg" : "text-[15px] italic"}`}
            >
              {preview.join(" / ")}
            </p>
          ) : null}
        </div>
      </Link>
      <Actions k={k} onToggle={onToggle} indent />
    </li>
  );
}

function Actions({ k, onToggle, indent = false }: { k: FeedKalaam; onToggle: Toggle; indent?: boolean }) {
  return (
      <div className={`flex items-center gap-1 px-3 pb-3 ${indent ? "sm:pl-[86px]" : ""}`}>
        <button
          type="button"
          onClick={() => onToggle(k, "like")}
          aria-pressed={!!k.likedByMe}
          className={`rounded-full px-3 py-1.5 text-sm font-medium hover:bg-surface-container ${k.likedByMe ? "text-red-600" : "text-outline"}`}
        >
          {k.likedByMe ? "♥" : "♡"} {k.likesCount ?? 0}
        </button>
        <button
          type="button"
          onClick={() => onToggle(k, "save")}
          aria-pressed={!!k.savedByMe}
          className={`rounded-full px-3 py-1.5 text-sm font-medium hover:bg-surface-container ${k.savedByMe ? "text-primary" : "text-outline"}`}
        >
          {k.savedByMe ? "★ Saved" : "☆ Save"}
        </button>
        {k.pendingSync ? <span className="text-xs text-outline">· waiting to sync</span> : null}
      </div>
  );
}

/** Full-screen reader for a kalaam cached on this device (used offline). */
function Reader({ k, onClose, onToggle }: { k: FeedKalaam; onClose: () => void; onToggle: Toggle }) {
  const urdu = (k.content ?? []).some((s) => s.lines.some((l) => /[\u0600-\u06FF]/.test(l)));
  const people = [
    k.reciters?.length ? `${CATEGORY_INFO[k.category]?.reciter ?? "Reciter"}: ${joinNames(k.reciters)}` : null,
    k.shayars?.length ? `Shayar: ${joinNames(k.shayars)}` : k.poet ? `Shayar: ${k.poet}` : null,
  ].filter(Boolean);
  // Count the read (queued until online if the reader was opened offline).
  useEffect(() => {
    void recordView(k._id);
  }, [k._id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={k.title} className="fixed inset-0 z-50 bg-surface overflow-y-auto">
      <div className="sticky top-0 bg-surface/90 backdrop-blur-md border-b border-outline-variant/30">
        <div className="max-w-[720px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <button type="button" onClick={onClose} className="text-sm font-semibold text-primary">
            ← Back
          </button>
          <span className="text-xs font-mono uppercase tracking-[0.12em] text-outline">Saved on this device</span>
        </div>
      </div>
      <article className="max-w-[720px] mx-auto px-4 sm:px-6 py-8">
        <div className="flex items-center gap-3">
          <CategoryTile category={k.category} size={48} />
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-secondary">
            {CATEGORY_INFO[k.category]?.label ?? k.category}
          </p>
        </div>
        <h1 className="mt-4 text-3xl font-extrabold text-primary break-words">{k.title}</h1>
        {people.map((p) => (
          <p key={p} className="text-on-surface-variant mt-1">{p}</p>
        ))}
        <div className="-mx-3 mt-3">
          <Actions k={k} onToggle={onToggle} />
        </div>
        <TeleprompterButton
          kalaamId={k._id}
          className="mt-3"
          title={k.title}
          subtitle={people.join(" · ")}
          content={k.content ?? []}
          contentUrdu={k.contentUrdu}
          contentHindi={k.contentHindi}
        />
        <div
          lang={urdu ? "ur" : "ur-Latn"}
          dir={urdu ? "rtl" : "ltr"}
          className={`mt-6 space-y-8 ${urdu ? "font-urdu text-2xl leading-[2.2]" : "text-lg leading-relaxed"}`}
        >
          {(k.content ?? []).map((s) => (
            <p key={s.stanzaNumber}>
              {s.lines.map((l, i) => (
                <span key={i} className="block">{l}</span>
              ))}
            </p>
          ))}
        </div>
        {k.referenceAudio ? (
          <div className="mt-10">
            <ReferencePlayer media={k.referenceAudio} title={k.title} />
          </div>
        ) : null}
      </article>
    </div>
  );
}
