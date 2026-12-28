import type { ModelEntity } from "./app-model";
import type { UiEvent } from "./types";

export type EntityTarget = { kind: ModelEntity["kind"]; name: string; id?: string };
export type ChangeIds = readonly string[] | null;
export const ENTITY_DEBOUNCE_MS = 100;

/** Match the server's entity lookup. Keep the actual route and logical name for requests. */
export function entityNameKey(name: string): string {
  return name.replace(/[ _]/g, "").toLowerCase();
}

/** Both widget sources and SSE use singular kinds. Special events have their own subscribers. */
export function entityTarget(source: Pick<UiEvent, "entityType" | "entityName"> | null): EntityTarget | null {
  const name = source?.entityName;
  if (!name) return null;
  switch (source.entityType) {
    case "catalog": return { kind: "catalogs", name };
    case "document": return { kind: "documents", name };
    case "register": return { kind: "registers", name };
    default: return null;
  }
}

export function routeTarget(route: string): EntityTarget | null {
  const [, kind, name] = /^\/?([^/]+)\/([^/]+)$/.exec(route) ?? [];
  if (kind === "information-registers") return { kind: "registers", name };
  return kind === "catalogs" || kind === "documents" || kind === "registers" ? { kind, name } : null;
}

export const changesKey = (kind: EntityTarget["kind"], name: string) =>
  ["onno-changes", kind, entityNameKey(name)] as const;

/** Each write is a separate signal, even when two consecutive edits touch the same id. */
export type EntityChange = { seq: number; ids: ChangeIds; live?: AbortSignal };
