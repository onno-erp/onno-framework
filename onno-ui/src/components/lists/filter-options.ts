import { useEffect, useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { IDENTITY_AVATAR_FIELDS } from "../../lib/identity-avatar";
import { queryClient } from "../../lib/query";
import { shortRecordNumber } from "../../lib/record-number";
import type { EntityRecord } from "../../lib/types";
import { useMessages } from "../../providers/messages-provider";
import type { FilterOption, ListFilterControl } from "./entity-list";
import type { FilterState } from "./list-defaults";

const NO_FILTERS: ListFilterControl[] = [];

/** The server's most for one read. */
const OPTIONS_WINDOW = 500;

const toOptions = (rows: EntityRecord[]): FilterOption[] =>
  rows.filter((r) => r.id != null && !r.deletionMark).map((r) => {
    const photo = IDENTITY_AVATAR_FIELDS.map((f) => r[f]).find((v) => typeof v === "string" && v);
    return { value: String(r.id), label: String(r.description || shortRecordNumber(r.code) || r.id), ...(photo ? { avatarUrl: String(photo) } : {}) };
  });

const optionKey = (catalog: string, id: string) => ["onno", catalog, "filter-option", id];

/**
 * The list's filters with their choices: Yes / No for a yes/no field, and for `optionsFrom` that
 * catalog's records (cached by TanStack Query, so every list filtering by it shares one read). A
 * catalog that goes on past the first window is marked `searchCatalog`: the rest is found by typing.
 */
export function useFilterOptions(filters: ListFilterControl[] | undefined): ListFilterControl[] {
  const t = useMessages();
  const sources = useMemo(
    () => [...new Set((filters ?? []).map((f) => f.optionsFrom).filter((s): s is string => !!s))],
    [filters],
  );
  const results = useQueries({
    queries: sources.map((catalog) => ({
      queryKey: ["onno", catalog, "filter-options"],
      queryFn: async () => {
        const page = await api.listCatalogPage(catalog, undefined, { limit: OPTIONS_WINDOW });
        return { options: toOptions(page.rows ?? []), more: !!page.hasMore };
      },
    })),
  }, queryClient);
  const key = results.map((r) => (r.data ? `${r.data.options.length}@${r.dataUpdatedAt}` : r.isError && !r.isFetching ? "failed" : "loading")).join(",");
  return useMemo(() => {
    if (!filters?.length) return NO_FILTERS;
    return filters.map((f) => {
      if (f.boolean) {
        const posted = f.key === "posted" || f.column === "_posted";
        return { ...f, options: [
          { value: "true", label: t(posted ? "status.posted" : "value.yes") },
          { value: "false", label: t(posted ? "status.draft" : "value.no") },
        ] };
      }
      const result = f.optionsFrom ? results[sources.indexOf(f.optionsFrom)] : undefined;
      if (!result) return f;
      if (result.data) return { ...f, options: result.data.options, searchCatalog: result.data.more ? f.optionsFrom : undefined };
      return { ...f, optionsState: result.isError && !result.isFetching ? "failed" as const : "loading" as const, retryOptions: () => { void result.refetch(); } };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the results
  }, [filters, sources, key, t]);
}

/** Adds the picked records that are not in the first window, so a chip names them and they can be unticked. */
export function useSelectedOptions(filters: ListFilterControl[], state: FilterState): ListFilterControl[] {
  const missing = filters.flatMap((f) => {
    const picked = state[f.key];
    const catalog = f.searchCatalog;
    if (!catalog || !picked) return [];
    return (f.type === "multiOptions" ? picked.in ?? [] : picked.eq ? [picked.eq] : [])
      .filter((id) => !f.options.some((o) => o.value === id)).map((id) => ({ filter: f.key, catalog, id }));
  });
  const results = useQueries({
    queries: missing.map(({ catalog, id }) => ({
      queryKey: optionKey(catalog, id),
      queryFn: async () => toOptions(await api.listCatalogWindow(catalog, new URLSearchParams({ ids: id })))[0] ?? null,
    })),
  }, queryClient);
  const key = missing.map(({ filter, id }, i) => `${filter}/${id}/${results[i].data?.label ?? ""}`).join("\n");
  return useMemo(() => {
    if (!missing.length) return filters;
    return filters.map((f) => {
      const extra = missing.flatMap((m, i) => (m.filter === f.key && results[i].data ? [results[i].data] : []));
      return extra.length ? { ...f, options: [...extra, ...f.options] } : f;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the missing records and their answers
  }, [filters, key]);
}

export type OptionLookup = {
  options: FilterOption[];
  /** The window asked for last is on its way, or did not come. */
  state?: "loading" | "failed";
  /** There are more matches than the windows read so far. */
  hasMore: boolean;
  onMore: () => void;
  /** Absent when there is no way to ask again. */
  onRetry?: () => void;
};

// As many as the options hold already: a shorter window would only repeat them, and "Show more" with it.
const SEARCH_WINDOW = OPTIONS_WINDOW;

/**
 * Looks the typed text up in catalogs too big to list whole; the result answers per catalog, a window
 * at a time.
 */
export function useOptionSearch(catalogs: readonly (string | undefined)[], query: string): (catalog?: string) => OptionLookup | undefined {
  const text = query.trim();
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text), 250);
    return () => window.clearTimeout(timer);
  }, [text]);
  // Where the further windows start, per catalog; they belong to one text.
  const [asked, setAsked] = useState<{ text: string; cursors: Record<string, string[]> }>({ text: "", cursors: {} });
  const names = [...new Set(catalogs.filter((c): c is string => !!c))];
  const windows = names.flatMap((catalog) =>
    [null, ...(asked.text === text ? asked.cursors[catalog] ?? [] : [])].map((cursor) => ({ catalog, cursor })));
  const results = useQueries({
    queries: windows.map(({ catalog, cursor }) => ({
      queryKey: ["onno", catalog, "filter-options", text, cursor],
      enabled: !!text && settled === text,
      queryFn: async () => {
        const params = new URLSearchParams({ q: text, limit: String(SEARCH_WINDOW) });
        if (cursor) params.set("cursor", cursor);
        const page = await api.listCatalogWindowPage(catalog, params);
        const options = toOptions(page.rows ?? []);
        // Known by the time one is picked, so its chip has a name at once.
        for (const option of options) queryClient.setQueryData(optionKey(catalog, option.value), option);
        return { options, next: page.hasMore ? page.nextCursor ?? null : null };
      },
    })),
  }, queryClient);
  return (catalog) => {
    const pages = catalog && text ? results.filter((_, i) => windows[i].catalog === catalog) : [];
    if (!catalog || !pages.length) return undefined;
    const missing = pages.find((page) => !page.data);
    const next = missing ? null : pages[pages.length - 1].data?.next ?? null;
    return {
      options: pages.flatMap((page) => page.data?.options ?? []),
      state: !missing ? undefined : missing.isError && !missing.isFetching ? "failed" : "loading",
      hasMore: !!next,
      onMore: () => {
        if (!next) return;
        setAsked((prev) => {
          const cursors = prev.text === text ? prev.cursors : {};
          const known = cursors[catalog] ?? [];
          return known.includes(next) ? prev : { text, cursors: { ...cursors, [catalog]: [...known, next] } };
        });
      },
      onRetry: () => { void missing?.refetch(); },
    };
  };
}

/** The options the typed text narrows to, with what the server found besides them. */
export function matchingOptions<T extends { value: string; label: string }>(options: readonly T[], query: string, found: readonly T[] = []): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...options];
  const matches = options.filter((o) => o.label.toLowerCase().includes(q));
  const listed = new Set(matches.map((o) => o.value));
  return [...matches, ...found.filter((o) => !listed.has(o.value))];
}
