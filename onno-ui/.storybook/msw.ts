import type { RequestHandler } from "msw";
import { setupWorker, type SetupWorker } from "msw/browser";
import { onnoHandlers } from "./mock-api";

let started: Promise<SetupWorker> | null = null;

/** Starts Mock Service Worker once, with the recorded-API replay as its base handlers. */
export function startMockApi(): Promise<SetupWorker> {
  started ??= (async () => {
    const worker = setupWorker(...onnoHandlers);
    await worker.start({ onUnhandledRequest: "bypass", quiet: true, serviceWorker: { url: "./mockServiceWorker.js" } });
    return worker;
  })();
  return started;
}

/**
 * A story's own API answers, ahead of the recording — for states it lacks (empty, failing, slow):
 *
 *   export const Empty: Story = { beforeEach: mockApi(http.get("/api/list/*", () => HttpResponse.json({ rows: [] }))) };
 *
 * The overrides last for that story only, and are off while recording.
 */
export function mockApi(...handlers: RequestHandler[]) {
  return async () => {
    // Recording reads the live backend; a story's mocks would hide it.
    if (import.meta.env.STORYBOOK_ONNO_RECORD === "1") return;
    const worker = await startMockApi();
    worker.use(...handlers);
    return () => worker.resetHandlers();
  };
}
