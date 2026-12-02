/**
 * How a recorded API response is filed, shared by the recorder (Node) and the replaying MSW
 * handlers (browser). One JSON file per API path (`/api/list/documents/orders` →
 * `list/documents/orders.json`), holding one entry per query string.
 */

/** POSTs that only read (pickers, validation previews, live checks) are recorded like GETs. */
const READ_ONLY_POSTS = [/^\/api\/ref-options\/(search|decorate)$/, /\/validate$/, /^\/api\/checks\//];

export function isReadOnlyPost(pathname: string): boolean {
  return READ_ONLY_POSTS.some((p) => p.test(pathname));
}

export function isRecordable(method: string, pathname: string): boolean {
  if (pathname === "/api/events" || pathname.startsWith("/api/auth/login")) return false;
  return method === "GET" || (method === "POST" && isReadOnlyPost(pathname));
}

/**
 * Lower-cased: the API takes entity names in any case (`/list/catalogs/Books` and `…/books`), and a
 * case-insensitive disk (macOS) would record both into one file the browser then cannot find.
 */
export function fixtureFile(pathname: string): string {
  const rel = pathname.replace(/^\/api\//, "").replace(/\/+$/, "") || "index";
  return rel.split("/").map((s) => decodeURIComponent(s).replace(/[^\w.-]+/g, "_")).join("/").toLowerCase() + ".json";
}

/** Parameters that carry a moment in time: a time range's ends, a balance date, a slice date. */
const TIME_PARAMS = new Set(["from", "to", "asOf", "at"]);
const HOUR = 3_600_000;

/**
 * A moment as whole hours from now (`@-720h`), so "the last 30 days" recorded last month and
 * replayed today file under the same key, while the current and the previous period stay apart.
 */
function relative(value: string, now: number): string {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return value;
  return `@${Math.round((time - now) / HOUR)}h`;
}

/** The query string with parameters sorted and moments made relative, so equal reads share a key. */
export function fixtureKey(params: URLSearchParams, now = Date.now()): string {
  const sorted = [...params.entries()]
    .map(([name, value]): [string, string] => [name, TIME_PARAMS.has(name) ? relative(value, now) : value])
    .sort(([a], [b]) => a.localeCompare(b));
  return new URLSearchParams(sorted).toString();
}

/** The key without its moments — the next-best match when no exact key was recorded. */
export function looseKey(key: string): string {
  const params = new URLSearchParams(key);
  for (const name of TIME_PARAMS) params.delete(name);
  return params.toString();
}
