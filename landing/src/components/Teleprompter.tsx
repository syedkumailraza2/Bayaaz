"use client";

// Website teleprompter, modelled on the app's majlis teleprompter
// (client/lib/screens/group_session_teleprompter.dart):
//  - teal top bar with the title; lines centred;
//  - the current line is orange, bold and larger; every other line is dimmed;
//  - stanzas are separated by three small dots;
//  - it moves line by line: tap a line or press Next, and the current line
//    glides to 40% down the screen (the app's `alignment: 0.4`);
//  - where you stopped is remembered per kalaam, like the app's practice
//    progress, and offered again next time.
// Voice follow (signed-in users), as in the app: the mic streams to the
// server, which recognises the recitation and moves the current line
// (lib/voiceFollow.ts). Guests get a sign-in prompt.
// Website extras: optional auto-advance (seconds per line), Roman / Urdu /
// Hindi switch, text size, full screen, keeps the screen awake, and
// #teleprompter in the address (the back button closes it; links open it).
//
// Keys: Space / → / ↓ next · ← / ↑ previous · V voice follow · A auto-advance
// · + / − auto speed · Home start · F full screen · Esc close.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { getToken } from "@/lib/session";
import { startVoiceFollow, voiceFollowSupported, type VoiceState } from "@/lib/voiceFollow";

type Stanza = { stanzaNumber: number; lines: string[] };
type Version = { key: string; label: string; lang: string; rtl: boolean; stanzas: Stanza[] };

const HASH = "#teleprompter";
const PREFS_KEY = "bayaaz:teleprompter";
const PLACE_KEY = (id: string) => `bayaaz:teleprompter:${id}`;
const SIZES = [16, 18, 20, 22, 26, 30, 36, 44];
const PACES = [2, 3, 4, 5, 6, 8, 10, 12]; // seconds per line for auto-advance
const ALIGN = 0.4; // current line sits 40% down the reading area

const TEAL = "#234547";
const ORANGE = "#FDA43F";

const isArabic = (stanzas: Stanza[]) => stanzas.some((s) => s.lines.some((l) => /[؀-ۿ]/.test(l)));

type Prefs = { size: number; pace: number };
function readPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    return {
      size: SIZES.includes(p.size) ? p.size : window.innerWidth < 640 ? 20 : 26,
      pace: PACES.includes(p.pace) ? p.pace : 5,
    };
  } catch {
    return { size: 22, pace: 5 };
  }
}
function readPlace(id: string): number {
  try {
    const n = Number(localStorage.getItem(PLACE_KEY(id)));
    return Number.isInteger(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}
function savePlace(id: string, line: number, done: boolean) {
  try {
    if (done || line === 0) localStorage.removeItem(PLACE_KEY(id));
    else localStorage.setItem(PLACE_KEY(id), String(line));
  } catch {}
}

/** "Teleprompter" button + the screen it opens. */
export default function TeleprompterButton({
  kalaamId,
  title,
  subtitle,
  content,
  contentUrdu,
  contentHindi,
  className = "",
}: {
  kalaamId: string;
  title: string;
  subtitle?: string;
  content: Stanza[];
  contentUrdu?: Stanza[] | null;
  contentHindi?: Stanza[] | null;
  className?: string;
}) {
  const versions = useMemo<Version[]>(() => {
    const out: Version[] = [];
    const mainUrdu = isArabic(content);
    out.push(
      mainUrdu
        ? { key: "urdu", label: "اردو", lang: "ur", rtl: true, stanzas: content }
        : { key: "roman", label: "Roman", lang: "ur-Latn", rtl: false, stanzas: content },
    );
    if (!mainUrdu && contentUrdu?.length) out.push({ key: "urdu", label: "اردو", lang: "ur", rtl: true, stanzas: contentUrdu });
    if (contentHindi?.length) out.push({ key: "hindi", label: "हिन्दी", lang: "hi", rtl: false, stanzas: contentHindi });
    return out;
  }, [content, contentUrdu, contentHindi]);

  const [open, setOpen] = useState(false);
  const [resumeAt, setResumeAt] = useState(0);
  const pushed = useRef(false);

  useEffect(() => {
    setResumeAt(readPlace(kalaamId));
    if (window.location.hash === HASH) setOpen(true);
    const onPop = () => {
      if (window.location.hash !== HASH) {
        pushed.current = false;
        setOpen(false);
        setResumeAt(readPlace(kalaamId));
      } else setOpen(true);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [kalaamId]);

  const show = () => {
    if (window.location.hash !== HASH) {
      history.pushState(null, "", HASH);
      pushed.current = true;
    }
    setOpen(true);
  };
  const close = useCallback(() => {
    setResumeAt(readPlace(kalaamId));
    if (pushed.current && window.location.hash === HASH) {
      history.back(); // popstate closes it
      return;
    }
    if (window.location.hash === HASH) history.replaceState(null, "", window.location.pathname + window.location.search);
    setOpen(false);
  }, [kalaamId]);

  if (!content.length) return null;
  return (
    <>
      <button
        type="button"
        onClick={show}
        aria-haspopup="dialog"
        className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold border bg-primary text-on-primary border-primary hover:shadow-md transition ${className}`}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
          <path d="M4 5h16v2H4zm2 4h12v2H6zm-2 4h16v2H4zm2 4h12v2H6z" />
        </svg>
        Teleprompter
        {resumeAt > 0 ? <span className="rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-semibold">Resume</span> : null}
      </button>
      {open ? (
        <Teleprompter kalaamId={kalaamId} title={title} subtitle={subtitle} versions={versions} onClose={close} />
      ) : null}
    </>
  );
}

function usePrefersDark() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setDark(mq.matches);
    const on = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dark;
}

function Teleprompter({
  kalaamId,
  title,
  subtitle,
  versions,
  onClose,
}: {
  kalaamId: string;
  title: string;
  subtitle?: string;
  versions: Version[];
  onClose: () => void;
}) {
  const dark = usePrefersDark();
  // Same colours as the app's _Palette (light / dark).
  const pal = dark
    ? { page: "#0A0A0A", dim: "rgba(255,255,255,0.28)", dot: "rgba(255,255,255,0.18)", bar: "#0E0E0E", barBorder: "rgba(255,255,255,0.06)", chip: "rgba(255,255,255,0.08)", ink: "#FFFFFF", muted: "rgba(255,255,255,0.55)", fade: "rgba(10,10,10,0)" }
    : { page: "#FFFFFF", dim: "rgba(0,0,0,0.38)", dot: "rgba(0,0,0,0.12)", bar: "#F5F5F5", barBorder: "rgba(0,0,0,0.07)", chip: "rgba(0,0,0,0.06)", ink: "#1F1F1F", muted: "rgba(0,0,0,0.5)", fade: "rgba(255,255,255,0)" };

  const [versionKey, setVersionKey] = useState(versions[0].key);
  const version = versions.find((v) => v.key === versionKey) ?? versions[0];
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [current, setCurrent] = useState(0);
  const [auto, setAuto] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  // Voice follow: "off" or a VoiceState; level drives the meter.
  const [voice, setVoice] = useState<"off" | VoiceState>("off");
  const [voiceMsg, setVoiceMsg] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const [canVoice, setCanVoice] = useState(false);
  const [askLogin, setAskLogin] = useState(false);
  const stopVoice = useRef<(() => void) | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const flat = useMemo(
    () => version.stanzas.flatMap((s, si) => s.lines.map((text, li) => ({ si, li, text }))),
    [version],
  );
  const last = Math.max(0, flat.length - 1);
  const size = prefs?.size ?? 22;
  const pace = prefs?.pace ?? 5;

  // Start where this kalaam was left off.
  useEffect(() => {
    setPrefs(readPrefs());
    setCanFullscreen(!!document.fullscreenEnabled);
    setCanVoice(voiceFollowSupported());
    setCurrent(Math.min(readPlace(kalaamId), last));
  }, [kalaamId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!prefs) return;
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {}
  }, [prefs]);
  useEffect(() => {
    if (prefs) savePlace(kalaamId, current, current >= last);
  }, [kalaamId, current, last, prefs]);

  // Lock the page behind, keep the screen awake, track full screen.
  useEffect(() => {
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    let lock: { release: () => Promise<void> } | null = null;
    const wake = async () => {
      try {
        const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
        if (nav.wakeLock && document.visibilityState === "visible") lock = await nav.wakeLock.request("screen");
      } catch {}
    };
    void wake();
    const onVis = () => document.visibilityState === "visible" && void wake();
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("visibilitychange", onVis);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("visibilitychange", onVis);
      document.removeEventListener("fullscreenchange", onFs);
      void lock?.release().catch(() => {});
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  // Keep the current line 40% down the screen (app: ensureVisible, alignment 0.4).
  const centre = useCallback((i: number, smooth: boolean) => {
    const el = scrollerRef.current;
    const line = lineRefs.current[i];
    if (!el || !line) return;
    const top = line.offsetTop + line.offsetHeight / 2 - el.clientHeight * ALIGN;
    el.scrollTo({ top: Math.max(0, top), behavior: smooth ? "smooth" : "auto" });
  }, []);
  const firstPaint = useRef(true);
  useLayoutEffect(() => {
    if (!prefs) return;
    centre(current, !firstPaint.current);
    firstPaint.current = false;
  }, [current, prefs, centre]);
  // New script or text size: same line, no animation.
  useLayoutEffect(() => {
    if (prefs) centre(Math.min(current, last), false);
  }, [versionKey, size]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = useCallback((i: number) => setCurrent(Math.max(0, Math.min(last, i))), [last]);
  const next = useCallback(() => setCurrent((c) => Math.min(last, c + 1)), [last]);
  const prev = useCallback(() => setCurrent((c) => Math.max(0, c - 1)), []);

  // The server reports (stanza, line) in the kalaam's main text; find that
  // line in whichever script is on screen (same line, else the stanza start).
  const flatRef = useRef(flat);
  flatRef.current = flat;
  const onVoiceLine = useCallback((stanza: number, line: number) => {
    const f = flatRef.current;
    let i = f.findIndex((l) => l.si === stanza && l.li === line);
    if (i < 0) i = f.findIndex((l) => l.si === stanza);
    if (i >= 0) setCurrent(i);
  }, []);

  const endVoice = useCallback(() => {
    stopVoice.current?.();
    stopVoice.current = null;
    setVoice("off");
    setLevel(0);
  }, []);
  const toggleVoice = useCallback(async () => {
    if (stopVoice.current || voice !== "off") {
      endVoice();
      return;
    }
    const token = getToken();
    if (!token) {
      setAskLogin(true);
      return;
    }
    setAuto(false);
    setVoiceMsg(null);
    setVoice("starting");
    try {
      const stop = await startVoiceFollow(kalaamId, token, {
        onLine: onVoiceLine,
        onLevel: setLevel,
        onState: (st, msg) => {
          if (st === "error") {
            stopVoice.current = null;
            setVoice("off");
            setLevel(0);
            setVoiceMsg(msg ?? "Voice follow stopped.");
          } else setVoice(st);
        },
      });
      if (stopVoice.current === null && voiceRef.current !== "off") stopVoice.current = stop;
      else stop();
    } catch (e) {
      setVoice("off");
      const denied = (e as DOMException)?.name === "NotAllowedError";
      setVoiceMsg(
        denied
          ? "Microphone access was blocked. Allow the microphone for this site in your browser settings, then try again."
          : "No microphone was found.",
      );
    }
  }, [voice, kalaamId, onVoiceLine, endVoice]);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  // Turn the mic off when the teleprompter closes.
  useEffect(() => () => stopVoice.current?.(), []);

  // Auto-advance one line every `pace` seconds; stops on the last line.
  useEffect(() => {
    if (!auto) return;
    if (current >= last) {
      setAuto(false);
      return;
    }
    const t = window.setTimeout(next, pace * 1000);
    return () => window.clearTimeout(t);
  }, [auto, current, last, pace, next]);

  const changeSize = (d: number) =>
    setPrefs((p) => p && { ...p, size: SIZES[Math.max(0, Math.min(SIZES.length - 1, SIZES.indexOf(p.size) + d))] });
  const changePace = useCallback(
    (d: number) => setPrefs((p) => p && { ...p, pace: PACES[Math.max(0, Math.min(PACES.length - 1, PACES.indexOf(p.pace) + d))] }),
    [],
  );
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void rootRef.current?.requestFullscreen().catch(() => {});
  }, []);
  const toggleAuto = useCallback(() => {
    if (!auto && current >= last) setCurrent(0); // at the end → start over
    if (!auto) endVoice(); // one driver at a time
    setAuto(!auto);
  }, [auto, current, last, endVoice]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === "Escape") {
        e.stopPropagation(); // a reader behind (feed) mustn't close too
        if (document.fullscreenElement) return;
        if (askLogin) {
          setAskLogin(false);
          return;
        }
        onClose();
        return;
      }
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      const onButton = tag === "BUTTON";
      if ((k === " " || k === "Enter") && onButton) return; // presses the focused button
      if (k === " " || k === "ArrowDown" || k === "ArrowRight" || k === "PageDown" || k === "Enter") {
        setAuto(false);
        next();
      } else if (k === "ArrowUp" || k === "ArrowLeft" || k === "PageUp") {
        setAuto(false);
        prev();
      } else if (k === "Home") {
        setAuto(false);
        go(0);
      } else if ((k === "v" || k === "V") && canVoice) void toggleVoice();
      else if (k === "a" || k === "A") toggleAuto();
      else if (k === "+" || k === "=") changePace(-1); // faster = fewer seconds per line
      else if (k === "-" || k === "_") changePace(1);
      else if (k === "f" || k === "F") toggleFullscreen();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, next, prev, go, toggleAuto, changePace, toggleFullscreen, toggleVoice, canVoice, askLogin]);

  const iconBtn =
    "inline-flex items-center justify-center rounded-full h-10 w-10 text-white/90 hover:bg-white/15 transition disabled:opacity-40";
  const pill = "inline-flex items-center justify-center rounded-full h-11 min-w-11 px-3 text-sm font-semibold transition disabled:opacity-40";
  const done = current >= last;

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Teleprompter: ${title}`}
      className="fixed inset-0 z-[80] flex flex-col"
      style={{ background: pal.page }}
    >
      {/* Teal top bar (the app's AppBar) */}
      <header className="shrink-0 text-white" style={{ background: TEAL }}>
        <div className="flex flex-wrap items-center gap-1 px-2 sm:px-4 py-2 min-h-14">
          <button type="button" onClick={onClose} className={iconBtn} aria-label="Close teleprompter">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
              <path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z" />
            </svg>
          </button>
          <div className="min-w-0 flex-1 px-1">
            <p className="text-[17px] font-bold truncate">{title}</p>
            {subtitle ? <p className="text-xs text-white/65 truncate">{subtitle}</p> : null}
          </div>
          {canVoice ? (
            <div className="flex items-center">
              {voice === "listening" ? (
                <span className="mx-1 h-[3px] w-[60px] overflow-hidden rounded-full bg-white/20" aria-hidden="true">
                  <span className="block h-full rounded-full transition-[width] duration-100" style={{ width: `${Math.round(level * 100)}%`, background: ORANGE }} />
                </span>
              ) : null}
              <button
                type="button"
                className={iconBtn}
                onClick={() => void toggleVoice()}
                aria-pressed={voice !== "off"}
                aria-label={voice === "off" ? "Start voice follow" : "Stop voice follow"}
                title="Voice follow (V)"
              >
                <svg viewBox="0 0 24 24" width="22" height="22" fill={voice === "off" ? "currentColor" : ORANGE} aria-hidden="true">
                  {voice === "off" ? (
                    <path d="M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm-1.2-9.1c0-.66.54-1.2 1.2-1.2s1.2.54 1.2 1.2l-.01 6.2c0 .66-.53 1.2-1.19 1.2s-1.2-.54-1.2-1.2V4.9zm6.5 6.1c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z" />
                  ) : (
                    <path d="M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z" />
                  )}
                </svg>
              </button>
            </div>
          ) : null}
          <div className="flex items-center" role="group" aria-label="Text size">
            <button type="button" className={`${iconBtn} text-sm font-bold`} onClick={() => changeSize(-1)} disabled={size === SIZES[0]} aria-label="Smaller text">
              A−
            </button>
            <button type="button" className={`${iconBtn} text-base font-bold`} onClick={() => changeSize(1)} disabled={size === SIZES.at(-1)} aria-label="Larger text">
              A+
            </button>
          </div>
          {canFullscreen ? (
            <button type="button" className={iconBtn.replace("inline-flex", "hidden sm:inline-flex")} onClick={toggleFullscreen} aria-label={fullscreen ? "Exit full screen" : "Full screen"}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
                {fullscreen ? (
                  <path d="M5 16h3v3h2v-5H5zm3-8H5v2h5V5H8zm6 11h2v-3h3v-2h-5zm2-11V5h-2v5h5V8z" />
                ) : (
                  <path d="M7 14H5v5h5v-2H7zm-2-4h2V7h3V5H5zm12 7h-3v2h5v-5h-2zM14 5v2h3v3h2V5z" />
                )}
              </svg>
            </button>
          ) : null}
          {versions.length > 1 ? (
            <div
              className="order-last w-full sm:order-none sm:w-auto sm:ml-1 flex rounded-full bg-white/10 p-1 mb-1 sm:mb-0"
              role="group"
              aria-label="Script"
            >
              {versions.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => setVersionKey(v.key)}
                  aria-pressed={v.key === version.key}
                  className={`flex-1 sm:flex-none rounded-full px-3 h-8 text-sm font-semibold transition ${
                    v.key === version.key ? "bg-white text-[#234547]" : "text-white/75 hover:text-white"
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </header>

      {/* Lines */}
      <div className="relative flex-1 min-h-0">
        <div ref={scrollerRef} className="relative h-full overflow-y-auto overscroll-contain">
          <div
            lang={version.lang}
            dir={version.rtl ? "rtl" : "ltr"}
            className={`mx-auto max-w-[900px] px-5 sm:px-10 text-center ${version.rtl ? "font-urdu" : ""}`}
            style={{ paddingTop: "40vh", paddingBottom: "60vh" }}
          >
            {flat.map((l, i) => {
              const isCurrent = i === current;
              return (
                <div key={`${version.key}-${i}`}>
                  {i > 0 && flat[i - 1].si !== l.si ? (
                    <div aria-hidden="true" className="flex justify-center gap-[5px] py-3">
                      {[0, 1, 2].map((d) => (
                        <span key={d} className="h-1 w-1 rounded-full" style={{ background: pal.dot }} />
                      ))}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    ref={(el) => {
                      lineRefs.current[i] = el;
                    }}
                    onClick={() => {
                      setAuto(false);
                      go(i);
                    }}
                    aria-current={isCurrent ? "true" : undefined}
                    className="block w-full my-0.5 px-3 rounded-lg transition-all duration-200 ease-out focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FDA43F]/60"
                    style={{
                      color: isCurrent ? ORANGE : pal.dim,
                      fontSize: isCurrent ? Math.round(size * 1.35) : size,
                      fontWeight: isCurrent ? 700 : 400,
                      lineHeight: version.rtl ? 2 : 1.75,
                      letterSpacing: isCurrent && !version.rtl ? "0.01em" : 0,
                      paddingTop: isCurrent ? 14 : 10,
                      paddingBottom: isCurrent ? 14 : 10,
                    }}
                  >
                    {l.text}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
        {/* Soft fade under the top bar (app: 80px gradient) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-20"
          style={{ background: `linear-gradient(to bottom, ${pal.page}, ${pal.fade})` }}
        />
      </div>

      {/* Voice follow status (app: _VoiceOverlay) */}
      {voice !== "off" || voiceMsg ? (
        <div
          className="shrink-0 flex items-center justify-center gap-2.5 px-4 py-2 text-[12px]"
          style={{ background: pal.page, color: pal.muted }}
          role="status"
        >
          {voice !== "off" ? (
            <>
              <svg viewBox="0 0 24 24" width="15" height="15" fill={voice === "listening" ? ORANGE : "currentColor"} aria-hidden="true">
                <path d="M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z" />
              </svg>
              <span className="h-[3px] w-[90px] overflow-hidden rounded-full" style={{ background: pal.chip }} aria-hidden="true">
                <span className="block h-full rounded-full transition-[width] duration-100" style={{ width: `${Math.round(level * 100)}%`, background: ORANGE }} />
              </span>
              <span>
                {voice === "listening"
                  ? "Voice follow · listening — start reciting"
                  : voice === "waking"
                    ? "Waking up voice follow… this can take up to a minute"
                    : "Starting voice follow…"}
              </span>
            </>
          ) : (
            <>
              <span>{voiceMsg}</span>
              <button type="button" className="underline underline-offset-2" onClick={() => setVoiceMsg(null)}>
                Dismiss
              </button>
            </>
          )}
        </div>
      ) : null}

      {askLogin ? (
        <div className="absolute inset-0 z-10 flex items-end sm:items-center justify-center bg-black/50 p-4" onClick={(e) => e.target === e.currentTarget && setAskLogin(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="voice-login-title" className="w-full max-w-[380px] rounded-2xl bg-white p-6 shadow-xl text-[#1F1F1F]">
            <div className="h-12 w-12 rounded-full grid place-items-center" style={{ background: "#E8F3EE", color: TEAL }}>
              <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
                <path d="M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z" />
              </svg>
            </div>
            <h2 id="voice-login-title" className="mt-4 text-xl font-bold" style={{ color: TEAL }}>
              Sign in to use voice follow
            </h2>
            <p className="mt-2 text-sm text-black/60">
              Recite and the teleprompter moves to your line on its own. It needs a free BAYAAZ account.
            </p>
            <div className="mt-6 flex flex-col gap-2.5">
              <Link
                href={`/login?next=${encodeURIComponent(window.location.pathname + HASH)}`}
                className="w-full text-center text-white rounded-xl py-3 font-semibold"
                style={{ background: TEAL }}
                autoFocus
              >
                Sign in
              </Link>
              <Link
                href={`/login?mode=signup&next=${encodeURIComponent(window.location.pathname + HASH)}`}
                className="w-full text-center rounded-xl py-3 font-semibold border border-black/15"
                style={{ color: TEAL }}
              >
                Create a free account
              </Link>
              <button type="button" onClick={() => setAskLogin(false)} className="w-full py-2 text-sm text-black/50">
                Not now
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Bottom bar */}
      <footer
        className="shrink-0 px-3 sm:px-4 pt-2.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]"
        style={{ background: pal.bar, borderTop: `1px solid ${pal.barBorder}` }}
      >
        {auto ? (
          <div className="mx-auto max-w-[640px] mb-2 flex items-center justify-center gap-2 text-xs" style={{ color: pal.muted }}>
            <span>Auto-advance</span>
            <button type="button" className={`${pill} h-7 min-w-7 px-0`} style={{ background: pal.chip, color: pal.ink }} onClick={() => changePace(1)} disabled={pace === PACES.at(-1)} aria-label="Slower">
              −
            </button>
            <span className="tabular-nums w-20 text-center" aria-live="polite">
              {pace}s per line
            </span>
            <button type="button" className={`${pill} h-7 min-w-7 px-0`} style={{ background: pal.chip, color: pal.ink }} onClick={() => changePace(-1)} disabled={pace === PACES[0]} aria-label="Faster">
              +
            </button>
          </div>
        ) : null}
        <div className="mx-auto max-w-[640px] flex items-center gap-2.5">
          <button
            type="button"
            className={pill}
            style={{ background: pal.chip, color: pal.ink }}
            onClick={() => {
              setAuto(false);
              prev();
            }}
            disabled={current === 0}
            aria-label="Previous line"
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
              <path d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => {
              setAuto(false);
              if (done) onClose();
              else next();
            }}
            className="flex-1 h-[52px] rounded-[14px] text-white font-bold text-[15px] tracking-tight inline-flex items-center justify-center gap-1.5 active:scale-[0.97] transition-transform"
            style={{ background: `linear-gradient(to right, ${ORANGE}, #FDBA55)` }}
          >
            {done ? (
              "Done"
            ) : (
              <>
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
                  <path d="M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
                </svg>
                Next line
              </>
            )}
          </button>
          <button
            type="button"
            className={pill}
            style={auto ? { background: TEAL, color: "#fff" } : { background: pal.chip, color: pal.ink }}
            onClick={toggleAuto}
            aria-pressed={auto}
            aria-label={auto ? "Stop auto-advance" : "Auto-advance"}
            title="Auto-advance (A)"
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
              {auto ? <path d="M6 19h4V5H6zm8-14v14h4V5z" /> : <path d="M8 5v14l11-7z" />}
            </svg>
          </button>
        </div>
        <p className="hidden md:block mt-2 text-center text-[11px]" style={{ color: pal.muted }}>
          Line {current + 1} of {flat.length} · Space / ↓ next · ↑ previous{canVoice ? " · V voice" : ""} · A auto · F full screen · Esc close · tap any line
        </p>
      </footer>
    </div>
  );
}
