"use client";

// Live like / save / read counts: the API broadcasts `kalaam:engagement` to
// everyone in the `kalaam:<id>` room whenever a count changes (the app's
// detail screen uses the same room).
import type { Socket } from "socket.io-client";
import { API_URL } from "@/lib/api";

export type Engagement = { kalaamId: string; likesCount?: number; savesCount?: number; reads?: number };

let socket: Promise<Socket> | null = null;
const rooms = new Map<string, number>();

function connect(): Promise<Socket> {
  // Loaded on demand so pages without counts don't ship the client.
  socket ??= import("socket.io-client").then(({ io }) => {
    const s = io(API_URL.replace(/\/api$/, ""), { transports: ["websocket"], reconnection: true });
    // Rejoin rooms after a reconnect (server restarts, network changes).
    s.on("connect", () => rooms.forEach((_, id) => s.emit("kalaam:join", { kalaamId: id })));
    return s;
  });
  return socket;
}

/** Calls `onChange` whenever someone likes, saves or reads this kalaam. Returns an unsubscribe. */
export function watchKalaam(kalaamId: string, onChange: (e: Engagement) => void): () => void {
  let active = true;
  const handler = (e: Engagement) => {
    if (active && e?.kalaamId === kalaamId) onChange(e);
  };
  rooms.set(kalaamId, (rooms.get(kalaamId) ?? 0) + 1);
  connect()
    .then((s) => {
      if (!active) return;
      s.on("kalaam:engagement", handler);
      if (s.connected) s.emit("kalaam:join", { kalaamId });
    })
    .catch(() => {});
  return () => {
    active = false;
    const n = (rooms.get(kalaamId) ?? 1) - 1;
    if (n > 0) rooms.set(kalaamId, n);
    else rooms.delete(kalaamId);
    socket?.then((s) => {
      s.off("kalaam:engagement", handler);
      if (n <= 0) s.emit("kalaam:leave", { kalaamId });
    });
  };
}
