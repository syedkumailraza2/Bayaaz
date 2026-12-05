"use client";

// Navigation for signed-in users: header with Home / Explore / Saved (desktop),
// a floating bottom nav like the app's _HomeNavBar (mobile), and the user menu.
// Used by /feed (tabs switch in place) and by public pages (tabs link to /feed).
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { logout, updateProfile, type SessionUser } from "@/lib/session";

export type Tab = "feed" | "explore" | "saved";

export const tabHref = (t: Tab) => (t === "feed" ? "/feed" : `/feed?tab=${t}`);

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  {
    id: "feed",
    label: "Home",
    // Material "home_rounded" (the app's Home icon)
    icon: <path d="M10 19v-5h4v5c0 .55.45 1 1 1h3c.55 0 1-.45 1-1v-7h1.7c.46 0 .68-.57.33-.87L12.67 3.6c-.38-.34-.96-.34-1.34 0l-8.36 7.53c-.34.3-.13.87.33.87H5v7c0 .55.45 1 1 1h3c.55 0 1-.45 1-1z" />,
  },
  {
    id: "explore",
    label: "Explore",
    // Material "explore_rounded"
    icon: <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1.79-9.7-1.57 4.52c-.11.32.2.62.52.52l4.52-1.57c.24-.08.42-.27.5-.5l1.57-4.52c.11-.32-.2-.62-.52-.52L10.71 9.8c-.24.08-.42.27-.5.5zM12 13.1c-.61 0-1.1-.49-1.1-1.1s.49-1.1 1.1-1.1 1.1.49 1.1 1.1-.49 1.1-1.1 1.1z" />,
  },
  {
    id: "saved",
    label: "Saved",
    // Material "bookmark_rounded"
    icon: <path d="M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2z" />,
  },
];

type NavProps = {
  /** Highlighted tab (null: none, e.g. on a kalaam page). */
  tab: Tab | null;
  /** On /feed tabs switch in place; elsewhere they link to /feed. */
  onSelect?: (t: Tab) => void;
};

function TabItem({
  t,
  tab,
  onSelect,
  className,
  children,
}: NavProps & { t: Tab; className: string; children: React.ReactNode }) {
  const current = tab === t ? ("page" as const) : undefined;
  return onSelect ? (
    <button type="button" aria-current={current} onClick={() => onSelect(t)} className={className}>
      {children}
    </button>
  ) : (
    <Link href={tabHref(t)} aria-current={current} className={className}>
      {children}
    </Link>
  );
}

/** Desktop: Home / Explore / Saved switcher in the top navbar. */
export function TabSwitch({ tab, onSelect }: NavProps) {
  return (
    <nav aria-label="Feed sections" className="hidden md:grid grid-cols-3 p-1 rounded-full bg-surface-container hairline">
      {TABS.map((t) => (
        <TabItem
          key={t.id}
          t={t.id}
          tab={tab}
          onSelect={onSelect}
          className={`rounded-full px-5 py-1.5 text-sm font-semibold text-center transition-colors ${
            tab === t.id ? "bg-primary text-on-primary shadow-sm" : "text-outline hover:text-primary"
          }`}
        >
          {t.label}
        </TabItem>
      ))}
    </nav>
  );
}

/** Mobile: floating bottom nav, same shape as the app's _HomeNavBar. */
export function BottomNav({ tab, onSelect }: NavProps) {
  return (
    <>
      {/* Fade the page out behind the nav, like the app. */}
      <div
        aria-hidden="true"
        className="md:hidden fixed inset-x-0 bottom-0 h-28 z-30 pointer-events-none bg-gradient-to-t from-surface via-surface/80 to-transparent"
      />
      <nav
        aria-label="Feed sections"
        className="md:hidden fixed z-40 left-4 right-4 bottom-[max(16px,env(safe-area-inset-bottom))] h-[57px] px-[3px] flex rounded-[48px] bg-white shadow-[0_2px_9px_rgba(0,0,0,0.06)]"
      >
        {TABS.map((t) => (
          <TabItem
            key={t.id}
            t={t.id}
            tab={tab}
            onSelect={onSelect}
            className={`flex-1 my-[3px] rounded-[40px] flex flex-col items-center justify-center gap-0.5 transition-colors duration-200 ${
              tab === t.id ? "bg-[#234547]/[.18] text-[#234547]" : "text-[#545454]"
            }`}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
              {t.icon}
            </svg>
            <span className="text-[10px] font-medium tracking-[-0.04em]">{t.label}</span>
          </TabItem>
        ))}
      </nav>
    </>
  );
}

function Avatar({ user, size = 36 }: { user: Pick<SessionUser, "name" | "email" | "avatar"> | null; size?: number }) {
  const [broken, setBroken] = useState(false);
  const name = user?.name || user?.email || "";
  useEffect(() => setBroken(false), [user?.avatar]);
  return user?.avatar && !broken ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={user.avatar}
      alt=""
      width={size}
      height={size}
      onError={() => setBroken(true)}
      className="rounded-full object-cover ring-1 ring-black/5 shrink-0"
      style={{ width: size, height: size }}
      referrerPolicy="no-referrer"
    />
  ) : (
    <span
      className="rounded-full bg-primary-container text-white grid place-items-center font-semibold shrink-0"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

export function UserMenu({ user }: { user: SessionUser | null }) {
  const router = useRouter();
  const menu = useRef<HTMLDetailsElement>(null);
  const [editing, setEditing] = useState(false);
  return (
    <>
    <details ref={menu} className="relative">
      <summary
        aria-label="Account"
        className="list-none cursor-pointer flex items-center gap-2 [&::-webkit-details-marker]:hidden"
      >
        <span className="hidden sm:inline text-sm font-medium text-on-surface-variant max-w-[160px] truncate">
          {user?.name}
        </span>
        <Avatar user={user} />
      </summary>
      <div className="absolute right-0 mt-2 w-56 rounded-xl bg-white hairline shadow-lg py-2 text-sm z-50">
        <p className="px-4 pt-1 pb-2 text-xs text-outline truncate">{user?.email}</p>
        <button
          type="button"
          onClick={() => {
            menu.current?.removeAttribute("open");
            setEditing(true);
          }}
          className="w-full text-left px-4 py-2 hover:bg-surface-container"
        >
          Edit profile
        </button>
        {user?.role === "admin" ? (
          <Link href="/admin" className="block px-4 py-2 hover:bg-surface-container">
            Admin panel
          </Link>
        ) : null}
        <button
          type="button"
          onClick={() => {
            logout();
            router.replace("/login");
          }}
          className="w-full text-left px-4 py-2 text-red-700 hover:bg-surface-container"
        >
          Sign out
        </button>
      </div>
    </details>
    {/* Portal: the header's backdrop blur would otherwise trap position:fixed. */}
    {editing && user ? createPortal(<EditProfile user={user} onClose={() => setEditing(false)} />, document.body) : null}
    </>
  );
}

const isHttpsUrl = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !!u.hostname;
  } catch {
    return false;
  }
};

/** Change name and avatar link (same as the app's edit-avatar sheet). */
function EditProfile({ user, onClose }: { user: SessionUser; onClose: () => void }) {
  const [name, setName] = useState(user.name ?? "");
  const [avatar, setAvatar] = useState(user.avatar ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const link = avatar.trim();
  const linkOk = !link || isHttpsUrl(link);

  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose, busy]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) return setError("Name is required.");
    if (!linkOk) return setError("Avatar must be an https:// link to an image.");
    const changes: { name?: string; avatar?: string | null } = {};
    if (name.trim() !== user.name) changes.name = name.trim();
    if ((link || null) !== (user.avatar ?? null)) changes.avatar = link || null;
    if (!Object.keys(changes).length) return onClose();
    setBusy(true);
    try {
      await updateProfile(changes);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const input =
    "w-full rounded-xl hairline bg-white px-3.5 py-2.5 text-[15px] outline-none focus:border-primary focus:ring-2 focus:ring-primary/15";

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40 p-4"
      onClick={(e) => e.target === e.currentTarget && !busy && onClose()}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-profile-title"
        onSubmit={save}
        noValidate
        className="w-full max-w-[400px] rounded-2xl bg-white p-6 shadow-xl"
      >
        <div className="flex items-center gap-4">
          <Avatar user={{ name, email: user.email, avatar: linkOk ? link : "" }} size={56} />
          <div className="min-w-0">
            <h2 id="edit-profile-title" className="text-xl font-bold text-primary">
              Edit profile
            </h2>
            <p className="text-xs text-outline truncate">{user.email}</p>
          </div>
        </div>

        <label className="block mt-5">
          <span className="text-sm font-medium">Name</span>
          <input
            ref={first}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            autoComplete="name"
            className={`${input} mt-1`}
          />
        </label>
        <label className="block mt-4">
          <span className="text-sm font-medium">Avatar link</span>
          <input
            type="url"
            inputMode="url"
            value={avatar}
            onChange={(e) => {
              setAvatar(e.target.value);
              setError(null);
            }}
            placeholder="https://…/photo.jpg"
            aria-invalid={!linkOk}
            className={`${input} mt-1 ${linkOk ? "" : "border-red-400"}`}
          />
          <span className="mt-1 block text-xs text-outline">Paste an https:// link to your avatar image.</span>
        </label>
        {link ? (
          <button
            type="button"
            onClick={() => setAvatar("")}
            className="mt-2 text-sm text-red-700 underline underline-offset-2"
          >
            Remove avatar
          </button>
        ) : null}

        {error ? (
          <p role="alert" className="mt-4 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}

        <div className="mt-6 flex flex-col-reverse sm:flex-row gap-2.5 sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-xl px-5 py-2.5 text-sm font-semibold text-outline hover:text-primary"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl bg-primary text-on-primary px-6 py-2.5 text-sm font-semibold disabled:opacity-60"
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Header bar for signed-in users. */
export function AppHeader({
  tab,
  onSelect,
  user,
  className,
}: NavProps & { user: SessionUser | null; className: string }) {
  return (
    <header className={`${className} z-50 bg-surface/85 backdrop-blur-md border-b border-outline-variant/30`}>
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 md:px-8 h-16 flex items-center justify-between gap-3">
        <Link href="/feed" className="flex items-center gap-2.5 shrink-0" aria-label="BAYAAZ — your feed">
          <Image src="/icon.png" alt="" width={32} height={32} className="rounded-[8px] ring-1 ring-black/5" />
          <span className="font-[family-name:var(--font-naskh)] text-[24px] leading-none font-bold text-primary">
            BAYAAZ
          </span>
        </Link>
        <TabSwitch tab={tab} onSelect={onSelect} />
        <UserMenu user={user} />
      </div>
    </header>
  );
}
