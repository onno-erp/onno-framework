import { onTestFinished, vi } from "vitest";
import * as api from "@/lib/api";
import { startQueryInvalidation } from "@/lib/query";

/** Drive the real shared bus and cache bridge while replacing only the network stream. */
export function liveEvents() {
  const stream = vi.spyOn(api, "streamUiEvents").mockImplementation((_emit, signal) =>
    new Promise(resolve => signal.addEventListener("abort", () => resolve(), { once: true })));
  const stop = startQueryInvalidation();
  onTestFinished(() => { stop(); stream.mockRestore(); });
  return stream.mock.calls[0][0];
}
