"use client";

import { useEffect, useRef, useState } from "react";
import { youtubeId, type ReferenceMedia } from "@/lib/api";
import { cachedMediaUrl, isDownloadable, mediaState, onMediaState, type MediaState } from "@/lib/media";

const VIDEO_EXTS = new Set(["mp4", "mov", "webm", "mkv"]);

function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

/**
 * Audio or video player for a kalaam's reference recitation. Uploaded files
 * of saved kalaams are downloaded (lib/media.ts) and play from the device,
 * so they work offline; YouTube links need a connection.
 */
export default function ReferencePlayer({ media, title }: { media: ReferenceMedia; title: string }) {
  const online = useOnline();
  const embedId = youtubeId(media.url);
  const downloadable = !embedId && isDownloadable(media);
  const [state, setState] = useState<MediaState>("none");
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const player = useRef<HTMLMediaElement | null>(null);

  useEffect(() => {
    if (!downloadable) return;
    let alive = true;
    let objectUrl: string | null = null;
    const useCopy = async () => {
      const u = await cachedMediaUrl(media.url);
      if (!alive || !u) return;
      // Don't yank the source out from under someone who's listening.
      const el = player.current;
      if (el && !el.paused && el.currentTime > 0) {
        URL.revokeObjectURL(u);
        return;
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = u;
      setBlobUrl(u);
    };
    mediaState(media.url).then((s) => {
      if (!alive) return;
      setState(s);
      if (s === "ready") void useCopy();
    });
    const stop = onMediaState((url, s) => {
      if (url !== media.url) return;
      setState(s);
      if (s === "ready") void useCopy();
      if (s === "none") setBlobUrl(null);
    });
    return () => {
      alive = false;
      stop();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [downloadable, media.url]);

  const shell = (label: string, heading: string, body: React.ReactNode, foot?: React.ReactNode) => (
    <section aria-label={label} className="mb-10 rounded-2xl hairline bg-surface-container-low p-4 md:p-5">
      <p className="font-mono text-[11px] uppercase tracking-widest text-outline mb-3">{heading}</p>
      {body}
      {foot}
    </section>
  );
  const note = (text: string) => <p className="text-sm text-on-surface-variant">{text}</p>;

  // A pasted YouTube link (no uploaded file): use YouTube's own player.
  if (embedId) {
    if (!online) {
      return shell(
        "Watch this kalaam",
        "Watch the recitation",
        note("You're offline — the YouTube video plays when you're back online."),
      );
    }
    return shell(
      "Watch this kalaam",
      "Watch the recitation",
      <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-black">
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${embedId}?rel=0`}
          title={`Recitation of ${title}`}
          loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
          className="absolute inset-0 w-full h-full"
        />
      </div>,
    );
  }

  const ext = (media.extension || media.url.split(".").pop() || "").toLowerCase();
  const isVideo = media.sourceType === "video_file" || VIDEO_EXTS.has(ext);
  const heading = isVideo ? "Watch the recitation" : "Listen to the recitation";
  const label = isVideo ? "Watch this kalaam" : "Listen to this kalaam";

  if (!online && !blobUrl) {
    return shell(
      label,
      heading,
      note(
        state === "downloading"
          ? "You're offline — this recitation hadn't finished downloading."
          : state === "blocked"
            ? "You're offline — this recitation can't be downloaded, so it plays online only."
            : "You're offline — this recitation isn't downloaded. Save the kalaam to keep its recitation on this device.",
      ),
    );
  }

  const src = blobUrl ?? media.url;
  const status =
    state === "ready"
      ? "✓ Available offline"
      : state === "downloading"
        ? "Downloading for offline…"
        : state === "blocked"
          ? "This recitation can't be downloaded — it plays online only."
          : state === "error"
            ? "Couldn't download this recitation for offline use."
            : null;

  return shell(
    label,
    heading,
    isVideo ? (
      <video
        ref={(el) => {
          player.current = el;
        }}
        controls
        playsInline
        preload="metadata"
        src={src}
        className="w-full max-h-[420px] rounded-xl bg-black"
        aria-label={`Recitation of ${title}`}
      />
    ) : (
      <audio
        ref={(el) => {
          player.current = el;
        }}
        controls
        preload="metadata"
        src={src}
        className="w-full"
        aria-label={`Recitation of ${title}`}
      />
    ),
    status ? (
      <p className={`mt-2 text-xs ${state === "ready" ? "text-secondary font-medium" : "text-outline"}`} role="status">
        {status}
      </p>
    ) : null,
  );
}
