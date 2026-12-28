import type { AgentPermissions } from "./api";
import { modelOutsideReact } from "./model-store";

export const PERMISSION_KINDS = ["save", "post", "delete", "commands"] as const;
/** In ascending order. */
export const PERMISSION_LEVELS = ["OFF", "ASK", "AUTOMATIC"] as const;

export type PermissionKind = typeof PERMISSION_KINDS[number];
export type PermissionLevel = typeof PERMISSION_LEVELS[number];

/** The levels up to the application's limit. */
export const levelsWithin = (limit: PermissionLevel) => PERMISSION_LEVELS.slice(0, PERMISSION_LEVELS.indexOf(limit) + 1);

// One browser may serve several people: what one of them allows is not allowed by the next.
const storageKey = () => `onno.agent.permissions.${modelOutsideReact()?.user?.username ?? ""}`;

/** What this user chose in this browser, within the application's limit; "ask" where they chose nothing. */
export function storedPermissions(limit: AgentPermissions): AgentPermissions {
  let stored: Partial<Record<PermissionKind, unknown>> = {};
  try {
    stored = JSON.parse(window.localStorage.getItem(storageKey()) ?? "{}") ?? {};
  } catch { /* Unreadable or not available: nothing was chosen. */ }
  const level = (kind: PermissionKind) => {
    const levels = levelsWithin(limit[kind]);
    return levels.find(each => each === stored[kind]) ?? levels[Math.min(1, levels.length - 1)];
  };
  return { save: level("save"), post: level("post"), delete: level("delete"), commands: level("commands") };
}

export function storePermissions(permissions: AgentPermissions) {
  try {
    window.localStorage.setItem(storageKey(), JSON.stringify(permissions));
  } catch { /* It holds until the page is reloaded. */ }
}
