import { Fragment, isValidElement, useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import { Calendar, ChevronRight, CircleDashed, Hash, ListFilter, Plus, Type, X } from "lucide-react";
import { Icon, type IconSource } from "../../lib/icons";
import { cn } from "../../lib/utils";
import { useMessages } from "../../providers/messages-provider";
import { Avatar, AvatarFallback, AvatarImage } from "../ui/avatar";
import { Button } from "../ui/button";
import { ExpandSurface, useLastPresent } from "../ui/expand-surface";
import {
  ContextMenuCheckboxItem, ContextMenuItem, ContextMenuSearch, ContextMenuSeparator, ContextMenuSub, DropdownMenu,
} from "../ui/context-menu";
import { useTouchLayout } from "../ui/facet-sheet";
import { Input } from "../ui/input";
import { SearchInput } from "../ui/search-input";
import { DateRangePanel, fmtDay } from "./date-range-facet";
import { matchingOptions, useOptionSearch, type OptionLookup } from "./filter-options";
import { numberRangeLabel, normalizeNumberBound } from "./list-defaults";
import { FilterOptionsMessage, moreMatches, useMoreRowFocus, type FilterOptionsState } from "./list-facets";

/** An icon by name or component, or a ready element (a brand logo). */
export type FilterMenuIcon = IconSource | ReactElement;

export interface FilterMenuOption {
  value: string;
  label: string;
  color?: string;
  avatarUrl?: string;
  icon?: FilterMenuIcon;
}

interface FilterMenuItemBase {
  key: string;
  label: string;
  icon?: FilterMenuIcon;
}

/**
 * One filter of a {@link FilterMenu}: its current value and how to change it. An options filter with
 * a single choice ("Unread") is switched right in the menu instead of opening a list of one. Set `list`
 * when its choices come and go (accounts of the picked channel), so it stays a submenu with one left.
 */
export type FilterMenuItem = FilterMenuItemBase & (
  | { type?: "options"; options: readonly FilterMenuOption[]; multi?: boolean; list?: boolean; selected: readonly string[]; onChange: (selected: string[]) => void;
      /** Why there are no choices; the filter then stays in the menu and says so. `onRetry` loads them again. */
      state?: FilterOptionsState; onRetry?: () => void;
      /** The catalog `options` are only the first records of: what is typed is looked up there too. */
      searchCatalog?: string }
  | { type: "text"; value: string; onChange: (value: string) => void }
  | { type: "dates" | "numbers"; from: string; to: string; onChange: (range: { from: string; to: string }) => void }
);

type OptionsItem = Extract<FilterMenuItem, { options: readonly FilterMenuOption[] }>;

const isOptions = (item: FilterMenuItem): item is OptionsItem => !item.type || item.type === "options";
const isSwitch = (item: FilterMenuItem): boolean => isOptions(item) && !item.list && item.options.length === 1;

/** Whether the filter narrows anything now. */
export function filterMenuItemActive(item: FilterMenuItem): boolean {
  if (isOptions(item)) return item.selected.length > 0;
  return item.type === "text" ? !!item.value.trim() : !!(item.from || item.to);
}

function clearItem(item: FilterMenuItem) {
  if (isOptions(item)) item.onChange([]);
  else if (item.type === "text") item.onChange("");
  else item.onChange({ from: "", to: "" });
}

function toggleOption(item: OptionsItem, value: string) {
  const on = item.selected.includes(value);
  if (item.multi) item.onChange(on ? item.selected.filter((v) => v !== value) : [...item.selected, value]);
  else item.onChange(on ? [] : [value]);
}

function Glyph({ icon, className }: { icon: FilterMenuIcon; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("grid size-4 shrink-0 place-content-center text-muted-foreground", className)}>
      {isValidElement(icon) ? icon : <Icon icon={icon as IconSource} size={16} />}
    </span>
  );
}

function itemIcon(item: FilterMenuItem): FilterMenuIcon {
  if (item.icon) return item.icon;
  if (isOptions(item)) return CircleDashed;
  return item.type === "text" ? Type : item.type === "dates" ? Calendar : Hash;
}

function OptionGlyph({ option }: { option: FilterMenuOption }) {
  if (option.avatarUrl) {
    return <Avatar className="size-5 shrink-0"><AvatarImage src={option.avatarUrl} alt="" /><AvatarFallback className="text-[9px]">{option.label.slice(0, 1)}</AvatarFallback></Avatar>;
  }
  if (option.icon) return <Glyph icon={option.icon} className={option.color ? "text-current" : undefined} />;
  if (option.color) return <span aria-hidden="true" className="grid size-4 shrink-0 place-content-center"><span className="size-2.5 rounded-full" style={{ backgroundColor: option.color }} /></span>;
  return null;
}

/** How the filter compares: "is", "is any of", "contains". */
function relationKey(item: FilterMenuItem): "list.filterIs" | "list.filterIsAnyOf" | "list.filterContains" {
  if (item.type === "text") return "list.filterContains";
  return isOptions(item) && item.selected.length > 1 ? "list.filterIsAnyOf" : "list.filterIs";
}

/** What a chip says the filter is set to; empty for a switch, whose name says it all. */
function valueLabel(item: FilterMenuItem, selectedLabel: (count: number) => string): string {
  if (isSwitch(item)) return "";
  if (isOptions(item)) {
    if (item.selected.length > 2) return selectedLabel(item.selected.length);
    return item.selected.map((value) => item.options.find((option) => option.value === value)?.label ?? value).join(", ");
  }
  if (item.type === "text") return item.value.trim();
  if (item.type === "numbers") return numberRangeLabel(item.from, item.to);
  const from = item.from && fmtDay(item.from);
  const to = item.to && fmtDay(item.to);
  if (from && to) return from === to ? from : `${from} – ${to}`;
  return from ? `≥ ${from}` : `≤ ${to}`;
}

const fieldClass = "h-8 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:text-base";

/** Text that reaches the filter once typing pauses, on Enter, or when its panel closes. */
function TextPanel({ item, onDone }: { item: Extract<FilterMenuItem, { type: "text" }>; onDone: () => void }) {
  const [text, setText] = useState(item.value);
  const latest = useRef({ text, item });
  latest.current = { text, item };
  const commit = useCallback(() => {
    const { text, item } = latest.current;
    if (text !== item.value) item.onChange(text);
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(commit, 300);
    return () => window.clearTimeout(timer);
  }, [text, commit]);
  useEffect(() => commit, [commit]);
  return (
    <div className="p-1">
      <SearchInput aria-label={item.label} placeholder={item.label} value={text} className={fieldClass}
        onValueChange={setText} onKeyDown={(event) => { if (event.key === "Enter") { commit(); onDone(); } }} />
    </div>
  );
}

function NumbersPanel({ item, onDone }: { item: Extract<FilterMenuItem, { type: "dates" | "numbers" }>; onDone: () => void }) {
  const t = useMessages();
  const [text, setText] = useState({ from: item.from, to: item.to });
  const latest = useRef({ text, item });
  latest.current = { text, item };
  const commit = useCallback(() => {
    const { text, item } = latest.current;
    const next = { from: normalizeNumberBound(text.from), to: normalizeNumberBound(text.to) };
    if (next.from !== item.from || next.to !== item.to) item.onChange(next);
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(commit, 300);
    return () => window.clearTimeout(timer);
  }, [text, commit]);
  useEffect(() => commit, [commit]);
  return (
    <div className="grid grid-cols-2 gap-1.5 p-1">
      {(["from", "to"] as const).map((bound) => (
        <Input key={bound} inputMode="decimal" className={fieldClass}
          aria-label={t(bound === "from" ? "list.rangeFrom" : "list.rangeTo")} placeholder={t(bound === "from" ? "list.rangeFrom" : "list.rangeTo")}
          value={text[bound]} onChange={(event) => setText((now) => ({ ...now, [bound]: event.target.value }))}
          onKeyDown={(event) => { if (event.key === "Enter") { commit(); onDone(); } }} />
      ))}
    </div>
  );
}

/** More choices than this get a field to narrow them. */
const SEARCH_FROM = 9;

/** Reads on in a search with more matches than are shown. `of` names the filter where the menu mixes several. */
function MoreRow({ lookup, of }: { lookup: OptionLookup | undefined; of?: string }) {
  const more = moreMatches(lookup, useMessages());
  return more ? <MoreItem more={more} of={of} /> : null;
}

function MoreItem({ more, of }: { more: NonNullable<ReturnType<typeof moreMatches>>; of?: string }) {
  const ref = useMoreRowFocus();
  return (
    <ContextMenuItem ref={ref} data-menu-action="" aria-busy={more.busy || undefined} closeOnSelect={false} onSelect={more.run} className="text-muted-foreground">
      {of ? <><span className="shrink-0">{of}</span><ChevronRight aria-hidden="true" className="-mx-1 !size-3" /></> : null}{more.label}
    </ContextMenuItem>
  );
}

/** One filter's rows: its choices, or the control its type takes. */
function FilterRows({ item, onDone }: { item: FilterMenuItem; onDone: () => void }) {
  const t = useMessages();
  const touch = useTouchLayout();
  const [query, setQuery] = useState("");
  const catalog = isOptions(item) ? item.searchCatalog : undefined;
  const remote = useOptionSearch([catalog], query)(catalog);
  if (isOptions(item)) {
    const found = matchingOptions(item.options, query, remote?.options);
    return <>
      {item.options.length >= SEARCH_FROM || catalog ? <ContextMenuSearch value={query} onValueChange={setQuery} placeholder={t("list.filterOptions")} /> : null}
      {found.map((option) => (
        <ContextMenuCheckboxItem key={option.value} checked={item.selected.includes(option.value)} onSelect={() => toggleOption(item, option.value)}>
          <OptionGlyph option={option} /><span className="min-w-0 truncate">{option.label}</span>
        </ContextMenuCheckboxItem>
      ))}
      {found.length || remote?.hasMore ? <MoreRow lookup={remote} /> : <FilterOptionsMessage state={item.state ?? remote?.state} onRetry={item.state ? item.onRetry : remote?.onRetry} searching={!!query.trim() && item.options.length > 0} className="py-3" />}
    </>;
  }
  if (item.type === "text") return <TextPanel item={item} onDone={onDone} />;
  if (item.type === "numbers") return <NumbersPanel item={item} onDone={onDone} />;
  return <div className="-m-1"><DateRangePanel ariaLabel={item.label} from={item.from} to={item.to} onChange={item.onChange} onClose={onDone} touch={touch} /></div>;
}

/** Choices scroll within a fixed height; a calendar takes the room it needs. */
const rowsClass = (item: FilterMenuItem) => (item.type === "dates" ? "w-auto" : "w-56 max-h-96");

const TYPING = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]';

/** Opens the menu with F, wherever the focus is, unless the person is typing or something is open over the page. */
function useOpenKey(trigger: RefObject<HTMLElement | null>, enabled: boolean, open: () => void) {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      // The physical key too: F is another letter on a Cyrillic layout.
      if ((event.key.toLowerCase() !== "f" && event.code !== "KeyF") || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.repeat || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest(TYPING)) return;
      const element = trigger.current;
      // Inactive workspace tabs stay mounted, hidden: only the menu on screen answers.
      if (!element || element.closest("[inert]") || getComputedStyle(element).visibility === "hidden") return;
      if (document.querySelector('[role="dialog"]:not([data-state="closed"]), [role="menu"]:not([data-state="closed"])')) return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, trigger]);
}

export interface FilterMenuProps {
  items: readonly FilterMenuItem[];
  /** Open with the F key (default); switch off where a page has several menus. */
  shortcut?: boolean;
  /** `add`: a small plus, for the end of a row of set filters. */
  trigger?: "icon" | "add";
  /** Quiet content under the filters (a settings link). */
  footer?: ReactNode;
  className?: string;
}

/**
 * Every filter of a list behind one button: onno's menu, with a submenu of choices per filter. Choices are
 * ticked, so several filters can be set before it closes. Typing finds a filter or any choice in it. Put
 * {@link FilterChips} under the toolbar to show and change what is set.
 */
export function FilterMenu({ items, shortcut = true, trigger: look = "icon", footer, className }: FilterMenuProps) {
  const t = useMessages();
  const touch = useTouchLayout();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const change = (next: boolean) => { setOpen(next); if (next) setQuery(""); };
  useOpenKey(trigger, shortcut && items.length > 0, () => change(true));

  const q = query.trim().toLowerCase();
  const named = (item: FilterMenuItem) => item.label.toLowerCase().includes(q);
  const switches = items.filter(isSwitch).filter(isOptions).filter(named);
  const rest = items.filter((item) => !isSwitch(item) && (!isOptions(item) || item.options.length > 0 || !!item.state));
  const filters = rest.filter(named);
  const search = useOptionSearch(open ? rest.map((item) => (isOptions(item) ? item.searchCatalog : undefined)) : [], query);
  // Choices that are not there yet, or never came, count as much as a search that is not done.
  const lookups = rest.filter(isOptions).map((item): OptionLookup | undefined => {
    const found = search(item.searchCatalog);
    return item.state === "loading" || item.state === "failed" ? { options: found?.options ?? [], hasMore: false, onMore: () => {}, state: item.state, onRetry: item.onRetry } : found;
  });
  const choices = q ? rest.filter(isOptions).map((item, i) => ({ item, lookup: lookups[i], options: matchingOptions(item.options, query, lookups[i]?.options) }))
    .filter(({ options, lookup }) => options.length || lookup?.hasMore) : [];
  const found = switches.length + filters.length + choices.length > 0;
  // One message for them all: a failure that can be tried again before one that cannot.
  const unread = lookups.find((lookup) => lookup?.state === "failed" && lookup.onRetry) ?? lookups.find((lookup) => lookup?.state);
  // Beside matches, a filter still being searched, or whose search failed, says so under its own name.
  const waiting = found && q ? rest.filter(isOptions).map((item, i) => ({ item, lookup: lookups[i] }))
    .filter(({ item, lookup }) => lookup?.state && !choices.some((choice) => choice.item === item)) : [];
  const active = items.some(filterMenuItemActive);

  return (
    <DropdownMenu label={t("list.filters")} open={open} onOpenChange={change} align="start" className={touch ? "w-[min(23rem,calc(100vw-1rem))]" : "w-60"} trigger={
      // A plain title: a tooltip would pop up each time the closing menu hands the focus back.
      <Button ref={trigger} type="button" variant="ghost" aria-label={t("list.addFilter")} tooltip={false} title={t("list.addFilter")} disabled={!items.length}
        className={cn("relative shrink-0 rounded-control p-0", look === "add" ? "size-6" : "size-8", "text-muted-foreground hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground", className)}>
        {look === "add" ? <Plus className="size-3.5" /> : <ListFilter className="size-4" />}
        {look === "icon" && active ? <span data-filter-active="" className="absolute right-1 top-1 size-1.5 rounded-full bg-primary" /> : null}
      </Button>}>
      <ContextMenuSearch value={query} onValueChange={setQuery} placeholder={t("list.addFilterPlaceholder")}
        hint={shortcut && !touch ? <kbd aria-hidden="true" className="grid h-5 min-w-5 shrink-0 place-content-center rounded-[4px] border border-border px-1 font-sans text-[11px] text-muted-foreground">F</kbd> : null} />
      {switches.map((item) => (
        <ContextMenuCheckboxItem key={item.key} checked={item.selected.length > 0} onSelect={() => toggleOption(item, item.options[0].value)}>
          <Glyph icon={itemIcon(item)} /><span className="min-w-0 truncate">{item.label}</span>
        </ContextMenuCheckboxItem>
      ))}
      {switches.length && filters.length ? <ContextMenuSeparator /> : null}
      {filters.map((item) => (
        <ContextMenuSub key={item.key} width={224} className={rowsClass(item)} icon={<Glyph icon={itemIcon(item)} />} label={<>
          <span className="min-w-0 truncate">{item.label}</span>
          {filterMenuItemActive(item) ? <span aria-hidden="true" className="ml-auto size-1.5 shrink-0 rounded-full bg-primary [&+svg]:ml-0" /> : null}
        </>}>
          <FilterRows item={item} onDone={() => change(false)} />
        </ContextMenuSub>
      ))}
      {choices.map(({ item, options, lookup }) => <Fragment key={item.key}>
        {options.map((option) => <ContextMenuCheckboxItem key={option.value} checked={item.selected.includes(option.value)} onSelect={() => toggleOption(item, option.value)}>
          <Glyph icon={itemIcon(item)} /><span className="shrink-0 text-muted-foreground">{item.label}</span>
          <ChevronRight aria-hidden="true" className="-mx-1 !size-3 text-muted-foreground" /><OptionGlyph option={option} /><span className="min-w-0 truncate">{option.label}</span>
        </ContextMenuCheckboxItem>)}
        <MoreRow lookup={lookup} of={item.label} />
      </Fragment>)}
      {waiting.map(({ item, lookup }) => <MoreRow key={item.key} lookup={lookup} of={item.label} />)}
      {found ? null
        : <FilterOptionsMessage state={unread?.state} onRetry={unread?.onRetry} searching className="py-3" />}
      {active ? <><ContextMenuSeparator /><ContextMenuItem data-menu-action="" onSelect={() => items.filter(filterMenuItemActive).forEach(clearItem)}><X aria-hidden="true" className="text-muted-foreground" />{t("list.clearAll")}</ContextMenuItem></> : null}
      {footer ? <><ContextMenuSeparator /><div data-menu-action="">{footer}</div></> : null}
    </DropdownMenu>
  );
}

function FilterChip({ item }: { item: FilterMenuItem }) {
  const t = useMessages();
  const [open, setOpen] = useState(false);
  const value = valueLabel(item, (count) => t("list.selected", { count }));
  const single = isOptions(item) && item.selected.length === 1 ? item.options.find((option) => option.value === item.selected[0]) : undefined;
  return (
    <span data-filter-chip={item.key} className="inline-flex h-6 max-w-full shrink-0 items-center overflow-hidden rounded-control border border-border bg-card text-xs">
      <span className="shrink-0 px-2 text-foreground">{item.label}</span>
      {value ? <>
        <span className="flex h-full shrink-0 items-center border-l border-border px-1.5 text-muted-foreground">{t(relationKey(item))}</span>
        <DropdownMenu label={item.label} open={open} onOpenChange={setOpen} align="start" className={rowsClass(item)} trigger={
          <button type="button" aria-label={`${item.label}: ${value}`}
            className="flex h-full min-w-0 items-center gap-1.5 border-l border-border px-2 font-medium text-foreground outline-none hover:bg-accent focus-visible:bg-accent aria-expanded:bg-accent">
            {single ? <OptionGlyph option={single} /> : null}<span className="truncate">{value}</span>
          </button>}>
          <FilterRows item={item} onDone={() => setOpen(false)} />
        </DropdownMenu>
      </> : null}
      <button type="button" aria-label={t("list.removeFilter", { label: item.label })} onClick={() => clearItem(item)}
        className="grid h-full w-6 shrink-0 place-content-center border-l border-border text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground">
        <X className="size-3" aria-hidden="true" />
      </button>
    </span>
  );
}

/** The filters set now, in the order they were set: a new one goes to the end, never in front of the others. */
function useSetOrder(items: readonly FilterMenuItem[]): FilterMenuItem[] {
  const [order, setOrder] = useState<string[]>([]);
  const active = items.filter(filterMenuItemActive);
  const keys = [...order.filter((key) => active.some((item) => item.key === key)), ...active.map((item) => item.key).filter((key) => !order.includes(key))];
  if (keys.join("\n") !== order.join("\n")) setOrder(keys);
  return keys.map((key) => active.find((item) => item.key === key)!);
}

/** The filters that are set, each one removable or changeable in place, with a plus for another. The tray opens with the first and closes with the last. */
export function FilterChips({ items, footer, className }: { items: readonly FilterMenuItem[]; footer?: ReactNode; className?: string }) {
  const t = useMessages();
  const active = useSetOrder(items);
  const shown = useLastPresent(active, active.length > 0);
  return (
    <ExpandSurface open={active.length > 0} axis="y" className="[--resize-dur:180ms]">
      <div className={className}><div role="group" aria-label={t("list.filters")} className="flex flex-wrap items-center gap-1.5 rounded-field border border-border/60 bg-muted/50 p-2">
        {shown.map((item) => <FilterChip key={item.key} item={item} />)}
        <FilterMenu items={items} shortcut={false} trigger="add" footer={footer} />
        {shown.length > 2 ? (
          <Button variant="ghost" tooltip={t("list.clearFilters")} onClick={() => active.forEach(clearItem)} className="ml-auto h-6 px-1.5 text-xs font-normal text-muted-foreground hover:text-foreground">{t("list.clearAll")}</Button>
        ) : null}
      </div></div>
    </ExpandSurface>
  );
}
