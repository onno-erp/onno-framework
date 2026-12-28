import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { UiEvent } from "@/lib/types";

type Attempt = { onEvent: (e: UiEvent) => void; signal: AbortSignal; active: () => void; fail: (e: unknown) => void };
const h = vi.hoisted(() => ({ attempts: [] as unknown[] }));
const attempts = h.attempts as Attempt[];
vi.mock("@/lib/api", () => ({
  streamUiEvents: (onEvent: Attempt["onEvent"], signal: AbortSignal, active: () => void) => new Promise<void>((_, fail) => {
    h.attempts.push({ onEvent, signal, active, fail });
    signal.addEventListener("abort", () => fail(new DOMException("aborted", "AbortError")), { once: true });
  }),
}));

let bus: typeof import("@/lib/ui-event-bus");
let seen: string[];
let off: () => void;
const settle = () => vi.advanceTimersByTimeAsync(0);
const last = () => attempts[attempts.length - 1];

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  attempts.length = 0;
  bus = await import("@/lib/ui-event-bus");
  seen = [];
  off = bus.subscribeUiEvents((e) => seen.push(e.type));
  last().onEvent({ type: "ready" });
});
afterEach(() => { off(); vi.useRealTimers(); });

it("reports a lost stream, backs off, and asks everyone to load again once it is back", async () => {
  expect(seen).toEqual(["ready"]);
  last().fail(new TypeError("network"));
  await settle();
  expect(bus.isConnected()).toBe(false);
  await vi.advanceTimersByTimeAsync(1500);
  expect(attempts).toHaveLength(2);
  last().fail(new TypeError("network"));
  await vi.advanceTimersByTimeAsync(999);
  expect(attempts).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(2001);
  expect(attempts).toHaveLength(3);
  last().onEvent({ type: "ready" });
  expect(bus.isConnected()).toBe(true);
  expect(seen).toEqual(["ready", "ready", "resync"]);
});

it("replaces a stream that went silent, not one that only carries keep-alives", async () => {
  for (let i = 0; i < 6; i++) { await vi.advanceTimersByTimeAsync(20_000); last().active(); }
  expect(attempts).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(61_000);
  expect(attempts).toHaveLength(2);
  expect(attempts[0].signal.aborted).toBe(true);
  expect(bus.isConnected()).toBe(false);
  last().onEvent({ type: "ready" });
  expect(bus.isConnected()).toBe(true);
  expect(seen).toEqual(["ready", "ready", "resync"]);
});

it("stops on a lapsed session until the user is back", async () => {
  last().fail(Object.assign(new Error("401"), { status: 401 }));
  await vi.advanceTimersByTimeAsync(120_000);
  expect(attempts).toHaveLength(1);
  expect(bus.isConnected()).toBe(true);
  bus.wakeUiEvents();
  expect(attempts).toHaveLength(2);
});
