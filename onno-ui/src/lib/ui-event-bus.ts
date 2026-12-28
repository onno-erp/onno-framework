import { shellBackend } from "./shell-backend";
import type { UiEvent } from "./types";

/**
 * One shared SSE connection per origin, across every browser tab.
 *
 * Each tab used to open its own long-lived `/api/events` stream. Browsers cap concurrent
 * connections per origin (~6 over HTTP/1.1, and that pool is shared across every tab of the
 * origin) while the server holds each stream open forever — so a handful of open tabs exhausted
 * the pool: extra tabs never received live updates and even ordinary API calls were starved
 * behind the parked streams (issue #186).
 *
 * Instead, a single "leader" tab — elected with the Web Locks API — holds the one stream and
 * rebroadcasts every event to the other tabs over a {@link BroadcastChannel}. When the leader tab
 * closes, the browser releases its lock and another tab transparently takes over. Browsers without
 * Web Locks or BroadcastChannel fall back to the original per-tab stream.
 */

const CHANNEL_NAME = "onno-ui-events";
const LEADER_LOCK = "onno-ui-events-leader";
/** First and longest wait before reconnecting; each wait is jittered so a restarted server is not hit at once. */
const RECONNECT_MS = 1000;
const RECONNECT_MAX_MS = 30_000;
/** The server sends a keep-alive every 20 s. A stream silent for longer is dead, whatever the socket says. */
const SILENCE_MS = 50_000;

type Listener = (event: UiEvent) => void;

const listeners = new Set<Listener>();
let channel: BroadcastChannel | null = null;
let releaseLock: (() => void) | null = null;
let stopStream: (() => void) | null = null;
let running = false;
/** Ends the current attempt: the browser knows the network is gone, the socket may not for a while. */
let dropStream: (() => void) | null = null;
/** Reconnects now if the stream is waiting, stopped by a lapsed session, or silent. Set while leading. */
let wakeStream: (() => void) | null = null;

/** What the tabs tell each other beside events: the leader's connection state, a follower's nudge. */
type Control = { control: "connected" | "lost" | "wake" };

/**
 * Whether live events are flowing. It says nothing about whether a save would succeed; the message
 * shown for it must not either.
 */
let connected = true;
const connectionListeners = new Set<() => void>();

function setConnected(next: boolean) {
  if (connected === next) return;
  connected = next;
  for (const listener of connectionListeners) listener();
}

export function subscribeConnection(listener: () => void): () => void {
  connectionListeners.add(listener);
  return () => connectionListeners.delete(listener);
}

export function isConnected(): boolean {
  return connected;
}

function onControl({ control }: Control) {
  if (control === "wake") wakeStream?.();
  else setConnected(control === "connected");
}

/** Reconnect without waiting: the network or the page came back, or the user signed in again. */
export function wakeUiEvents(): void {
  if (wakeStream) wakeStream();
  else channel?.postMessage({ control: "wake" } satisfies Control);
}

/** Tell this tab's listeners that events may have been missed, so they load again. */
export function resyncUiEvents(): void {
  deliver({ type: "resync" });
}

const onOffline = () => dropStream?.();
const onVisible = () => { if (document.visibilityState === "visible") wakeUiEvents(); };

/**
 * Dev live-reload. Every stream's opening `ready` ack carries the server's `bootId` (one per
 * application-context incarnation) and its `devMode` flag. The first ack this tab sees baselines
 * the id; a later ack with a different id means the stream reconnected because the server was
 * rebuilt under us (a devtools restart after a recompile) — every layout/page/entity the tab has
 * rendered is stale, so in dev mode we answer with a full page reload. Guarded on `devMode` so a
 * production redeploy never reloads a page out from under a user. Followers that joined after the
 * leader's initial ack miss the baseline and skip the first restart — acceptable for a dev loop
 * that is overwhelmingly single-tab.
 */
let lastBootId: string | null = null;

function checkServerRestart(event: UiEvent) {
  // An explicit dev-server push ("refresh now" — e.g. the .onno-reload trigger file was touched).
  // The server only emits it in dev mode; the flag rides along as belt-and-braces.
  if (event.type === "reload" && event.devMode) {
    window.location.reload();
    return;
  }
  if (event.type !== "ready" || !event.bootId) return;
  if (lastBootId !== null && lastBootId !== event.bootId && event.devMode) {
    window.location.reload();
    return;
  }
  lastBootId = event.bootId;
}

function deliver(event: UiEvent) {
  if (!event || typeof event !== "object" || typeof event.type !== "string") return;
  checkServerRestart(event);
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      // App components share this bus with the shell. One faulty listener must not starve every
      // listener registered after it (or break the stream parser's delivery loop).
      console.error("[onno] live-event listener failed", error);
    }
  }
}

/**
 * Hold the single SSE stream and reconnect on drop. The leader also fans every event out over the
 * BroadcastChannel; the fallback (no cross-tab primitives) keeps the event purely local.
 */
function startStream(broadcast: boolean, inherited = false) {
  const stream = shellBackend().events;
  if (!stream) return;
  let stopped = false;
  let paused = false; // by a lapsed session, until wakeStream
  let failures = 0;
  let missed = inherited || !connected; // events may have gone by since the last `ready`
  let retry: number | undefined;
  let attempt: AbortController | null = null;
  let lastActivity = 0;

  const send = (message: UiEvent | Control) => { if (broadcast) channel?.postMessage(message); };
  const silent = () => Date.now() - lastActivity > SILENCE_MS;

  const connect = () => {
    window.clearTimeout(retry);
    retry = undefined;
    paused = false;
    const controller = new AbortController();
    attempt = controller;
    lastActivity = Date.now();
    const current = () => attempt === controller && !stopped;

    stream((event) => {
      if (!current()) return;
      deliver(event);
      send(event);
      if (event?.type !== "ready") return;
      failures = 0;
      setConnected(true);
      send({ control: "connected" });
      if (missed) {
        missed = false;
        const resync: UiEvent = { type: "resync" };
        deliver(resync);
        send(resync);
      }
    }, controller.signal, () => { lastActivity = Date.now(); })
      .catch((err: unknown) => {
        // A 401 means the session lapsed — streamUiEvents already handed off to auth recovery. Stop
        // reconnecting, so /api/events isn't hit every few seconds with 401s; signing in again wakes
        // the stream. Any other error (a dropped stream, a server restart) reconnects.
        if (current() && (err as { status?: number })?.status === 401) paused = true;
      })
      .finally(() => {
        if (!current()) return;
        attempt = null;
        missed = true;
        if (paused) return;
        setConnected(false);
        send({ control: "lost" });
        const wait = Math.min(RECONNECT_MAX_MS, RECONNECT_MS * 2 ** failures++);
        retry = window.setTimeout(connect, wait * (0.5 + Math.random()));
      });
  };

  /** Drop an attempt whose socket is dead but never said so (sleep, a changed network). */
  const replaceSilent = () => {
    if (!attempt || !silent()) return;
    const dead = attempt;
    missed = true;
    setConnected(false);
    send({ control: "lost" });
    connect();
    dead.abort();
  };

  wakeStream = () => {
    if (attempt) replaceSilent();
    else {
      failures = 0;
      connect();
    }
  };
  dropStream = () => attempt?.abort();
  const watchdog = window.setInterval(replaceSilent, SILENCE_MS / 5);
  stopStream = () => {
    stopped = true;
    wakeStream = null;
    dropStream = null;
    window.clearTimeout(retry);
    window.clearInterval(watchdog);
    attempt?.abort();
  };

  connect();
}

function start() {
  // A backend without live events: listeners stay registered and simply never fire.
  if (running || !shellBackend().events) return;
  running = true;
  window.addEventListener("online", wakeUiEvents);
  window.addEventListener("offline", onOffline);
  document.addEventListener("visibilitychange", onVisible);

  const canShare =
    typeof BroadcastChannel !== "undefined" &&
    typeof navigator !== "undefined" &&
    "locks" in navigator;

  if (!canShare) {
    // No cross-tab primitives — degrade to the original per-tab stream.
    startStream(false);
    return;
  }

  channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = ({ data }: MessageEvent<UiEvent | Control>) => {
    if (data && "control" in data) onControl(data);
    else deliver(data);
  };
  // This user is signed in; a leader that stopped at an expired session may not know yet.
  channel.postMessage({ control: "wake" } satisfies Control);

  // Become leader as soon as the lock is free. request() queues behind the current holder; its
  // callback holds the lock (and thus leadership) until we resolve `released`. A leader tab that
  // closes releases the lock automatically, so a queued follower takes over.
  let granted = false;
  let queued = false;
  navigator.locks
    .request(LEADER_LOCK, () =>
      new Promise<void>((resolve) => {
        if (!running) {
          resolve(); // torn down before we won the election — don't open a stream
          return;
        }
        granted = true;
        releaseLock = resolve;
        // Queued behind another tab: what happened since its stream ended reached nobody.
        startStream(true, queued);
      })
    )
    .catch(() => {
      // Lock request rejected (unexpected) — leave the tab as a passive channel follower.
    });
  // Asked after the request, which a free lock grants first: held but not ours means we are waiting.
  navigator.locks.query?.()
    .then(({ held }) => { queued = !granted && !!held?.some((lock) => lock.name === LEADER_LOCK); })
    .catch(() => { /* taken for the first leader */ });
}

function stop() {
  running = false;
  window.removeEventListener("online", wakeUiEvents);
  window.removeEventListener("offline", onOffline);
  document.removeEventListener("visibilitychange", onVisible);
  setConnected(true);
  stopStream?.();
  stopStream = null;
  channel?.close();
  channel = null;
  releaseLock?.(); // frees the lock so another tab can lead
  releaseLock = null;
}

/**
 * Subscribe to live UI events. The first subscriber opens (or joins) the shared stream; the last
 * one to unsubscribe tears it down. Returns an unsubscribe function.
 */
export function subscribeUiEvents(listener: Listener): () => void {
  listeners.add(listener);
  start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}
