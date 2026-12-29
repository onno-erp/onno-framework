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
import type { FilterOptionsState } from "./list-facets";

const NO_FILTERS: ListFilterControl[] = [];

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
        const page = await api.listCatalogPage(catalog, undefined, { limit: 500 });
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

type OptionLookup = { options: FilterOption[]; state?: FilterOptionsState; onRetry: () => void };

/** Looks the typed text up in catalogs too big to list whole; the result answers per catalog. */
export function useOptionSearch(catalogs: readonly (string | undefined)[], query: string): (catalog?: string) => OptionLookup | undefined {
  const text = query.trim();
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text), 250);
    return () => window.clearTimeout(timer);
  }, [text]);
  const names = [...new Set(catalogs.filter((c): c is string => !!c))];
  const results = useQueries({
    queries: names.map((catalog) => ({
      queryKey: ["onno", catalog, "filter-options", text],
      enabled: !!text && settled === text,
      queryFn: async () => {
        const found = toOptions(await api.listCatalogWindow(catalog, new URLSearchParams({ q: text, limit: "100" })));
        // Known by the time one is picked, so its chip has a name at once.
        for (const option of found) queryClient.setQueryData(optionKey(catalog, option.value), option);
        return found;
      },
    })),
  }, queryClient);
  return (catalog) => {
    const result = catalog && text ? results[names.indexOf(catalog)] : undefined;
    if (!result) return undefined;
    return {
      options: result.data ?? [],
      state: result.data ? undefined : result.isError && !result.isFetching ? "failed" : "loading",
      onRetry: () => { void result.refetch(); },
    };
  };
}

/** The options the typed text narrows to, with what the server found besides them. */
export function matchingOptions<T extends { value: string; label: string }>(options: readonly T[], query: string, found: readonly T[] = []): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...options];
  const matches = options.filter((o) => o.label.toLowerCase().includes(q));
  return [...matches, ...found.filter((o) => !matches.some((m) => m.value === o.value))];
}
