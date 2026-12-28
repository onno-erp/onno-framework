import { createContext, useContext, useEffect, useSyncExternalStore } from "react";

/**
 * Titles the open pages give their own workspace tabs, by path without a query. The shell knows an
 * entity's name but not a record's, so a record form publishes its title ("Orders SO-42") and a page
 * its header; until then the tab falls back to the route.
 */
let titles: ReadonlyMap<string, string> = new Map();
const listeners = new Set<() => void>();

const publish = (next: ReadonlyMap<string, string>) => {
  titles = next;
  listeners.forEach((notify) => notify());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The path of the surface a page is drawn in (set by the content pane). */
export const SurfacePathContext = createContext<string | null>(null);

/** Names the tab at `path`, by default the one this component is drawn in. An empty title does nothing. */
export function useTabTitle(title: string | null | undefined, path?: string): void {
  const surface = useContext(SurfacePathContext);
  const key = (path ?? surface)?.split("?")[0];
  useEffect(() => {
    // Kept after unmount: a background tab still needs its name.
    if (key && title && titles.get(key) !== title) publish(new Map(titles).set(key, title));
  }, [key, title]);
}

/** Every published title, for the shell. */
export const useTabTitles = (): ReadonlyMap<string, string> => useSyncExternalStore(subscribe, () => titles, () => titles);

/** Forgets them all (sign-out): the next user must not see this one's record names. */
export const clearTabTitles = (): void => publish(new Map());
