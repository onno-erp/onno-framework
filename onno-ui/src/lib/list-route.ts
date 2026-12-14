/** Internal route state for a standalone list hosted in a workspace tab. */
export type ListRoute = {
  path: string;
  /** Replace query-only list edits; push deliberate slice changes into tab/browser history. */
  change: (path: string, replace: boolean) => void;
};
