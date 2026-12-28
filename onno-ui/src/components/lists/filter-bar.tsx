import { useEffect, useRef, useState, type ReactNode } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { useMessages } from "../../providers/messages-provider";
import { useTouchLayout, FacetSheet, SheetDoneButton } from "../ui/facet-sheet";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { DateRangeFacet } from "./date-range-facet";
import { OptionsFacet } from "./entity-list";

export type FilterOption = { value: string; label: string; color?: string };

/** One filter; `key` names its value in the bar's `value`. A `dates` filter's value is `from..to`. */
export type FilterSpec<K extends string = string> =
  | { key: K; label: string; type?: "options"; options: readonly FilterOption[]; multi?: boolean }
  | { key: K; label: string; type: "dates" };

/** Filter values by key: option values (comma-separated when `multi`) or `yyyy-MM-dd..yyyy-MM-dd`. */
export type FilterValues<K extends string = string> = Partial<Record<K | "search", string>>;

/** The two ends of a `dates` filter value. */
export function filterDates(value: string | undefined): { from: string; to: string } {
  const [from = "", to = ""] = (value ?? "").split("..");
  return { from, to };
}

/** The chosen values of an options filter. */
export function filterList(value: string | undefined): string[] {
  return value ? value.split(",") : [];
}

export interface FilterBarProps<K extends string = string> {
  filters: readonly FilterSpec<K>[];
  value: FilterValues<K>;
  onChange: (value: FilterValues<K>) => void;
  /** Search placeholder; `false` for no search. The text arrives in `value.search`, debounced. */
  search?: string | false;
  /** Right edge: a `Segmented` view switch, an export button. */
  actions?: ReactNode;
  className?: string;
}

/**
 * Search and filters over a page's own data, drawn with the entity list's facets: chips on desktop,
 * one search row with a Filters sheet on phones. `EntityList` has all this built in.
 */
export function FilterBar<K extends string = string>({ filters, value, onChange, search, actions, className }: FilterBarProps<K>) {
  const t = useMessages();
  const touch = useTouchLayout();
  const [sheetOpen, setSheetOpen] = useState(false);
  const values = value as Record<string, string | undefined>;
  const set = (key: string, next: string) => {
    const copy: Record<string, string | undefined> = { ...values, [key]: next };
    if (!next) delete copy[key];
    onChange(copy as FilterValues<K>);
  };
  const activeCount = filters.filter((f) => values[f.key]).length;
  const facets = (inline: boolean) => filters.map((filter) => {
    if (filter.type === "dates") {
      const { from, to } = filterDates(values[filter.key]);
      return <DateRangeFacet key={filter.key} label={filter.label} from={from} to={to}
        onChange={(next) => set(filter.key, next.from && next.to ? `${next.from}..${next.to}` : "")} />;
    }
    return <OptionsFacet key={filter.key} inline={inline} label={filter.label} multi={!!filter.multi}
      options={[...filter.options]} selected={filterList(values[filter.key])} onChange={(next) => set(filter.key, next.join(","))} />;
  });
  const clear = activeCount > 0 ? (
    <Button variant="ghost" size="toolbar" tooltip={false} className="text-muted-foreground"
      onClick={() => onChange((values.search ? { search: values.search } : {}) as FilterValues<K>)}>
      <X />{t("list.clearAll")}
    </Button>
  ) : null;
  const searchBox = search === false ? null
    : <SearchBox value={values.search ?? ""} placeholder={search ?? t("list.search")} onCommit={(next) => set("search", next)} className={touch ? "flex-1" : "w-64"} />;

  if (touch) {
    return (
      <div role="search" className={cn("flex w-full min-w-0 flex-col gap-2", className)}>
        <div className="flex w-full items-center gap-2">
          {searchBox ?? <span className="flex-1" />}
          {filters.length ? (
            <Button variant="outline" size="icon" className="relative size-9 shrink-0 rounded-field" tooltip={t("list.filters")} aria-expanded={sheetOpen} onClick={() => setSheetOpen(true)}>
              <SlidersHorizontal />
              {activeCount ? <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-pill bg-primary px-1 text-[10px] text-primary-foreground">{activeCount}</span> : null}
            </Button>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        <FacetSheet label={t("list.filters")} open={sheetOpen} onClose={() => setSheetOpen(false)}
          footer={<SheetDoneButton onClick={() => setSheetOpen(false)}>{t("list.done")}</SheetDoneButton>}>
          <div className="flex flex-col items-start gap-4 p-4">{facets(true)}{clear}</div>
        </FacetSheet>
      </div>
    );
  }
  return (
    <div role="search" className={cn("flex w-full min-w-0 flex-wrap items-center gap-2", className)}>
      {searchBox}
      {facets(false)}
      {clear}
      {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** Commits 250ms after the last keystroke, on Enter at once; an outside change replaces the text. */
function SearchBox({ value, placeholder, onCommit, className }: {
  value: string; placeholder: string; onCommit: (value: string) => void; className?: string;
}) {
  const t = useMessages();
  const [text, setText] = useState(value);
  const committed = useRef(value);
  const commit = useRef(onCommit);
  useEffect(() => { commit.current = onCommit; });
  useEffect(() => {
    if (value !== committed.current) { committed.current = value; setText(value); }
  }, [value]);
  useEffect(() => {
    if (text === committed.current) return;
    const timer = window.setTimeout(() => { committed.current = text; commit.current(text); }, 250);
    return () => window.clearTimeout(timer);
  }, [text]);
  return (
    <div className={cn("relative min-w-0", className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input type="search" aria-label={t("list.searchLabel")} placeholder={placeholder} value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && text !== committed.current) { committed.current = text; onCommit(text); } }}
        className="h-9 pl-9 max-md:text-base" />
    </div>
  );
}
