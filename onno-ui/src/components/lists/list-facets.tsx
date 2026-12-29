import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeftRight, ListFilter, Rows3, Search } from "lucide-react";
import { initials } from "../../lib/initials";
import { cn } from "../../lib/utils";
import type { Translate } from "../../lib/messages";
import { useMessages } from "../../providers/messages-provider";
import { Avatar, AvatarFallback, AvatarImage } from "../ui/avatar";
import { Button } from "../ui/button";
import { CheckMark } from "../ui/checkbox";
import { useTouchLayout } from "../ui/facet-sheet";
import { ClearButton } from "../ui/field-button";
import { Input } from "../ui/input";
import { OptionListMessage, optionRowClass } from "../ui/option";
import { SearchInput } from "../ui/search-input";
import { Segmented } from "../ui/segmented";
import { Spinner } from "../ui/spinner";
import type { FilterOption, GroupableColumn } from "./entity-list";
import { FacetDivider, FacetShell, FacetTip, FacetValueBadge } from "./facet-shell";
import { matchingOptions, useOptionSearch, type OptionLookup } from "./filter-options";
import { normalizeNumberBound, numberRangeLabel } from "./list-defaults";

export { DateRangeFacet } from "./date-range-facet";
export { facetTriggerCls } from "./facet-shell";

// Option lists longer than this get a search row; shorter ones stay a plain scan.
const FACET_SEARCH_THRESHOLD = 8;

/**
 * The keys of a list of choices: the arrows, Home and End move over the rows, from the search field
 * too, and Enter in that field takes the first row.
 */
function onChoiceKeyDown(event: KeyboardEvent<HTMLElement>) {
  if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
  // "Show more" is on the arrows' way, but Enter in the field only takes a choice.
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-choice], [data-more]")];
  const search = event.currentTarget.querySelector("input");
  const at = rows.indexOf(event.target as HTMLElement);
  if (event.target === search) {
    if (event.key === "Enter" && search.value.trim()) rows.find((row) => row.hasAttribute("data-choice"))?.click();
    else if (event.key === "ArrowDown") rows[0]?.focus();
    else return;
  } else if (at < 0) return;
  else if (event.key === "ArrowUp" && at === 0) search?.focus();
  else {
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
    if (to === undefined) return;
    rows[Math.min(rows.length - 1, to)]?.focus();
  }
  event.preventDefault();
  event.stopPropagation();
}

/** One choice of a facet: its tick (round where only one can be picked), then what it is. */
function ChoiceRow({ selected, multi = false, next, onSelect, children }: {
  selected: boolean; multi?: boolean; onSelect: () => void; children: ReactNode;
  /** The row Enter takes from the search field. */
  next?: boolean;
}) {
  const touch = useTouchLayout();
  return (
    <button type="button" data-choice="" data-active={next} aria-pressed={selected} onClick={onSelect} className={cn(optionRowClass, touch && "min-h-11 gap-3 px-3 text-[15px]")}>
      <span className={cn("flex shrink-0 items-center justify-center border transition-colors", touch ? "size-5" : "size-4",
        multi ? (touch ? "rounded-[5px]" : "rounded-[4px]") : "rounded-full",
        selected ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
        <CheckMark checked={selected} className={touch ? "size-3.5" : "size-3"} />
      </span>
      {children}
    </button>
  );
}

function OptionLabel({ option }: { option: FilterOption }) {
  const touch = useTouchLayout();
  return <>
    {option.avatarUrl ? (
      <Avatar className={cn("shrink-0", touch ? "size-7" : "size-6")}>
        <AvatarImage src={option.avatarUrl} alt="" />
        <AvatarFallback className={touch ? "text-[11px]" : "text-[10px]"}>{initials(option.label)}</AvatarFallback>
      </Avatar>
    ) : option.color ? (
      <span aria-hidden="true" className={cn("shrink-0 rounded-full", touch ? "size-2.5" : "size-2")} style={{ backgroundColor: option.color }} />
    ) : null}
    <span className="min-w-0 truncate">{option.label}</span>
  </>;
}

/** Why a filter shows no choices: they are on their way, did not come, or there are none. */
export type FilterOptionsState = "loading" | "failed" | "empty";

/** What an options filter says when it has no rows to show. */
export function FilterOptionsMessage({ state, onRetry, searching, className }: {
  state?: FilterOptionsState; onRetry?: () => void; searching?: boolean; className?: string;
}) {
  const t = useMessages();
  if (state === "loading") return <OptionListMessage className={className}><Spinner />{t("loading.generic")}</OptionListMessage>;
  if (state === "failed") {
    return (
      <OptionListMessage className={cn("flex-col", className)}>
        {t("list.optionsFailed")}
        {onRetry ? <Button variant="outline" size="toolbar" tooltip={false} onClick={onRetry}>{t("error.retry")}</Button> : null}
      </OptionListMessage>
    );
  }
  return <OptionListMessage className={className}>{t(searching ? "empty.noMatches" : "list.noOptions")}</OptionListMessage>;
}

/** What the row under a search's matches says and does: read on, wait, or try again. Absent when all matches are there. */
export function moreMatches(lookup: OptionLookup | undefined, t: Translate): { label: ReactNode; busy: boolean; run: () => void } | null {
  if (lookup?.state === "loading") return { label: <><Spinner />{t("list.loadingMore")}</>, busy: true, run: () => {} };
  if (lookup?.state === "failed") {
    const retry = lookup.onRetry;
    return { label: retry ? `${t("list.optionsFailed")} ${t("error.retry")}` : t("list.optionsFailed"), busy: false, run: () => retry?.() };
  }
  return lookup?.hasMore ? { label: t("list.showMore"), busy: false, run: lookup.onMore } : null;
}

/** Hands the focus to the row above when the "Show more" row leaves with it, so the arrows go on from there. */
export function useMoreRowFocus() {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const row = ref.current;
    return () => {
      if (row && document.activeElement === row) (row.previousElementSibling as HTMLElement | null)?.focus({ preventScroll: true });
    };
  }, []);
  return ref;
}

function MoreRow({ label, busy, run }: NonNullable<ReturnType<typeof moreMatches>>) {
  const ref = useMoreRowFocus();
  return (
    <button ref={ref} type="button" data-more="" aria-busy={busy || undefined} onClick={run}
      className={cn(optionRowClass, "justify-center text-muted-foreground")}>
      {label}
    </button>
  );
}

/**
 * A single- or multi-select facet. The trigger shows the picked labels (up to two, then a count).
 * Single-select replaces the prior value and closes; multi-select toggles and stays open. Values are
 * what the query binds; labels are what the person reads. Empty → no constraint.
 */
export function OptionsFacet({ inline = false, label, options, multi, selected, onChange, state, onRetry, searchCatalog }: {
  inline?: boolean;
  label: string;
  options: FilterOption[];
  multi: boolean;
  selected: string[];
  onChange: (next: string[]) => void;
  state?: FilterOptionsState;
  onRetry?: () => void;
  /** The catalog `options` are only the first records of: what is typed is looked up there too. */
  searchCatalog?: string;
}) {
  const t = useMessages();
  const [open, setOpen] = useState(false);
  const touch = useTouchLayout();
  const optionOf = (value: string) => options.find((o) => o.value === value);
  const active = selected.length > 0;
  // The query resets on close, so reopening shows every choice.
  const [query, setQuery] = useState("");
  const searchable = options.length > FACET_SEARCH_THRESHOLD || !!searchCatalog;
  const remote = useOptionSearch([searchCatalog], query)(searchCatalog);
  const visible = searchable ? matchingOptions(options, query, remote?.options) : options;
  const close = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };
  const toggle = (value: string) => {
    if (multi) {
      onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
    } else {
      onChange(selected.includes(value) ? [] : [value]);
      close(false);
    }
  };
  const search = searchable ? (
    <SearchInput variant={inline ? "field" : "menu"} autoFocus={!inline && !touch} value={query} onValueChange={setQuery}
      aria-label={`${t("list.searchLabel")} ${label}`}
      className={inline ? undefined : touch ? "mx-2" : "-mx-1 -mt-1 mb-1"} />
  ) : null;
  const more = moreMatches(remote, t);
  const rows = <>
    {visible.length || remote?.hasMore ? null
      : <FilterOptionsMessage state={state ?? remote?.state} onRetry={state ? onRetry : remote?.onRetry} searching={searchable} className={inline ? "py-3" : undefined} />}
    {visible.map((o, i) => (
      <ChoiceRow key={o.value} selected={selected.includes(o.value)} multi={multi} next={i === 0 && !!query.trim()} onSelect={() => toggle(o.value)}><OptionLabel option={o} /></ChoiceRow>
    ))}
    {more && (visible.length || remote?.hasMore) ? <MoreRow {...more} /> : null}
  </>;

  if (inline) return (
    <fieldset className="w-full min-w-0 space-y-2" onKeyDown={onChoiceKeyDown}>
      <legend className="text-xs font-medium text-muted-foreground">{label}</legend>
      {search}
      <div className="max-h-64 overflow-y-auto">
        {options.length && !query.trim() ? <ChoiceRow selected={!active} onSelect={() => onChange([])}>{t("list.all")}</ChoiceRow> : null}
        {rows}
      </div>
    </fieldset>
  );

  return (
    <FacetShell icon={ListFilter} label={label} hint={t("list.filterHint", { label })} open={open} onOpenChange={close} className="w-64 p-1"
      onClear={() => onChange([])}
      values={!active ? null : selected.length <= 2
        ? selected.map((v) => <FacetValueBadge key={v} color={optionOf(v)?.color}>{optionOf(v)?.label ?? v}</FacetValueBadge>)
        : <FacetValueBadge>{t("list.selected", { count: selected.length })}</FacetValueBadge>}>
      <div onKeyDown={onChoiceKeyDown}>
        {search}
        <div className={touch ? "p-2" : "max-h-72 overflow-y-auto"}>{rows}</div>
      </div>
    </FacetShell>
  );
}

/**
 * A field's text filter. On desktop the chip itself opens out into the input, like the list-wide search;
 * on touch layouts it opens a sheet. Typing commits after a pause, Enter at once.
 */
export function TextFacet({ label, value, onCommit }: { label: string; value: string; onCommit: (next: string) => void }) {
  const t = useMessages();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value);
  // Keep the input in sync if the committed value is reset externally (e.g. a clear-all).
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (text !== value) onCommit(text);
    }, 300);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  const touch = useTouchLayout();
  if (!touch) return <SearchChip label={label} value={value} onCommit={onCommit} openWidth={208} debounceMs={300} />;
  return (
    <FacetShell icon={Search} label={label} hint={t("list.filterHint", { label })} open={open} onOpenChange={setOpen}
      onClear={() => { setText(""); onCommit(""); }} onDone={() => onCommit(text)}
      values={value ? <FacetValueBadge><span className="max-w-28 truncate">{value}</span></FacetValueBadge> : null}>
      <div className="px-4 py-3">
        <SearchInput autoFocus value={text} placeholder={label} onValueChange={setText} className="h-11 text-[15px]"
          onKeyDown={(e) => { if (e.key === "Enter") { onCommit(text); setOpen(false); } }} />
      </div>
    </FacetShell>
  );
}

/**
 * The list-wide search dressed as a facet chip — the exact TextFacet grammar (icon + label, the
 * committed query as a value badge), except clicking doesn't open a
 * popover: the chip itself animates out into an inline input, with the icon staying put as the
 * input's leading glyph. It collapses back on blur/Esc — the committed query then reads as a badge
 * in the collapsed chip, like any other applied facet. Width tweens between measured pixel values,
 * so the label-sized chip and the fixed-width input morph smoothly in both directions.
 */
export function SearchChip({
  label,
  value,
  onCommit,
  openWidth,
  debounceMs = 0,
  iconOnly = false,
}: {
  /** Collapsed-chip label, no ellipsis — the input's placeholder appends one on open. */
  label: string;
  value: string;
  onCommit: (next: string) => void;
  openWidth: number;
  /** >0: keystrokes commit after this pause (TextFacet semantics); 0: every keystroke commits. */
  debounceMs?: number;
  /** Collapse to the icon alone (a committed query still shows its badge). */
  iconOnly?: boolean;
}) {
  const t = useMessages();
  // Starts open when a query was restored (e.g. from the URL)… and immediately blurs closed into
  // the badge form, which is fine — the query stays visible either way.
  const [open, setOpen] = useState(() => !!value);
  // The draft text; equal to `value` unless a debounced commit is pending.
  const [text, setText] = useState(value);
  // Keep the draft in sync if the committed value is reset externally (e.g. a clear-all).
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (debounceMs <= 0) return;
    const id = window.setTimeout(() => {
      if (text !== value) onCommit(text);
    }, debounceMs);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const chipRef = useRef<HTMLButtonElement | null>(null);
  // The collapsed chip's natural width — the tween needs numbers on both ends (auto doesn't
  // animate). Re-measured whenever the collapsed content changes (the value badge grows it);
  // null until the first measure, which renders width:auto with no tween (first paint only).
  // +2 covers the container's own left+right border, which the border-box width must include —
  // without it the button's right padding is clipped by exactly the border width.
  const [chipW, setChipW] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!open && chipRef.current) setChipW(chipRef.current.offsetWidth + 2);
  }, [open, value, iconOnly]);
  const active = !!value;
  return (
    <div
      ref={wrapRef}
      className={cn(
        "relative h-8 shrink-0 overflow-hidden rounded-control border transition-[width,border-color,background-color] duration-300 ease-out focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1 focus-within:ring-offset-background",
        open
          ? "border-solid border-input bg-transparent"
          : active
            ? "border-solid border-input bg-accent text-foreground"
            : "border-solid border-input bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
      )}
      style={{ width: open ? openWidth : chipW ?? undefined }}
      onBlur={(e) => {
        // The clear button is part of the open field.
        if (e.currentTarget.contains(e.relatedTarget)) return;
        if (text !== value) onCommit(text); // flush a pending debounced commit
        setOpen(false);
      }}
    >
      <FacetTip hint={iconOnly && !open ? label : undefined}><button
        ref={chipRef}
        type="button"
        onClick={() => {
          setOpen(true);
          // preventScroll: the browser would otherwise instantly yank the still-narrow chip into
          // view mid-tween; the smooth scroll below reveals the full-width input instead, once
          // the width transition has finished (300ms) — matters inside the scrolling facet rail.
          requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
          window.setTimeout(() => {
            wrapRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
          }, 320);
        }}
        tabIndex={open ? -1 : 0}
        aria-expanded={open}
        aria-label={label}
        className={cn(
          // A touch more right padding than the px-3 facet chips: the leading icon shifts the
          // label right, so a symmetric inset reads tighter on the trailing side.
          "inline-flex h-full items-center gap-1.5 whitespace-nowrap text-xs font-medium outline-none",
          iconOnly ? "px-3" : "pl-3 pr-4",
          open && "pointer-events-none"
        )}
      >
        <Search className="size-3.5 shrink-0 opacity-60" />
        {iconOnly ? null : <span className={cn("transition-opacity duration-200", open && "opacity-0")}>{label}</span>}
        {active ? (
          <span className={cn("inline-flex items-center gap-1.5 transition-opacity duration-200", open && "opacity-0")}>
            <FacetDivider />
            <FacetValueBadge>
              <span className="max-w-28 truncate">{value}</span>
            </FacetValueBadge>
          </span>
        ) : null}
      </button></FacetTip>
      <Input
        ref={inputRef}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (debounceMs <= 0) onCommit(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setText("");
            onCommit("");
            e.currentTarget.blur();
          } else if (e.key === "Enter") {
            e.currentTarget.blur();
          }
        }}
        placeholder={`${label}…`}
        tabIndex={open ? 0 : -1}
        className={cn(
          "absolute inset-0 h-full w-full rounded-none border-0 bg-transparent pl-8 pr-8 text-xs transition-opacity duration-200 focus-visible:ring-0 focus-visible:ring-offset-0",
          open ? "opacity-100" : "pointer-events-none opacity-0"
        )}
      />
      {open && text ? (
        <ClearButton
          label={t("list.clear")}
          className="absolute right-1 top-1/2 -translate-y-1/2"
          // The focus stays in the field, which would close as it left.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            inputRef.current?.focus();
            setText("");
            onCommit("");
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * A number-range facet: two inputs (from / to), either of which may stay empty; both bounds are
 * inclusive. Text is normalized (decimal comma → dot, spaces dropped) before it is committed, after a
 * short pause so the list doesn't refetch per keystroke; Enter commits at once and closes.
 */
export function NumberRangeFacet({ label, from, to, onChange }: {
  label: string; from: string; to: string; onChange: (next: { from: string; to: string }) => void;
}) {
  const t = useMessages();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ from, to });
  // Keep the inputs in sync if the committed value is reset externally (e.g. a clear-all) — but
  // leave text that already means the committed value alone, so a half-typed "12," isn't rewritten.
  useEffect(
    () => setDraft((d) => (normalizeNumberBound(d.from) === from && normalizeNumberBound(d.to) === to ? d : { from, to })),
    [from, to]
  );
  const commit = (next: { from: string; to: string }) => {
    const clean = { from: normalizeNumberBound(next.from), to: normalizeNumberBound(next.to) };
    if (clean.from !== from || clean.to !== to) onChange(clean);
  };
  useEffect(() => {
    const id = window.setTimeout(() => commit(draft), 400);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.from, draft.to]);
  const touch = useTouchLayout();
  const input = (bound: "from" | "to") => {
    const name = t(bound === "from" ? "list.rangeFrom" : "list.rangeTo");
    return (
      <Input autoFocus={bound === "from"} inputMode="decimal" aria-label={`${label}: ${name}`} placeholder={name} value={draft[bound]}
        className={touch ? "h-11 rounded-field text-[15px]" : "h-8 w-28 text-xs"}
        onChange={(e) => setDraft((d) => ({ ...d, [bound]: e.target.value }))}
        onKeyDown={(e) => { if (e.key === "Enter") { commit(draft); setOpen(false); } }} />
    );
  };
  return (
    <FacetShell icon={ArrowLeftRight} label={label} hint={t("list.filterHint", { label })} open={open} onOpenChange={setOpen} className="w-auto p-1"
      onDone={() => commit(draft)}
      onClear={() => { setDraft({ from: "", to: "" }); onChange({ from: "", to: "" }); setOpen(false); }}
      values={from || to ? <FacetValueBadge>{numberRangeLabel(from, to)}</FacetValueBadge> : null}>
      <div className={cn("flex items-center gap-2", touch ? "px-4 py-3" : "p-1")}>
        {input("from")}
        <span aria-hidden="true" className="text-muted-foreground">–</span>
        {input("to")}
      </div>
    </FacetShell>
  );
}

type Granularity = "day" | "month" | "year";

/** The group-by control as a facet; a date column keeps it open and adds a Day/Month/Year switch. */
export function GroupByFacet({ groupable, groupBy, onGroupBy, granularity, onGranularity }: {
  groupable: GroupableColumn[];
  groupBy: string;
  onGroupBy: (v: string) => void;
  granularity: Granularity;
  onGranularity: (v: Granularity) => void;
}) {
  const t = useMessages();
  const touch = useTouchLayout();
  const [open, setOpen] = useState(false);
  const col = groupable.find((g) => g.columnName === groupBy);
  const granularities: { value: Granularity; label: string }[] = [
    { value: "day", label: t("list.granDay") },
    { value: "month", label: t("list.granMonth") },
    { value: "year", label: t("list.granYear") },
  ];
  const choose = (g: GroupableColumn) => {
    onGroupBy(g.columnName);
    if (!g.date) setOpen(false);
  };
  return (
    <FacetShell icon={Rows3} label={t("list.groupBy")} hint={t("list.groupByHint")} open={open} onOpenChange={setOpen} className="w-64 p-1"
      values={col ? <>
        <FacetValueBadge>{col.label}</FacetValueBadge>
        {col.date ? <FacetValueBadge>{granularities.find((g) => g.value === granularity)?.label}</FacetValueBadge> : null}
      </> : null}>
      <div onKeyDown={onChoiceKeyDown} className={touch ? "p-2" : "max-h-72 overflow-y-auto"}>
        {[{ columnName: "", label: t("list.groupNone"), date: false }, ...groupable].map((g) => (
          <ChoiceRow key={g.columnName || "__none"} selected={(groupBy || "") === g.columnName} onSelect={() => choose(g)}>
            <span className="min-w-0 truncate">{g.label}</span>
          </ChoiceRow>
        ))}
      </div>
      {col?.date ? (
        <div className={cn("border-t border-border", touch ? "px-4 py-3" : "-mx-1 mt-1 px-2 pb-1 pt-2")}>
          <Segmented value={granularity} onChange={onGranularity} options={granularities} className={cn("w-full [&_button]:flex-1 [&_button]:justify-center", touch && "h-11 [&_button]:h-10 [&_button]:text-sm")} />
        </div>
      ) : null}
    </FacetShell>
  );
}
