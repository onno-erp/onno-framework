import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ListColumn } from "../components/lists/entity-list";
import { api } from "./api";
import { notifyError } from "./notify-error";
import { queryClient } from "./query";
import {
  isDefaultLayout,
  isValidViewKey,
  layoutColumns,
  layoutToState,
  parseListViewState,
  resolveColumnLayout,
  type ColumnLayoutItem,
  type ListViewState,
} from "./list-view-state";

/** How long the list waits after the last resize/move/toggle before saving. */
export const VIEW_STATE_SAVE_DELAY_MS = 600;

const viewStateKey = (key: string) => ["onno", "@view-state", key] as const;

export type ListViewStateOptions = {
  /** Where the state is saved (`documents/orders`); without one it lasts while the list is mounted. */
  viewKey?: string | null;
  /** Every column the user may choose from (layer 1). */
  available: readonly ListColumn[];
  /** The developer's visible columns, in order (layer 2). */
  developer: readonly ListColumn[];
  /** False ignores any saved state and offers no changes (`list.configurable: false`, touch layout). */
  enabled: boolean;
};

export type ListViewStateController = {
  /** The visible columns after the user's layer: what the table renders. */
  columns: readonly ListColumn[];
  /** Every offered column in menu order, with visibility and the user's width. */
  layout: readonly ColumnLayoutItem[];
  /** True while the layout differs from the developer's default (the "Reset" item is useful). */
  customized: boolean;
  /** False until a keyed list has its saved state (or knows it has none). */
  ready: boolean;
  /** True when changes are saved on the server, false when they last for the session only. */
  persistent: boolean;
  /** Apply a layout change; it shows at once and is saved after a short pause. */
  update: (change: (layout: readonly ColumnLayoutItem[]) => ColumnLayoutItem[]) => void;
  /** Drop the user's layer: back to the developer's default, removing the saved state. */
  reset: () => void;
};

/**
 * The user's column layout for one list (#625): loads the saved state for `viewKey`, merges it over
 * the developer's columns, and saves changes optimistically after {@link VIEW_STATE_SAVE_DELAY_MS}.
 * A pending save is flushed when the list unmounts or the page is hidden, so a reload keeps it.
 * Load failures fall back to the default silently; a failed save is reported once.
 */
export function useListViewState({ viewKey, available, developer, enabled }: ListViewStateOptions): ListViewStateController {
  const key = enabled && isValidViewKey(viewKey) ? viewKey : null;
  const query = useQuery({
    queryKey: viewStateKey(key ?? ""),
    queryFn: async (): Promise<ListViewState | null> => parseListViewState((await api.getViewState(key!))?.state),
    enabled: key != null,
    staleTime: Infinity,
    retry: false,
  }, queryClient);

  // Session state: the only state of an unkeyed list, and the optimistic value of a keyed one.
  const [local, setLocal] = useState<{ key: string | null; state: ListViewState | null } | null>(null);
  const own = local && local.key === key ? local : null;
  const state: ListViewState | null = !enabled ? null : own ? own.state : key ? query.data ?? null : null;

  const layout = useMemo(() => resolveColumnLayout(available, developer, state), [available, developer, state]);
  const columns = useMemo(
    () => (state ? layoutColumns(layout, available, developer) : developer),
    [state, layout, available, developer]
  );
  const layoutRef = useRef(layout);
  useLayoutEffect(() => {
    layoutRef.current = layout;
  }, [layout]);

  const pending = useRef<{ key: string; state: ListViewState } | null>(null);
  const timer = useRef<number | null>(null);
  const flush = useCallback((keepalive: boolean) => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
    const save = pending.current;
    pending.current = null;
    if (save) api.saveViewState(save.key, save.state, { keepalive }).catch((e: unknown) => notifyError(e));
  }, []);

  useEffect(() => {
    const onHide = () => flush(true);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      flush(true);
    };
  }, [flush, key]);

  const update = useCallback((change: (layout: readonly ColumnLayoutItem[]) => ColumnLayoutItem[]) => {
    if (!enabled) return;
    const next = layoutToState(change(layoutRef.current));
    // Another action can run before React commits the new layout.
    layoutRef.current = resolveColumnLayout(available, developer, next);
    setLocal({ key, state: next });
    if (key == null) return;
    queryClient.setQueryData(viewStateKey(key), next);
    pending.current = { key, state: next };
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => flush(false), VIEW_STATE_SAVE_DELAY_MS);
  }, [available, developer, enabled, key, flush]);

  const reset = useCallback(() => {
    if (!enabled) return;
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    layoutRef.current = resolveColumnLayout(available, developer, null);
    setLocal({ key, state: null });
    if (key == null) return;
    queryClient.setQueryData(viewStateKey(key), null);
    api.resetViewState(key).catch((e: unknown) => notifyError(e));
  }, [available, developer, enabled, key]);

  return {
    columns,
    layout,
    customized: state != null && !isDefaultLayout(layout, developer),
    ready: key == null || !query.isPending,
    persistent: key != null,
    update,
    reset,
  };
}
