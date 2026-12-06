"use client";

// Voice follow for the website teleprompter: the browser version of the app's
// "follow my voice" (client/lib/screens/practice_mode_screen.dart).
//
// Same protocol as the app, so the server needs no changes:
//   1. open a socket.io connection signed in with the user's token;
//   2. emit `voice:soloStart { kalaamId }`; the API opens a speech-recognition
//      (Vosk) stream for this socket and replies `voice:ready`;
//   3. stream the microphone as raw 16 kHz mono 16-bit PCM via `voice:frame`;
//   4. the API matches what it hears to the kalaam's lines and sends
//      `voice:soloStanzaChanged { stanza, line }` back to this socket only;
//   5. `voice:end` (or disconnecting) closes the stream.
//
// Recognition and matching happen on the server; the browser only records.
import type { Socket } from "socket.io-client";
import { API_URL } from "@/lib/api";

export type VoiceState = "starting" | "waking" | "listening" | "error";

export type VoiceHandlers = {
  onLine: (stanza: number, line: number) => void;
  onLevel: (level: number) => void; // 0..1, for the meter
  onState: (state: VoiceState, message?: string) => void;
};

const SAMPLE_RATE = 16000;
const FRAME_MS = 100; // send ~100 ms of audio per frame (3.2 KB)
const READY_TIMEOUT_MS = 75_000; // the speech service may be waking up (~50 s)

/** True when this browser can record and process audio for voice follow. */
export function voiceFollowSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof AudioWorkletNode !== "undefined"
  );
}

// Runs on the audio thread: mixes to mono, downsamples to 16 kHz (averaging
// each output sample's input span, which also filters out high frequencies),
// converts to 16-bit PCM and posts ~100 ms chunks plus a loudness level.
const WORKLET = `
class PcmDownsampler extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ratio = sampleRate / ${SAMPLE_RATE};
    this.frame = Math.round(${SAMPLE_RATE} * ${FRAME_MS} / 1000);
    this.out = new Int16Array(this.frame);
    this.n = 0;
    this.acc = 0;     // sum of input samples for the current output sample
    this.count = 0;   // how many input samples are in acc
    this.need = this.ratio;
    this.sq = 0;      // for the level meter
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length) return true;
    const ch = input.length;
    const len = input[0].length;
    for (let i = 0; i < len; i++) {
      let v = 0;
      for (let c = 0; c < ch; c++) v += input[c][i];
      v /= ch;
      this.acc += v;
      this.count += 1;
      if (this.count >= this.need) {
        let s = this.acc / this.count;
        s = s < -1 ? -1 : s > 1 ? 1 : s;
        this.out[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        this.sq += s * s;
        this.acc = 0;
        this.need += this.ratio - this.count;
        this.count = 0;
        if (this.n === this.frame) {
          const rms = Math.sqrt(this.sq / this.frame);
          this.port.postMessage({ pcm: this.out.buffer, level: Math.min(1, rms * 4) }, [this.out.buffer]);
          this.out = new Int16Array(this.frame);
          this.n = 0;
          this.sq = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('pcm-downsampler', PcmDownsampler);
`;

/**
 * Starts voice follow for a kalaam. Resolves once the microphone is open;
 * progress and errors arrive through `handlers.onState`. Returns `stop()`.
 */
export async function startVoiceFollow(kalaamId: string, token: string, handlers: VoiceHandlers): Promise<() => void> {
  handlers.onState("starting");

  // Ask for the microphone first, so a refusal stops here.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });

  let stopped = false;
  let ready = false;
  let socket: Socket | null = null;
  let ctx: AudioContext | null = null;
  let node: AudioWorkletNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let workletUrl: string | null = null;
  const timers: number[] = [];

  const stop = () => {
    if (stopped) return;
    stopped = true;
    timers.forEach((t) => window.clearTimeout(t));
    try {
      if (socket?.connected) socket.emit("voice:end", {});
    } catch {}
    socket?.disconnect();
    node?.port.close();
    node?.disconnect();
    source?.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    void ctx?.close().catch(() => {});
    if (workletUrl) URL.revokeObjectURL(workletUrl);
    handlers.onLevel(0);
  };
  const fail = (message: string) => {
    if (stopped) return;
    stop();
    handlers.onState("error", message);
  };

  try {
    // Native-rate context (some browsers can't mix rates); the worklet resamples.
    ctx = new AudioContext();
    workletUrl = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
    await ctx.audioWorklet.addModule(workletUrl);
    source = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, "pcm-downsampler", { numberOfInputs: 1, numberOfOutputs: 0 });
    node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
      if (stopped) return;
      handlers.onLevel(e.data.level);
      if (ready && socket?.connected) socket.emit("voice:frame", e.data.pcm);
    };
    source.connect(node);
    if (ctx.state === "suspended") await ctx.resume();
  } catch {
    fail("Couldn't start the microphone in this browser.");
    return stop;
  }

  const { io } = await import("socket.io-client");
  if (stopped) return stop;
  socket = io(API_URL.replace(/\/api$/, ""), {
    transports: ["websocket"],
    auth: { token },
    reconnection: false,
    forceNew: true,
  });
  socket.on("connect", () => socket?.emit("voice:soloStart", { kalaamId }));
  socket.on("connect_error", () => fail("Couldn't reach the server. Check your connection and try again."));
  socket.on("disconnect", () => !stopped && fail("Voice follow stopped: the connection was lost."));
  socket.on("voice:ready", () => {
    if (stopped) return;
    ready = true;
    timers.forEach((t) => window.clearTimeout(t));
    handlers.onState("listening");
  });
  socket.on("voice:error", (e: { message?: string } | undefined) => {
    const m = e?.message || "";
    if (/not authenticated/i.test(m)) fail("Sign in again to use voice follow.");
    else if (/busy/i.test(m)) fail("Voice follow is busy right now — please try again in a minute.");
    else fail("Voice follow isn't available right now. Please try again later.");
  });
  socket.on("voice:soloStanzaChanged", (d: { stanza?: number; line?: number } | undefined) => {
    if (!stopped && Number.isInteger(d?.stanza) && Number.isInteger(d?.line)) handlers.onLine(d!.stanza!, d!.line!);
  });

  // The speech service sleeps when idle; say so instead of looking stuck.
  timers.push(window.setTimeout(() => !ready && !stopped && handlers.onState("waking"), 4000));
  timers.push(window.setTimeout(() => !ready && fail("Voice follow didn't start in time. Please try again."), READY_TIMEOUT_MS));
  return stop;
}
