import { openRoute } from "../../lib/navigation";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, ExternalLink, List, Plus, X } from "lucide-react";
import { api } from "../../lib/api";
import { initials } from "../../lib/initials";
import { referenceName, useReferencePresentation, type ReferencePresentation } from "../../lib/reference-options";
import { cn, toSnakeCase } from "../../lib/utils";
import type { EntityRecord, RefOptionSearch } from "../../lib/types";
import type { WhereClause } from "../../lib/measure";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { selectTriggerClassName } from "../ui/select";
import { FacetSheet, useTouchLayout } from "../ui/facet-sheet";
import { Avatar, AvatarImage, AvatarFallback } from "../ui/avatar";
import { Button } from "../ui/button";
import { CheckMark } from "../ui/checkbox";
import { ClearButton, FieldButton } from "../ui/field-button";
import { OptionGroupLabel, OptionListMessage, optionRowClass } from "../ui/option";
import { SearchInput } from "../ui/search-input";
import { Spinner } from "../ui/spinner";
import { RefPickerDialog } from "./ref-picker-dialog";
import { useMessages } from "../../providers/messages-provider";
import { useQuickCreate } from "../../lib/quick-create";
import { useReferenceLabel } from "../../lib/reference-labels";

export interface RefSelectProps {
  /** The ref target's registered logical name (catalog or document). */
  targetName: string;
  /** Whether the target is a catalog or a document; drives which endpoints we hit. */
  refKind?: "catalog" | "document";
  /**
   * Target field(s) on the muted line under each option's name (issue #184). Omitted, the target's
   * `reference.secondary` customization, else the first informative columns of its list, then its
   * code. An empty list shows the name alone.
   */
  secondaryField?: string | string[];
  /**
   * Which target records the picker offers (a cascading field's `{ supplier: <id> }`), sent with each
   * search and kept by the "Show all…" dialog. Undefined = unfiltered.
   */
  where?: WhereClause;
  value?: string | null;
  /**
   * Whether an existing value may be reset to null: an inline clear button in the field plus the
   * "Clear selection" row in the options. Required fields leave this false; entity forms pass the
   * resolved `refClearButton` metadata (#409).
   */
  clearable?: boolean;
  /**
   * Show an inline button that opens the selected record (`onno://{kind}/{name}/{id}`). Entity
   * forms pass the resolved `refOpenButton` metadata (#409); other hosts (action dialogs, related
   * lists) leave it off so a click never navigates away from them.
   */
  openButton?: boolean;
  /**
   * The field's owner (ownerKind/ownerName, selecting the field's server-side PickerOptions) and the
   * live form/row context those options read. Without an owner the options stay undecorated.
   */
  optionContext?: Omit<RefOptionSearch, "targetKind" | "targetName" | "query" | "limit" | "where">;
  /** Sibling-row selections to disable immediately in this picker. */
  excludedIds?: string[];
  /** The field's label, titling the "Show all…" picker dialog (#411); defaults to the target's title. */
  fieldLabel?: string;
  /**
   * Offer "Show all…" below the options (#411), opening the target's full list in a picker
   * dialog. On by default; a polymorphic ref turns it off (one dialog cannot span its targets).
   */
  showAll?: boolean;
  /**
   * Offer "+ New" below the options, opening the target's new-record form. On by default;
   * a widget whose user cannot create the target (or that edits outside a form) turns it off.
   */
  allowCreate?: boolean;
  /** Disables the field: the trigger does not open and the open/clear buttons are hidden. */
  disabled?: boolean;
  /** Marks the field invalid (`aria-invalid`), drawing the destructive border like the other controls. */
  invalid?: boolean;
  /** Empty-field text; defaults to "Select {what one target record is called}". */
  placeholder?: string;
  /**
   * The current value's label when the host already knows it: shown at once instead of waiting for
   * the record fetch, and kept if the user may not read the target record itself.
   */
  valueLabel?: string | null;
  /** The trigger's id, so a `<Label htmlFor>` names the field. */
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  /** Extra trigger classes, merged over the select-trigger look (e.g. a compact chip). */
  className?: string;
  onChange: (id: string | null) => void;
}

function optionId(item: EntityRecord): string {
  return String(item.id ?? "");
}

/**
 * A fresh answer to the question already on screen, laid out as it was: every option keeps its place
 * (and its side of the "Recent" rule), so none moves under the pointer. New ones go to the end.
 */
function inPlace(shown: EntityRecord[], fresh: EntityRecord[]): EntityRecord[] {
  const byId = new Map(fresh.map((item) => [optionId(item), item]));
  const kept = shown.flatMap((item) => {
    const now = byId.get(optionId(item));
    byId.delete(optionId(item));
    return now ? [{ ...now, _recent: item._recent }] : [];
  });
  return [...kept, ...[...byId.values()].map((item) => ({ ...item, _recent: false }))];
}

/**
 * A searchable ref picker backed by the server-side catalog typeahead, so it never
 * loads the whole catalog (a 2000-row Clients list stays on the server). Opens a popover
 * with a search box + capped results; the selected record's label is fetched by id so it
 * shows even when it isn't in the current result page. The focus stays in the search box: the arrows
 * move over the options and Enter takes one. "Show all…" and "+ New" are pinned under the options.
 */
export function RefSelect({
  targetName,
  refKind = "catalog",
  secondaryField,
  where,
  value,
  clearable = false,
  openButton = false,
  optionContext,
  excludedIds = [],
  fieldLabel,
  showAll: showAllEnabled = true,
  allowCreate = true,
  disabled = false,
  invalid = false,
  placeholder,
  valueLabel,
  id,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  className,
  onChange,
}: RefSelectProps) {
  const t = useMessages();
  const name = toSnakeCase(targetName);
  const isDocument = refKind === "document";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // The options as laid out, the question they answer, and the server's own latest layout, which the
  // next opening starts from; null until the first answer.
  const [answer, setAnswer] = useState<{ asked: string; items: EntityRecord[]; latest: EntityRecord[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<EntityRecord | null>(null);
  // The value whose record could not be read.
  const [unresolved, setUnresolved] = useState<string | null>(null);
  const ownLabel = useReferenceLabel(value);
  const knownLabel = valueLabel ?? ownLabel;
  // "Show all…" (#411): the full-list picker dialog, opened from the bottom of the options.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const touchLayout = useTouchLayout();
  const kind = isDocument ? "documents" : "catalogs";
  // The target's columns load with the first opening; until then the names stand alone.
  const [opened, setOpened] = useState(false);
  const target = useReferencePresentation(kind, targetName, secondaryField, opened);
  const valueId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contextKey = JSON.stringify(optionContext ?? {});
  const whereKey = where ? JSON.stringify(where) : "";
  const ask = (text: string) => JSON.stringify([kind, name, text, whereKey, contextKey]);

  // "+ New" quick-create hand-off. The result arrives as the shell's delivered slot (not a
  // callback — this component can be remounted, or unmounted outright in single-pane layouts,
  // while the create form is open). We claim it either live (the slot changes) or on mount after
  // a remount; the claim is gated on our request token or, post-remount, on being an empty
  // same-target picker (see quick-create.ts).
  const quickCreate = useQuickCreate();
  const requestTokenRef = useRef<number | null>(null);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  useEffect(() => {
    const cur = latest.current;
    const id = quickCreate.claim(kind, name, requestTokenRef.current, !cur.value);
    // Claims are idempotent (the slot lives until its TTL so a remounted picker can re-claim
    // a value the remount wiped) — only fire onChange when it actually changes the field.
    if (id && id !== cur.value) {
      cur.onChange(id);
      rememberPick(isDocument, targetName, id);
    }
  }, [kind, name, quickCreate.delivered]); // eslint-disable-line react-hooks/exhaustive-deps

  // Resolve the current value's label (it may not be in the result page).
  useEffect(() => {
    if (!value) {
      setSelected(null);
      return;
    }
    if (selected && optionId(selected) === value) return;
    let cancelled = false;
    const fetchOne = isDocument ? api.getDocument(name, value) : api.getCatalogItem(name, value);
    fetchOne.then((r) => !cancelled && setSelected(r)).catch(() => !cancelled && setUnresolved(value));
    return () => {
      cancelled = true;
    };
  }, [value, name, isDocument]); // eslint-disable-line react-hooks/exhaustive-deps

  // Server-side search while the popover is open: at once when it opens, debounced as the user types.
  useEffect(() => {
    if (!open) return;
    setFailed(false);
    // Declared in the effect (not the timer) so the cleanup can drop a slower, older reply that
    // would otherwise overwrite the results for what the user typed since.
    let cancelled = false;
    const timer = setTimeout(() => {
      api.searchRefOptions({
        targetKind: isDocument ? "document" : "catalog",
        targetName,
        ownerKind: optionContext?.ownerKind,
        ownerName: optionContext?.ownerName,
        query,
        limit: 30,
        where,
        fieldPath: optionContext?.fieldPath ?? "",
        formValues: optionContext?.formValues ?? {},
        section: optionContext?.section,
        rowIndex: optionContext?.rowIndex,
        rowValues: optionContext?.rowValues,
        documentId: optionContext?.documentId,
      })
        .then((latest) => {
          if (cancelled) return;
          const asked = ask(query);
          setAnswer((prev) => ({ asked, latest, items: prev?.asked === asked ? inPlace(prev.items, latest) : latest }));
        })
        .catch(() => { if (!cancelled) setFailed(true); });
    }, query ? 180 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, name, targetName, isDocument, whereKey, contextKey, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (item: EntityRecord) => {
    // A manual pick supersedes any outstanding "+ New" hand-off.
    quickCreate.cancel(kind, name);
    setSelected(item);
    onChange(optionId(item));
    setOpen(false);
    // The pick changes what is recent: the next opening asks anew.
    setAnswer(null);
    rememberPick(isDocument, targetName, optionId(item));
  };

  const addNew = () => {
    setOpen(false);
    // Open the target's full new-form (a side pane in the islands layout) so every required
    // field is available. Register the hand-off first: when that form saves, the new record's
    // id lands straight in this field instead of the user re-finding it in the picker.
    requestTokenRef.current = quickCreate.request(kind, name);
    // A new tab: an ordinary open would replace this form, and the picker waiting for the id with it.
    openRoute(`onno://${kind}/${name}/new`, { newWorkspaceTab: true });
  };

  const showAll = () => {
    setPickerQuery(query);
    setOpen(false);
    setPickerOpen(true);
  };

  // A dialog pick takes the dropdown's path: the same value, the same "recent" bookkeeping.
  const pickFromDialog = (id: string, row: EntityRecord) => {
    quickCreate.cancel(kind, name);
    setSelected(row);
    onChange(id);
    setAnswer(null);
    rememberPick(isDocument, targetName, id);
  };

  const clear = () => {
    quickCreate.cancel(kind, name);
    setSelected(null);
    onChange(null);
    setOpen(false);
    // The button pressed goes away with the value; the field keeps the focus.
    triggerRef.current?.focus();
  };

  // Same hand-off the "+ New" row uses: the host routes onno:// links (a side pane in the islands
  // layout, the record route elsewhere).
  const openSelected = () => {
    if (!value) return;
    // Beside the form, never in its place: the form being edited stays open.
    openRoute(`onno://${kind}/${name}/${value}`, { newWorkspaceTab: true });
  };

  const showOpen = openButton && !!value && !disabled;
  const showClear = clearable && !!value && !disabled;
  const inlineButtons = (showOpen ? 1 : 0) + (showClear ? 1 : 0);
  const setOpenUnlessDisabled = (next: boolean) => {
    if (next && !disabled && !open) {
      setOpened(true);
      // Every opening starts from the whole list, not from what the last search (or another
      // `where`) left; the same list shows at once while it is read again.
      setQuery("");
      setAnswer((prev) => (prev?.asked === ask("") ? { ...prev, items: prev.latest } : null));
    }
    setOpen(next && !disabled);
  };
  const emptyText = placeholder ?? t("form.select", { name: target.singular });

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      id={id}
      aria-label={ariaLabel}
      // A label names the field; what is chosen is read after it.
      aria-labelledby={ariaLabelledBy ? `${ariaLabelledBy} ${valueId}` : undefined}
      aria-invalid={invalid || undefined}
      aria-haspopup="dialog"
      aria-expanded={open}
      disabled={disabled}
      onClick={() => setOpenUnlessDisabled(true)}
      // text-left: a button centers text by default, and the selected row stretches full width.
      className={cn(selectTriggerClassName, "min-w-0 gap-2 overflow-hidden text-left", className)}
    >
      <span id={valueId} className="contents">
        {selected && optionId(selected) === value ? (
          <RefRow item={selected} target={target} />
        ) : value && knownLabel ? (
          <span className="min-w-0 flex-1 truncate">{knownLabel}</span>
        ) : value ? (
          // Never the placeholder: a field that holds a value must not read as an empty one.
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {t(unresolved === value ? "ref.unavailable" : "loading.generic")}
          </span>
        ) : (
          <span className="min-w-0 truncate text-muted-foreground">{emptyText}</span>
        )}
      </span>
      {/* Keeps the label clear of the inline buttons overlaid just left of the chevron. */}
      {inlineButtons > 0 ? (
        <span data-onno-inline-gap="" aria-hidden="true" className={cn("shrink-0", inlineButtons === 1 ? "w-6" : "w-[50px]")} />
      ) : null}
      <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  );

  // Open / clear sit beside the trigger rather than inside it (a button may not contain buttons),
  // overlaid just left of the chevron so the field keeps one control's footprint. The trigger
  // spans the whole field, so the popover still anchors to (and sizes from) the full width.
  const overlay = inlineButtons === 0 ? null : (
    <span className="absolute inset-y-0 right-8 flex items-center gap-0.5">
      {showOpen ? (
        <FieldButton label={t("ref.open")} onClick={openSelected}>
          <ExternalLink aria-hidden="true" />
        </FieldButton>
      ) : null}
      {showClear ? <ClearButton onClick={clear} /> : null}
    </span>
  );
  // Wrapped whenever the field can have buttons, not only while it does: a wrapper that came and went
  // with the value would remount the trigger and drop its focus.
  const withOverlay = (control: ReactNode) =>
    clearable || openButton ? (
      <div className="relative min-w-0">
        {control}
        {overlay}
      </div>
    ) : (
      control
    );

  const content = (
    <RefSelectOptions
      target={target}
      value={value}
      query={query}
      onQueryChange={setQuery}
      items={answer?.items ?? null}
      asked={answer?.asked ?? null}
      settled={!failed && answer?.asked === ask(query)}
      failed={failed}
      onRetry={() => setAttempt((n) => n + 1)}
      touch={touchLayout}
      onPick={pick}
      onAddNew={allowCreate ? addNew : undefined}
      onClear={clearable && value ? clear : undefined}
      onShowAll={showAllEnabled ? showAll : undefined}
      excludedIds={excludedIds}
    />
  );

  const picker = (
    <RefPickerDialog
      open={pickerOpen}
      onClose={() => setPickerOpen(false)}
      fieldLabel={fieldLabel ?? ""}
      targetKind={isDocument ? "document" : "catalog"}
      targetName={targetName}
      where={where}
      optionContext={optionContext}
      excludedIds={excludedIds}
      value={value ?? null}
      initialQuery={pickerQuery}
      secondaryField={secondaryField}
      onPick={pickFromDialog}
    />
  );

  if (touchLayout) {
    return (
      <>
        {withOverlay(trigger)}
        <FacetSheet open={open} label={fieldLabel || t("form.select", { name: target.singular })} onClose={() => setOpen(false)}>
          {content}
        </FacetSheet>
        {picker}
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpenUnlessDisabled}>
      {withOverlay(<PopoverTrigger asChild>{trigger}</PopoverTrigger>)}
      <PopoverContent
        align="start"
        // z-[70] clears the action-form modal (z-[60]) so the picker floats above it, not behind;
        // harmless in the entity form, which isn't a portal-stacked overlay. The minimum width keeps
        // the names and details readable under a narrow trigger (a grid cell, a widget's chip).
        className="z-[70] flex max-h-[var(--radix-popover-content-available-height)] w-[var(--radix-popover-trigger-width)] min-w-72 max-w-[calc(100vw-2rem)] flex-col overflow-hidden p-0"
        aria-label={fieldLabel || emptyText}
      >
        {content}
      </PopoverContent>
      {picker}
    </Popover>
  );
}

function RefSelectOptions({
  target,
  value,
  query,
  onQueryChange,
  items,
  asked,
  settled,
  failed,
  onRetry,
  touch,
  onPick,
  onAddNew,
  onClear,
  onShowAll,
  excludedIds,
}: {
  target: ReferencePresentation;
  value?: string | null;
  query: string;
  onQueryChange: (value: string) => void;
  /** The options last answered; null before the first answer. */
  items: EntityRecord[] | null;
  /** The question they answer: the same while they are only read again. */
  asked: string | null;
  /** The options answer what is typed (and constrained) now; until then none can be picked. */
  settled: boolean;
  failed: boolean;
  onRetry: () => void;
  touch: boolean;
  onPick: (item: EntityRecord) => void;
  /** Absent when the host turned creation off ({@code allowCreate={false}}). */
  onAddNew?: () => void;
  onClear?: () => void;
  onShowAll?: () => void;
  excludedIds: string[];
}) {
  const t = useMessages();
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const rows = failed ? [] : items ?? [];
  const blocked = (item: EntityRecord) => excludedIds.includes(optionId(item)) || item._optionDisabled === true;
  // The option the keyboard is on, by record: reading the same question again must not put Enter on
  // another one. A new answer starts on the current value, else on the first that can be picked.
  const [at, setAt] = useState<{ asked: string | null; id: string } | null>(null);
  const current = rows.findIndex((item) => !!value && optionId(item) === value && !blocked(item));
  const active = at && at.asked === asked ? rows.findIndex((item) => optionId(item) === at.id)
    : current >= 0 ? current : rows.findIndex((item) => !blocked(item));

  useEffect(() => {
    if (rows[active]) setAt({ asked, id: optionId(rows[active]) });
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: "center" });
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps -- only a new question moves it

  // A list cut off by the panel's edge fades out, so it reads as going on rather than as clipped.
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const el = listRef.current;
    if (el) setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  }, []);
  useEffect(measure, [items, target, measure]);

  // The arrows and the screen reader leave options alone that answer an earlier question.
  const step = (by: 1 | -1) => {
    if (!settled) return;
    for (let i = active + by; i >= 0 && i < rows.length; i += by) {
      if (blocked(rows[i])) continue;
      setAt({ asked, id: optionId(rows[i]) });
      listRef.current?.querySelector(`[data-index="${i}"]`)?.scrollIntoView?.({ block: "nearest" });
      return;
    }
  };
  // While the answer to what was just asked is on its way, the options are still the old ones.
  const choose = (item: EntityRecord | undefined) => {
    if (settled && item && !blocked(item)) onPick(item);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      step(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(rows[active]);
    }
  };
  const photos = rows.some((item) => target.avatar(item));

  return (
    <>
      <SearchInput
        variant="menu"
        // On touch it would bring the keyboard up over the options.
        autoFocus={!touch}
        value={query}
        onValueChange={onQueryChange}
        onKeyDown={onKeyDown}
        role="combobox"
        aria-expanded={rows.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={settled && rows[active] ? `${listId}-${active}` : undefined}
      />
      <div
        ref={listRef}
        onScroll={measure}
        aria-busy={!settled && !failed}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain p-1",
          touch ? "max-h-[50dvh]" : "max-h-72",
          more && "[mask-image:linear-gradient(to_bottom,black_calc(100%-1.5rem),transparent)]"
        )}
      >
        {onClear && !query ? (
          <button type="button" onClick={onClear} className={cn(optionRowClass, "text-muted-foreground")}>
            <X className="size-4 shrink-0" aria-hidden="true" />
            {t("form.clearSelection")}
          </button>
        ) : null}
        {failed ? (
          <OptionListMessage className="flex-col">
            {t("list.loadError")}
            <Button type="button" variant="outline" size="toolbar" tooltip={false} onClick={onRetry}>{t("error.retry")}</Button>
          </OptionListMessage>
        ) : rows.length === 0 ? (
          <OptionListMessage>
            {settled ? t("empty.noMatches") : <><Spinner />{t("loading.searching")}</>}
          </OptionListMessage>
        ) : null}
        <div
          role="listbox"
          id={listId}
          aria-label={target.title}
          // Options of an earlier question take no clicks; they dim only once the answer is slow.
          className={cn("transition-opacity duration-150", !settled && "pointer-events-none opacity-50 delay-200")}
        >
          {rows.map((item, index) => {
            const id = optionId(item);
            // The server leads an empty-query search with the user's recent picks (#409): head
            // them with a "Recent" label and rule them off from the ordinary options.
            const recent = item._recent === true;
            const firstAfterRecent = !recent && index > 0 && rows[index - 1]._recent === true;
            const excluded = excludedIds.includes(id);
            const disabled = blocked(item);
            const reason = excluded ? t("ref.selectedElsewhere") : String(item._optionReason ?? "");
            const badge = excluded ? t("ref.alreadySelected") : String(item._optionBadge ?? "");
            const chosen = !!value && id === value;
            return (
              <div key={id} role="presentation" className={cn(firstAfterRecent && "mt-1 border-t border-border pt-1")}>
                {recent && index === 0 ? <OptionGroupLabel>{t("ref.recent")}</OptionGroupLabel> : null}
                <button
                  type="button"
                  role="option"
                  id={`${listId}-${index}`}
                  tabIndex={-1}
                  aria-selected={chosen}
                  data-index={index}
                  data-active={index === active}
                  data-onno-recent={recent ? "" : undefined}
                  disabled={disabled}
                  title={disabled && reason ? reason : undefined}
                  // One lit row at a time, whether the pointer or the keyboard put it there.
                  onMouseMove={() => { if (!disabled && index !== active) setAt({ asked, id }); }}
                  onClick={() => choose(item)}
                  className={optionRowClass}
                >
                  <RefRow
                    item={item}
                    target={target}
                    details={target.details(item)}
                    photo={photos}
                    match={query}
                    badge={badge}
                    tone={excluded ? "neutral" : String(item._optionTone ?? "neutral")}
                    badgeColor={excluded ? "" : String(item._optionColor ?? "")}
                    reason={reason}
                  />
                  <CheckMark checked={chosen} />
                </button>
              </div>
            );
          })}
        </div>
      </div>
      {onShowAll || onAddNew ? (
        <div className="shrink-0 border-t border-border p-1">
          {onShowAll ? (
            // "Show all…" (#411): the full list with columns, filters and folders, in a dialog.
            <button type="button" onClick={onShowAll} data-onno-ref-show-all="" className={optionRowClass}>
              <List className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              {t("ref.showAll")}
            </button>
          ) : null}
          {onAddNew ? (
            <button type="button" onClick={onAddNew} className={optionRowClass}>
              <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 truncate">{t("ref.new", { name: target.singular })}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/**
 * Tell the server this record was just picked so it leads the next empty-query search (#409).
 * Fire-and-forget: a failed remember must never disturb the pick itself.
 */
function rememberPick(isDocument: boolean, targetName: string, id: string) {
  if (!id) return;
  try {
    api.rememberRefPick({ targetKind: isDocument ? "document" : "catalog", targetName, id }).catch(() => {});
  } catch {
    // A synchronous failure (e.g. an API client stub without this call) is ignored the same way.
  }
}

const TONE_CLASS: Record<string, string> = {
  neutral: "bg-muted text-muted-foreground",
  success: "bg-success/15 text-success-text",
  warning: "bg-warning/15 text-warning-text",
  danger: "bg-destructive/15 text-destructive-text",
  accent: "bg-primary/15 text-primary",
};

/** `text` with the part the search matched in medium weight. */
function Matched({ text, match }: { text: string; match: string }) {
  const needle = match.trim().toLocaleLowerCase();
  const at = needle ? text.toLocaleLowerCase().indexOf(needle) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="bg-transparent font-medium text-foreground underline decoration-foreground/30 underline-offset-2">{text.slice(at, at + needle.length)}</mark>
      {text.slice(at + needle.length)}
    </>
  );
}

function RefRow({
  item,
  target,
  details = [],
  photo = false,
  match = "",
  badge,
  tone = "neutral",
  badgeColor,
  reason,
}: {
  item: EntityRecord;
  target: ReferencePresentation;
  /** The muted line telling records of one name apart. */
  details?: string[];
  /** Other options have a photo: one without shows its initials, so the names stay aligned. */
  photo?: boolean;
  match?: string;
  badge?: string;
  tone?: string;
  badgeColor?: string;
  reason?: string;
}) {
  const display = referenceName(item);
  const avatarUrl = target.avatar(item);
  // A target catalog's `color` attribute (same convention the list uses for FieldColor pills):
  // render a small dot so colored options — statuses, tags — read the same here as on the board.
  const color = ((item.color as string | undefined) ?? "").trim();
  const line = details.join(" · ");
  // The closed field shows the name alone; its tooltip still says which record it is.
  const title = [display, line || target.details(item).join(" · ")].filter(Boolean).join(" · ");
  return (
    <span className="inline-flex min-w-0 flex-1 items-center gap-2" title={title}>
      {avatarUrl || photo ? (
        <Avatar className={cn("shrink-0", line ? "size-7 text-[11px]" : "size-5 text-[9px]")}>
          {avatarUrl ? <AvatarImage src={avatarUrl} alt="" /> : null}
          <AvatarFallback>{initials(display)}</AvatarFallback>
        </Avatar>
      ) : color ? (
        <span
          className="size-2 shrink-0 rounded-pill"
          style={{ backgroundColor: color }}
          aria-hidden="true"
        />
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate"><Matched text={display} match={match} /></span>
        {line ? <span data-onno-option-details="" className="truncate text-xs text-muted-foreground"><Matched text={line} match={match} /></span> : null}
        {reason ? <span className="truncate text-xs text-muted-foreground">{reason}</span> : null}
      </span>
      {badge ? (
        <span
          className={cn(
            "ml-auto shrink-0 rounded-pill px-2 py-0.5 text-xs font-medium",
            !badgeColor && (TONE_CLASS[tone] ?? TONE_CLASS.neutral)
          )}
          style={badgeColor ? { backgroundColor: badgeColor, color: "#fff" } : undefined}
        >
          {badge}
        </span>
      ) : null}
    </span>
  );
}
