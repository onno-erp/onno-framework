import { http, HttpResponse, type HttpHandler } from "msw";
import { fixtureFile, fixtureKey, isReadOnlyPost, looseKey } from "./fixture-keys";

/**
 * Replays the recorded API (`.storybook/fixtures/`) through Mock Service Worker: a read gets the
 * response recorded for the same path and query; failing that, one recorded with the same query
 * apart from dates; failing that, any response recorded for the path. Writes succeed without
 * persisting, so forms and commands can be clicked through. Stories add their own handlers in
 * `parameters.msw.handlers` for states the recording lacks (empty, failing, loading).
 */
const files = import.meta.glob<Record<string, unknown>>("./fixtures/**/*.json", { eager: true, import: "default" });

function recorded(pathname: string, params: URLSearchParams): { found: boolean; body?: unknown } {
  const entries = files[`./fixtures/${fixtureFile(pathname)}`];
  if (!entries) return { found: false };
  const exact = fixtureKey(params);
  if (exact in entries) return { found: true, body: entries[exact] };
  const loose = looseKey(exact);
  const near = Object.keys(entries).find((key) => looseKey(key) === loose);
  if (near !== undefined) return { found: true, body: entries[near] };
  return { found: true, body: entries[Object.keys(entries)[0]] };
}

/** What a path without a recording answers, so a component renders its empty state, not an error. */
function emptyFor(pathname: string): unknown {
  if (/\/aggregate$/.test(pathname)) return { buckets: [], truncated: false };
  if (/^\/api\/(list|registers|tasks|notifications|history|comments)\//.test(pathname) || /^\/api\/(tasks|notifications)$/.test(pathname)) {
    return { rows: [], nextCursor: null, hasMore: false };
  }
  return [];
}

const eventStream = () =>
  new HttpResponse(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(": storybook\n\n"));
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );

/** What a write sent with X-Onno-Undo answers: enough for the story's undo and redo to alternate. */
const undoAnswer = (change: string, kind: string, name: string, id: string) => ({
  "@undo": { steps: JSON.stringify({ change, kind, name, id }), records: [{ change, kind, name, id, title: "The Shadow of the Wind" }] },
});

export const onnoHandlers: HttpHandler[] = [
  http.get("/api/events", eventStream),
  http.get("/api/*", ({ request }) => {
    const url = new URL(request.url);
    const hit = recorded(url.pathname, url.searchParams);
    if (!hit.found) console.info(`[storybook] no recording for GET ${url.pathname}${url.search}`);
    return HttpResponse.json((hit.found ? hit.body : emptyFor(url.pathname)) as never);
  }),
  http.post("/api/undo", async ({ request }) => {
    const { steps } = (await request.json()) as { steps: string[] };
    const { change, kind, name, id } = JSON.parse(steps[0]);
    return HttpResponse.json(undoAnswer(change === "deleted" ? "restored" : "deleted", kind, name, id));
  }),
  http.post("/api/*", async ({ request }) => {
    const url = new URL(request.url);
    const hit = recorded(url.pathname, url.searchParams);
    if (hit.found) return HttpResponse.json(hit.body as never);
    if (isReadOnlyPost(url.pathname)) return HttpResponse.json(/\/validate$/.test(url.pathname) ? { valid: true, fieldErrors: {}, formErrors: [] } : []);
    // A write: echo what was sent (create/update return the record), or an empty success.
    const sent = await request.clone().json().catch(() => ({}));
    return HttpResponse.json({ id: crypto.randomUUID(), ...(sent as object) });
  }),
  http.put("/api/*", async ({ request }) => HttpResponse.json(await request.clone().json().catch(() => ({})))),
  http.patch("/api/*", async ({ request }) => HttpResponse.json(await request.clone().json().catch(() => ({})))),
  http.delete("/api/*", ({ request }) => {
    if (!request.headers.has("X-Onno-Undo")) return new HttpResponse(null, { status: 204 });
    const [kind, name, id] = new URL(request.url).pathname.split("/").slice(2);
    return HttpResponse.json(undoAnswer("deleted", kind, name, id));
  }),
];
