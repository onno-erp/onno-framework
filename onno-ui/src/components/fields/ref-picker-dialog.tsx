import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Filter } from "lucide-react";
import { api } from "../../lib/api";
import { useEntityCustomizations } from "../../lib/app-config";
import { applyList } from "../../lib/entity-customizations";
import { pickerCustomizations, usePickerDescriptor, useReferencePresentation, type PickerDescriptor } from "../../lib/reference-options";
import type { EntityRecord, RefOptionDecorations, RefOptionSearch } from "../../lib/types";
import type { WhereClause } from "../../lib/measure";
import { Button } from "../ui/button";
import { DialogShell } from "../ui/dialog-shell";
import { useTouchLayout } from "../ui/facet-sheet";
import { SearchInput } from "../ui/search-input";
import { Spinner } from "../ui/spinner";
import {
  EntityListView,
  ListLoadError,
  entityRowId,
  type ListColumn,
  type ListDescriptor,
  type ListSelectMode,
  type PickRowState,
} from "../lists/entity-list";
import {
  FolderBreadcrumbs,
  FolderTree,
  isFolder,
  loadFolderPaths,
  rowLabel,
  type Crumb,
} from "../lists/folder-browser";
import { useMessages } from "../../providers/messages-provider";

export interface RefPickerDialogProps {
  open: boolean;
  onClose: () => void;
  /** The field's label, for the dialog title. */
  fieldLabel: string;
  targetKind: "catalog" | "document";
  targetName: string;
  /** Which target records the field offers: a fixed constraint the dialog never lets the user lift. */
  where?: WhereClause;
  /**
   * The field's owner and live form/row context, exactly as the dropdown sends them. With an owner,
   * each window is resolved through /api/ref-options/decorate (the field's PickerOptions).
   */
  optionContext?: Omit<RefOptionSearch, "targetKind" | "targetName" | "query" | "limit" | "where">;
  /** Ids selected in sibling rows of a uniqueWithinSection column: shown, but not selectable. */
  excludedIds?: string[];
  /** The field's current value: the dialog opens on it (in its folder) with it highlighted. */
  value?: string | null;
  /** The target field(s) that tell two records of one name apart in the footer (default: as the dropdown). */
  secondaryField?: string | string[];
  /** Text already typed in the dropdown, carried into the dialog's search. */
  initialQuery?: string;
  onPick: (id: string, row: EntityRecord) => void;
}

/** The client-computed "Location" column a search across folders adds (#411). */
const LOCATION_COLUMN = "__location";

/** Both predicates, or whichever is present. */
function andWhere(a: WhereClause | undefined, b: WhereClause | undefined): WhereClause | undefined {
  return a && b ? { and: [a, b] } : a ?? b;
}

/**
 * The "Show all…" picker (#411): the target's full list in select mode, opened from a reference
 * field's dropdown. It offers exactly what the dropdown would: the field's `where` is a fixed
 * feed constraint, the server's record scope and deletion mark apply, the field's PickerOptions hide
 * and disable rows per window, and values picked in sibling rows stay unselectable. A
 * hierarchical catalog adds a folder tree and breadcrumbs; a search looks across every folder.
 */
export function RefPickerDialog(props: RefPickerDialogProps) {
  // Mounted only while open: every opening starts on the field's own value and query.
  return props.open ? <PickerDialog {...props} /> : null;
}

function PickerDialog({
  onClose,
  fieldLabel,
  targetKind,
  targetName,
  where,
  optionContext,
  excludedIds = [],
  value,
  initialQuery = "",
  secondaryField,
  onPick,
}: RefPickerDialogProps) {
  const t = useMessages();
  const touch = useTouchLayout();
  const kind = targetKind === "document" ? "documents" : "catalogs";
  const whereKey = where ? JSON.stringify(where) : "";
  const { data: served, isError: failed, refetch } = usePickerDescriptor(kind, targetName, true);
  const customizations = useEntityCustomizations(kind, targetName);
  const target = useReferencePresentation(kind, targetName, secondaryField, true);
  // The target's own list, as the app customized it: its columns, their order, labels and formats.
  const descriptor = useMemo<PickerDescriptor | null>(
    () => (served ? { ...served, ...applyList(served, pickerCustomizations(customizations)) } : null),
    [served, customizations],
  );
  const [total, setTotal] = useState<number | null>(null);
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  // The row the user chose; until then the field's own value. It outlives a search.
  const [chosenId, setChosenId] = useState<string | null>(value ?? null);
  // The row the current search settled on: a refresh that takes it away selects no other.
  const [pin, setPin] = useState<{ query: string; id: string } | null>(null);
  // The rows loaded and the query they answer; null while the list reads them.
  const [result, setResult] = useState<{ query: string; rows: EntityRecord[] } | null>(null);
  const [path, setPath] = useState<Crumb[] | null>(null);
  const [focusId, setFocusId] = useState<string | null>(value ?? null);
  const [listKey, setListKey] = useState(0);
  const hierarchical = descriptor?.hierarchical === true && kind === "catalogs";

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedQuery(query), 250);
    return () => window.clearTimeout(id);
  }, [query]);

  // Where the dialog opens: for a folder tree, the folder holding the current value.
  const root = served ? target.title : null;
  useEffect(() => {
    if (!served || root == null) return;
    let cancelled = false;
    void (async () => {
      const top: Crumb = { id: null, label: served.title || root };
      // One request for the value's whole path.
      const paths = served.hierarchical && kind === "catalogs" && value
        ? await loadFolderPaths(targetName, [value]).catch(() => null) : null;
      if (!cancelled) setPath((prev) => prev ?? [top, ...((value && paths?.get(value)?.slice(0, -1)) || [])]);
    })();
    return () => { cancelled = true; };
  }, [served, kind, targetName]); // eslint-disable-line react-hooks/exhaustive-deps

  const folderId = path && path.length ? path[path.length - 1].id : null;
  const searching = debouncedQuery.trim() !== "";
  const searchingRef = useRef(false);
  searchingRef.current = hierarchical && searching;

  // ---- locations: a search spans every folder, so each hit shows where it lives ----
  const [locations, setLocations] = useState<Record<string, string>>({});
  const locationsRequested = useRef(new Set<string>());
  const locate = useCallback((rows: EntityRecord[]) => {
    const ids = rows.map(entityRowId).filter((id): id is string => !!id && !locationsRequested.current.has(id));
    if (!ids.length) return;
    ids.forEach((id) => locationsRequested.current.add(id));
    loadFolderPaths(targetName, ids)
      .then((paths) => setLocations((prev) => {
        const next = { ...prev };
        for (const id of ids) {
          // The folders above the record; a top-level record lives in the root.
          const crumbs = paths.get(id)?.slice(0, -1) ?? [];
          next[id] = crumbs.map((c) => c.label).join(" / ");
        }
        return next;
      }))
      .catch(() => {});
  }, [targetName]);

  // ---- decorations: which loaded rows the dropdown would offer, and how ----
  const [decorations, setDecorations] = useState<Record<string, { offered: boolean; d?: RefOptionDecorations["decorations"][string] }>>({});
  const requested = useRef(new Set<string>());
  // Rows whose PickerOptions could not be read: whether the field offers them is unknown.
  const [undecided, setUndecided] = useState<ReadonlySet<string>>(new Set());
  const contextRef = useRef(optionContext);
  contextRef.current = optionContext;
  // Only a field with an owner can have PickerOptions; without one the rows are offered as listed.
  const decorated = !!optionContext?.ownerName;
  // Trimmed, as the list sends it.
  const queryRef = useRef("");
  queryRef.current = debouncedQuery.trim();
  const decorate = useCallback((rows: EntityRecord[]) => {
    const ids = rows.map(entityRowId).filter((id): id is string => !!id && !requested.current.has(id));
    if (!ids.length) return;
    ids.forEach((id) => requested.current.add(id));
    setUndecided((prev) => (ids.some((id) => prev.has(id)) ? new Set([...prev].filter((id) => !ids.includes(id))) : prev));
    const ctx = contextRef.current;
    api.decorateRefOptions({
      targetKind, targetName, ownerKind: ctx?.ownerKind, ownerName: ctx?.ownerName, where,
      fieldPath: ctx?.fieldPath ?? "", formValues: ctx?.formValues ?? {}, section: ctx?.section,
      rowIndex: ctx?.rowIndex, rowValues: ctx?.rowValues, documentId: ctx?.documentId, ids,
    }).then((res) => {
      const offered = new Set(res.offered);
      setDecorations((prev) => {
        const next = { ...prev };
        for (const id of ids) next[id] = { offered: offered.has(id), d: res.decorations[id] };
        return next;
      });
    }).catch(() => {
      // Undecidable: not offered, since the dropdown might not, but not refused either. Ask again.
      ids.forEach((id) => requested.current.delete(id));
      setUndecided((prev) => new Set([...prev, ...ids]));
    });
  }, [whereKey, targetKind, targetName]); // eslint-disable-line react-hooks/exhaustive-deps
  const onRowsLoaded = useCallback((rows: EntityRecord[]) => {
    setResult({ query: queryRef.current, rows });
    if (searchingRef.current) locate(rows);
    if (decorated) decorate(rows);
  }, [decorated, decorate, locate]);
  // The list reads anew (another search, sort or filter): what the last answer settled on is over.
  const onRowsReset = useCallback(() => { setResult(null); setPin(null); }, []);
  const loadError = useMemo(() => {
    const unread = (result?.rows ?? []).filter((row) => undecided.has(entityRowId(row) ?? ""));
    return unread.length ? { onRetry: () => decorate(unread) } : undefined;
  }, [result, undecided, decorate]);

  const rowState = useCallback((row: EntityRecord): PickRowState | undefined => {
    const id = entityRowId(row);
    if (!id) return { disabled: true };
    const folderBadge = hierarchical && isFolder(row) ? t("ref.folder") : undefined;
    if (excludedIds.includes(id)) {
      return { disabled: true, reason: t("ref.selectedElsewhere"), badge: t("ref.alreadySelected") };
    }
    if (decorated) {
      const entry = decorations[id];
      if (!entry) return undecided.has(id) ? { hidden: true } : { disabled: true, badge: folderBadge }; // still resolving
      if (!entry.offered) return { hidden: true };
      const d = entry.d;
      if (d) return { disabled: d.disabled, reason: d.reason, badge: d.badge ?? folderBadge, tone: d.tone, color: d.color };
    }
    return folderBadge ? { badge: folderBadge } : undefined;
  }, [decorated, decorations, undecided, excludedIds, hierarchical, t]);

  // ---- navigation ----
  const openFolder = useCallback((crumbs: Crumb[]) => {
    setPath(crumbs);
    // The highlight belonged to the folder just left (or entered): nothing is selected anew.
    setChosenId(null);
    setPin(null);
    setResult(null);
    setFocusId(null);
    setQuery("");
    setDebouncedQuery("");
    setListKey((k) => k + 1);
  }, []);

  const pick = useCallback((row: EntityRecord) => {
    const id = entityRowId(row);
    if (!id) return;
    onPick(id, row);
    onClose();
  }, [onPick, onClose]);

  // What was just typed has no rows yet: those on screen answer an earlier query.
  const pending = (result?.query ?? debouncedQuery.trim()) !== query.trim();
  // The highlight always belongs to the rows on screen. A search that lost it moves it to the first
  // hit that can be picked, so typing and Enter are enough; that waits for the hits' PickerOptions.
  // Only a new search does: a row that a refresh took away leaves nothing selected, not another record.
  const highlighted = useMemo(() => {
    if (!result) return null;
    const pinned = result.query && pin?.query === result.query ? pin.id : null;
    const id = pinned ?? chosenId;
    const row = id ? result.rows.find((r) => entityRowId(r) === id) : undefined;
    if (row && !rowState(row)?.hidden) return row;
    if (!result.query || pinned) return null;
    for (const row of result.rows) {
      if (decorated && !decorations[entityRowId(row) ?? ""]) return null;
      const state = rowState(row);
      if (!state?.hidden && !state?.disabled) return row;
    }
    return null;
  }, [result, pin, chosenId, rowState, decorated, decorations]);
  const highlightedId = highlighted ? entityRowId(highlighted) : null;
  const answered = result?.query;
  // Settled only once the row's PickerOptions have answered: they may yet hide it.
  const settledId = highlightedId && (!decorated || decorations[highlightedId]) ? highlightedId : null;
  useEffect(() => {
    if (answered == null) return;
    setPin((prev) => (answered && prev?.query === answered ? prev : answered && settledId ? { query: answered, id: settledId } : null));
  }, [settledId, answered]);

  const activate = useCallback((row: EntityRecord) => {
    if (pending) return;
    if (hierarchical && isFolder(row) && path) {
      const id = entityRowId(row);
      if (!id) return;
      if (searching) {
        // A folder found by search: its own place in the tree comes from the path lookup.
        void loadFolderPaths(targetName, [id])
          .then((paths) => openFolder([path[0], ...(paths.get(id) ?? [{ id, label: rowLabel(row) }])]))
          .catch(() => openFolder([path[0], { id, label: rowLabel(row) }]));
      } else {
        openFolder([...path, { id, label: rowLabel(row) }]);
      }
      return;
    }
    pick(row);
  }, [pending, hierarchical, path, searching, targetName, openFolder, pick]);

  const selectMode: ListSelectMode = useMemo(() => ({
    highlightedId,
    onHighlight: (row) => {
      const id = entityRowId(row);
      setChosenId(id);
      setPin(id && answered ? { query: answered, id } : null);
    },
    onActivate: activate,
    rowState,
    onRowsLoaded,
    onRowsReset,
    loadError,
    onCount: setTotal,
    query: debouncedQuery,
    cellText: (row: EntityRecord, col: ListColumn) =>
      col.columnName === LOCATION_COLUMN ? locations[entityRowId(row) ?? ""] ?? "" : undefined,
  }), [highlightedId, answered, activate, rowState, onRowsLoaded, onRowsReset, loadError, debouncedQuery, locations]);

  const list = useMemo<ListDescriptor | null>(() => {
    if (!descriptor || !path) return null;
    // The field's `where` always applies; folder navigation adds the folder, a search spans all.
    const folderClause: WhereClause | undefined = hierarchical && !searching ? { parent: folderId ?? null } : undefined;
    // A search across folders adds a "Location" column (the hit's folder path), so same-named
    // records in different folders can be told apart.
    const columns = hierarchical && searching
      ? [...descriptor.columns, { columnName: LOCATION_COLUMN, label: t("ref.location"), width: "", sortable: false }]
      : descriptor.columns;
    return {
      ...descriptor,
      columns,
      embedded: true,
      fill: true,
      newUrl: null,
      canWrite: false,
      commands: [],
      baseWhere: andWhere(where, folderClause),
      defaultGroupBy: undefined,
      focus: focusId ?? undefined,
    };
  }, [descriptor, path, hierarchical, searching, folderId, whereKey, focusId, t]); // eslint-disable-line react-hooks/exhaustive-deps

  // Named only once its PickerOptions have answered: they may yet hide it.
  const named = settledId ? highlighted : null;
  const namedState = named ? rowState(named) : undefined;
  const canPick = !!named && !pending && !namedState?.disabled;

  return (
    <DialogShell
      size="xl"
      fill
      title={t("ref.pickTitle", { name: fieldLabel || target.title })}
      onOpenChange={(next) => { if (!next) onClose(); }}
      footer={
        <>
          {/* What Select will take; until something is highlighted, how many there are. */}
          <p className="mr-auto min-w-0 flex-1 truncate text-sm text-muted-foreground max-md:basis-full" data-onno-picker-status="" aria-live="polite">
            {named
              ? namedState?.disabled
                ? [rowLabel(named), namedState.reason].filter(Boolean).join(" · ")
                : [t("ref.chosen", { name: rowLabel(named) }), ...target.details(named)].join(" · ")
              : total != null ? t("list.count", { count: total }) : null}
          </p>
          <Button type="button" variant="ghost" tooltip={false} onClick={onClose}>{t("action.cancel")}</Button>
          <Button
            type="button"
            tooltip={namedState?.disabled
              ? namedState.reason || t("tooltip.ref.pickUnavailable")
              : t(canPick ? "tooltip.ref.pick" : "tooltip.ref.pickBlocked")}
            disabled={!canPick}
            onClick={() => { if (named) pick(named); }}
          >
            {t("ref.pick")}
          </Button>
        </>
      }
    >
      {/* The list reads the arrows and Enter from anywhere in here; the footer's buttons keep their own. */}
      <div data-onno-picker="" className="flex min-h-0 flex-1 flex-col">
        <SearchInput
          variant="menu"
          autoFocus
          className="px-6"
          value={query}
          onValueChange={setQuery}
          aria-label={t("list.searchLabel")}
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault();
          }}
        />
        {(hierarchical && path) || where ? (
          <div className="flex shrink-0 flex-col gap-1.5 border-b border-border px-6 py-2">
            {hierarchical && path ? (
              <FolderBreadcrumbs path={path} onOpen={openFolder} dimmed={searching} />
            ) : null}
            {where ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-onno-picker-filter="">
                <Filter className="size-3.5 shrink-0" aria-hidden="true" />
                {t("ref.pickFiltered")}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1">
          {hierarchical && path && !touch ? (
            <FolderTree
              catalog={targetName}
              root={path[0]}
              path={path}
              onOpen={openFolder}
              className="w-60 shrink-0 border-r border-border p-2 pl-4"
            />
          ) : null}
          {/* The rows run from edge to edge; each keeps the dialog's gutter inside it. */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-onno-picker-list="">
            {failed && !served ? (
              <ListLoadError onRetry={() => void refetch()} />
            ) : list ? (
              <EntityListView
                key={listKey}
                list={list}
                selectMode={selectMode}
                toolbarOptions={{ title: false, search: false, viewSwitcher: false, count: false }}
              />
            ) : (
              <div className="flex flex-1 items-center justify-center text-muted-foreground">
                <Spinner className="size-5" />
              </div>
            )}
          </div>
        </div>
      </div>
    </DialogShell>
  );
}
