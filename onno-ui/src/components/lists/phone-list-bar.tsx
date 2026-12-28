import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Ellipsis, Loader2, Plus, Search, X } from "lucide-react";
import { useMessages } from "../../providers/messages-provider";
import type { IconSource } from "../../lib/icons";
import { Icon } from "../../lib/icons";
import { sortColumns, type ListSort } from "../../lib/list-sort";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { FacetSheet } from "../ui/facet-sheet";
import { Input } from "../ui/input";
import type { ListColumn } from "./entity-list";

/** One entry of the phone list's ⋯ sheet. */
export type PhoneListAction = { key: string; label: string; description?: string; icon: IconSource; busy?: boolean; run: () => void };

const iconButton = "size-10 shrink-0 text-muted-foreground [&_svg]:size-5";

/**
 * The head of a list on a phone, one row: the title and count, search, everything else under ⋯, and New.
 * Search takes the whole row while it is open or holds a query; choosing rows replaces it with the selection.
 */
export function PhoneListBar({ title, count, search, filter, actions, onNew, selection, gutter, embedded }: {
  title?: string;
  count?: string;
  search?: { value: string; onChange: (value: string) => void };
  /** The filter menu's button, where the app keeps its filters in one menu. */
  filter?: ReactNode;
  actions: PhoneListAction[];
  onNew?: () => void;
  selection?: { count: number; busy: boolean; all: boolean; selectAll: () => void; clear: () => void };
  /** Horizontal padding: the page's gutter, or the card's. */
  gutter: string;
  /** The list is one block of a page that has a title of its own. */
  embedded?: boolean;
}) {
  const t = useMessages();
  const [searching, setSearching] = useState(false);
  const [menu, setMenu] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const clearButton = useRef<HTMLButtonElement>(null);
  const Title = embedded ? "h2" : "h1";
  const searchOpen = !!search && (searching || !!search.value);
  useEffect(() => { if (searching) input.current?.focus(); }, [searching]);
  // The bar's contents replace each other; the focus moves to what stands where its control was.
  const mode = selection ? "selection" : searchOpen ? "search" : "title";
  const shown = useRef(mode);
  useEffect(() => {
    const before = shown.current;
    shown.current = mode;
    // An opening search field takes the focus itself; "Select all" goes away once everything is selected.
    if ((before === mode && mode !== "selection") || (before === "title" && mode === "search")
      || (document.activeElement && document.activeElement !== document.body)) return;
    (mode === "selection" ? clearButton : before === "search" ? searchButton : moreButton).current?.focus({ preventScroll: true });
  }, [mode, selection?.all]);
  const row = cn("flex min-h-14 items-center gap-1", gutter);

  if (selection) return (
    <div className={row}>
      <Button ref={clearButton} variant="ghost" size="icon" className={cn(iconButton, "-ml-2.5")} tooltip={false} aria-label={t("list.clearSelection")} onClick={selection.clear}><X /></Button>
      <span role="status" className="min-w-0 flex-1 truncate text-base font-medium tabular-nums">
        {selection.busy ? t("list.selectingAll") : t("list.selected", { count: selection.count })}
      </span>
      {!selection.all ? <Button variant="ghost" className="-mr-2 h-10 px-3" tooltip={t("list.selectAll")} disabled={selection.busy} onClick={selection.selectAll}>
        {t("list.selectAllShort")}
      </Button> : null}
    </div>
  );

  const more = actions.length ? <>
    <Button ref={moreButton} variant="ghost" size="icon" className={iconButton} tooltip={false} aria-label={t("action.moreActions")} aria-haspopup="menu" onClick={() => setMenu(true)}><Ellipsis /></Button>
    <FacetSheet label={title || t("action.moreActions")} open={menu} onClose={() => setMenu(false)}>
      <div role="menu" className="p-2">
        {actions.map((action) => (
          <button key={action.key} type="button" role="menuitem" disabled={action.busy}
            onClick={() => { setMenu(false); action.run(); }}
            className="flex min-h-12 w-full items-center gap-3 rounded-field px-3 py-2 text-left active:bg-accent disabled:opacity-60">
            <span className="text-muted-foreground">{action.busy ? <Loader2 className="size-5 animate-spin" /> : <Icon name={action.icon} size={20} />}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base">{action.label}</span>
              {action.description ? <span className="block truncate text-sm text-muted-foreground">{action.description}</span> : null}
            </span>
          </button>
        ))}
      </div>
    </FacetSheet>
  </> : null;

  // ⋯ stays while searching: an export or a selection of what was found starts here.
  if (searchOpen) return (
    <div className={row}>
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input ref={input} type="search" enterKeyHint="search" value={search.value} onChange={(event) => search.onChange(event.target.value)}
          aria-label={t("list.searchLabel")} placeholder={`${t("list.searchLabel")}…`}
          onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
          className="h-10 w-full bg-muted pl-9 [&::-webkit-search-cancel-button]:hidden" />
      </div>
      {filter}
      {more}
      <Button variant="ghost" className="-mr-2 h-10 px-2" tooltip={false} onClick={() => { search.onChange(""); setSearching(false); }}>{t("action.cancel")}</Button>
    </div>
  );

  return (
    <div className={row}>
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        {title ? <Title className={cn("truncate font-medium", embedded ? "text-lg" : "text-2xl")} title={title}>{title}</Title> : null}
        {count ? <span className={cn("shrink-0 text-sm tabular-nums text-muted-foreground", filter && "max-[359px]:hidden")}>{count}</span> : null}
      </div>
      {search ? <Button ref={searchButton} variant="ghost" size="icon" className={iconButton} tooltip={false} aria-label={t("list.searchLabel")} onClick={() => setSearching(true)}><Search /></Button> : null}
      {filter}
      {more}
      {onNew ? <Button size="icon" className="ml-1 size-10 shrink-0 [&_svg]:size-5" tooltip={false} aria-label={t("action.new")} onClick={onNew}><Plus /></Button> : null}
    </div>
  );
}

/** A phone row has no column headers to tap, so the order is a chip beside the filters. */
export function PhoneSortFacet({ columns, sort, onSort, triggerClassName }: {
  columns: ListColumn[]; sort: ListSort; onSort: (sort: ListSort) => void; triggerClassName: string;
}) {
  const t = useMessages();
  const [open, setOpen] = useState(false);
  const [first] = sortColumns(sort);
  const current = columns.find((c) => c.columnName === first?.column);
  const Direction = first?.descending ? ArrowDown : ArrowUp;
  const direction = t(first?.descending ? "list.sortDescending" : "list.sortAscending");
  return (
    <>
      <button type="button" className={triggerClassName} onClick={() => setOpen(true)} aria-label={current ? `${t("list.sortBy", { column: current.label })}, ${direction}` : t("list.sort")}>
        {current ? <Direction className="size-3.5 shrink-0" /> : <ArrowUpDown className="size-3.5 shrink-0 opacity-60" />}
        <span className="whitespace-nowrap">{current?.label || t("list.sort")}</span>
      </button>
      <FacetSheet label={t("list.sort")} open={open} onClose={() => setOpen(false)}>
        <div className="p-2">
          {columns.map((c) => {
            const active = c === current;
            return (
              <button key={c.columnName} type="button" aria-pressed={active} aria-label={active ? `${c.label}, ${direction}` : undefined}
                // The active column turns around; another starts ascending, as a header click does.
                onClick={() => { onSort({ column: c.columnName, descending: active ? !first.descending : false }); if (!active) setOpen(false); }}
                className={cn("flex min-h-12 w-full items-center justify-between gap-3 rounded-field px-3 py-2 text-left text-base active:bg-accent", active && "font-medium")}>
                <span className="truncate">{c.label}</span>
                {active ? <Direction className="size-5 shrink-0" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      </FacetSheet>
    </>
  );
}
