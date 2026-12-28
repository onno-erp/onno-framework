import { BASE_PATH } from "./base-path";

declare global {
  interface Window { __onnoShellVersion?: string }
}

/** The build this page came from, as the server that served it named it; absent in the dev server. */
export function pageVersion(): string | undefined {
  return typeof window === "undefined" ? undefined : window.__onnoShellVersion;
}

/**
 * Whether the server now hands out another build than this page's. Asked when a file of this page is
 * missing: a deployment removed it only if so, otherwise the request itself failed. Anything but
 * onno's own page (a proxy's error page, no connection) is not an answer.
 */
export async function isOutdated(): Promise<boolean> {
  const mine = pageVersion();
  if (!mine) return false;
  try {
    const response = await fetch(BASE_PATH, { headers: { Accept: "text/html" }, cache: "no-store" });
    const served = /__onnoShellVersion = "([0-9a-f]+)"/.exec(await response.text())?.[1];
    return !!served && served !== mine;
  } catch {
    return false;
  }
}
