import { QueryObserver } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { changesKey, entityNameKey, ENTITY_DEBOUNCE_MS, type ChangeIds, type EntityChange, type EntityTarget } from "../lib/entity-events";
import { pendingEntityChange, queryClient } from "../lib/query";

/**
 * Follow an entity's cache signal, optionally for one record. Live changes coalesce into
 * distinct ids, or null if the collection changed. A matching record update still reaches
 * its form when the list needs a full refresh. Commands request an immediate refresh.
 * A null target disables the subscription.
 */
export function useEntityEvents(
  target: EntityTarget | null,
  onChange: (ids: ChangeIds) => void,
  { debounce = ENTITY_DEBOUNCE_MS }: { debounce?: number } = {},
): void {
  const handler = useRef(onChange);
  handler.current = onChange;
  const lastChange = useRef<{ data: EntityChange; id?: string } | null>(null);
  const { kind, id } = target ?? {};
  const name = target && entityNameKey(target.name);
  useEffect(() => {
    if (!kind || !name) return;
    // Observe writes before React batches renders: two updates in one tick must retain both ids.
    const observer = new QueryObserver<EntityChange>(queryClient, {
      queryKey: changesKey(kind, name), enabled: false, staleTime: Infinity,
    });
    const initial = observer.getCurrentResult().data;
    let seen = initial?.seq;
    const pending = new Set<string>();
    let collection = false;
    let timer: number | undefined;
    let live: AbortSignal | undefined;
    const cancel = () => {
      window.clearTimeout(timer);
      live?.removeEventListener("abort", cancel);
      live = undefined;
      pending.clear();
      collection = false;
    };
    const flush = () => {
      const ids = collection && !(id && pending.has(id)) ? null : [...pending];
      cancel();
      handler.current(ids);
    };
    const enqueue = (ids: Iterable<string>, reload: boolean, session?: AbortSignal, delay = debounce) => {
      if (reload) collection = true;
      for (const changed of ids) if (!id || id === changed) pending.add(changed);
      window.clearTimeout(timer);
      if (!session || delay <= 0) flush();
      else {
        live = session;
        live.addEventListener("abort", cancel);
        timer = window.setTimeout(flush, delay);
      }
    };
    // Catch a change during the initial fetch, without replaying a cancelled subscription.
    const batch = pendingEntityChange(kind, name);
    const alreadySeen = lastChange.current?.data === initial && lastChange.current?.id === id;
    if (batch && !alreadySeen && (!id || batch.collection || batch.ids.has(id))) {
      const remaining = debounce - (Date.now() - batch.at);
      if (remaining > 0) enqueue(batch.ids, batch.collection, batch.live, remaining);
    }
    const off = observer.subscribe(({ data }) => {
      if (!data || data.seq === seen) return;
      seen = data.seq;
      if (id && data.ids && !data.ids.includes(id)) return;
      lastChange.current = { data, id };
      enqueue(data.ids ?? [], !data.ids, data.live);
    });
    return () => {
      off();
      cancel();
    };
  }, [kind, name, id, debounce]);
}
