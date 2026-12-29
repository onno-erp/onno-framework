import { timeAxis } from "../../lib/time-axis";
import { useState, type ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import { CalendarDate, getLocalTimeZone, parseDate, startOfMonth, startOfYear, today } from "@internationalized/date";
import { cn } from "../../lib/utils";
import { useFacetOverlay } from "../ui/facet-sheet";
import { RangeCalendar } from "../ui/calendar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { useAppLocale, useMessages } from "../../providers/messages-provider";
import {
  presetLabel,
  resolveRange,
  sameRange,
  type RangePreset,
  type TimeGranularity,
  type TimeGranularityMode,
  type TimeRange,
} from "../../lib/time-range";
import { FacetShell, FacetValueBadge } from "./facet-shell";

/** Short, locale-aware day label ("May 9") for a stored ISO date, shown inside the date-range chip. */
export function fmtDay(iso: string, locale?: string): string {
  try {
    return new Intl.DateTimeFormat(locale || undefined, { month: "short", day: "numeric" }).format(
      new Date(`${iso}T00:00`)
    );
  } catch {
    return iso;
  }
}

/** A quick-pick entry in the {@link DateRangePanel} preset column. */
export interface PanelPreset {
  label: string;
  active?: boolean;
  onSelect: () => void;
}

/**
 * The date-range popover body — quick presets beside a two-month range calendar, the pattern
 * every analytics tool (Grafana, Stripe, Linear) uses. State is a {from,to} ISO pair; presets and
 * the calendar both write both ends at once. Shared between the list filter bar's chip and the
 * dashboard time-range control, so the two are literally the same picker behind different
 * triggers. The preset column defaults to fixed date windows (Today, Last 7 days, This month, …);
 * {@code presetItems} swaps in a caller-supplied list — the dashboard passes its configured
 * rolling presets ("Last 24 hours", "All time", …) there.
 */
export function DateRangePanel({
  ariaLabel,
  from,
  to,
  onChange,
  onClose,
  presetItems,
  footerLeading,
  touch = false,
  framed = false,
}: {
  ariaLabel: string;
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  onClose: () => void;
  presetItems?: PanelPreset[];
  /** Optional dashboard control placed on the left side of the desktop footer. */
  footerLeading?: ReactNode;
  /** Sheet layout for phones/tablets: a preset chip grid over one finger-sized month. */
  touch?: boolean;
  /** Inside a sheet or modal, whose footer has the actions. */
  framed?: boolean;
}) {
  const t = useMessages();
  const active = !!from && !!to;
  const range = (() => {
    if (!from || !to) return null;
    try {
      return { start: parseDate(from), end: parseDate(to) };
    } catch {
      return null;
    }
  })();
  const setRange = (start: CalendarDate, end: CalendarDate) =>
    onChange({ from: start.toString(), to: end.toString() });
  const now = today(timeAxis?.displayZone() ?? getLocalTimeZone());
  const datePresets: { label: string; start: CalendarDate; end: CalendarDate }[] = [
    { label: t("list.dateToday"), start: now, end: now },
    { label: t("list.dateYesterday"), start: now.subtract({ days: 1 }), end: now.subtract({ days: 1 }) },
    { label: t("list.dateLast7"), start: now.subtract({ days: 6 }), end: now },
    { label: t("list.dateLast30"), start: now.subtract({ days: 29 }), end: now },
    { label: t("list.dateThisMonth"), start: startOfMonth(now), end: now },
    { label: t("list.dateThisYear"), start: startOfYear(now), end: now },
  ];
  const presets: PanelPreset[] =
    presetItems ??
    datePresets.map((p) => ({
      label: p.label,
      active: p.start.toString() === from && p.end.toString() === to,
      onSelect: () => {
        setRange(p.start, p.end);
        onClose();
      },
    }));
  // Touch: a preset chip grid over a single finger-sized month — the two-month row
  // simply doesn't fit a phone (and preset lists like the dashboard's can be long).
  if (touch) {
    return (
      <>
        <div className="grid grid-cols-2 gap-2 px-4 pt-3">
          {presets.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={p.onSelect}
              className={cn(
                "h-10 truncate rounded-field border px-2 text-xs font-medium transition-colors active:bg-accent",
                p.active
                  ? "border-primary/40 bg-primary/10 text-foreground"
                  : "border-input text-foreground"
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex justify-center">
          <RangeCalendar
            aria-label={ariaLabel}
            value={range}
            numberOfMonths={1}
            touch
            onChange={(v) => {
              if (v) setRange(v.start as CalendarDate, v.end as CalendarDate);
            }}
          />
        </div>
      </>
    );
  }

  return (
    <div className="flex flex-col sm:flex-row">
      <div className="flex flex-row gap-1 border-b p-2 sm:flex-col sm:border-b-0 sm:border-r">
        {presets.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={p.onSelect}
            className={cn(
              "whitespace-nowrap rounded-field px-2.5 py-1.5 text-left text-xs hover:bg-accent",
              p.active ? "bg-accent font-medium text-foreground" : "text-foreground"
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div>
        <RangeCalendar
          aria-label={ariaLabel}
          value={range}
          onChange={(v) => {
            if (v) setRange(v.start as CalendarDate, v.end as CalendarDate);
          }}
        />
        {!framed && (active || footerLeading) ? (
          <div className="flex min-h-12 items-center justify-between gap-4 border-t px-3 py-2">
            <div>{footerLeading}</div>
            {active ? (
              <button
                type="button"
                onClick={() => {
                  onChange({ from: "", to: "" });
                  onClose();
                }}
                className="rounded-field px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                {t("list.clear")}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const GRANULARITIES: TimeGranularity[] = ["minute", "hour", "day", "week", "month"];

function GranularitySelect({
  value,
  resolved,
  onChange,
}: {
  value: TimeGranularityMode;
  resolved: TimeGranularity;
  onChange: (value: TimeGranularityMode) => void;
}) {
  const t = useMessages();
  const unitLabel = (unit: TimeGranularity) => t(`timeRange.granularity.${unit}`);
  const autoLabel = t("timeRange.granularity.autoResolved", { value: unitLabel(resolved) });
  return (
    <div className="flex items-center gap-2">
      <span className="whitespace-nowrap text-xs text-muted-foreground">{t("timeRange.granularity.label")}</span>
      <Select value={value} onValueChange={(next) => onChange(next as TimeGranularityMode)}>
        <SelectTrigger className="h-8 w-[9.5rem] bg-background px-2 text-xs" aria-label={t("timeRange.granularity.label")}>
          {/* The label is given, not read from the option: on a phone the options mount only once opened. */}
          <SelectValue>{value === "auto" ? autoLabel : unitLabel(value)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="auto">{autoLabel}</SelectItem>
          {GRANULARITIES.map((unit) => (
            <SelectItem key={unit} value={unit}>{unitLabel(unit)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** A from/to bound the date-only calendar can display; a datetime bound (chart drag-zoom) can't. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/**
 * Turn a time range into the day-level selection the calendar can paint. Relative presets keep
 * their rolling semantics for data queries; this is only their visual calendar projection. An
 * inclusive calendar range needs one fewer subtraction, so "Last 7 days" shades exactly seven
 * cells ending today rather than eight.
 */
export function calendarRangeForTimeRange(
  range: TimeRange,
  currentDay: CalendarDate = today(timeAxis?.displayZone() ?? getLocalTimeZone())
): { from: string; to: string } | null {
  if (range.kind === "absolute") {
    return range.from && range.to && DATE_ONLY.test(range.from) && DATE_ONLY.test(range.to)
      ? { from: range.from, to: range.to }
      : null;
  }
  if (range.kind === "all") return null;

  const resolved = resolveRange(range, 0);
  const days = Math.max(1, Math.ceil((resolved.to - resolved.from) / DAY_MS));
  return {
    from: currentDay.subtract({ days: days - 1 }).toString(),
    to: currentDay.toString(),
  };
}

/**
 * The dashboard's shared time-range control: the same facet chip as the list toolbar's date
 * filter, whose popover lists the dashboard's configured rolling presets ("Last 24 hours" …
 * "All time") beside the range calendar for an absolute window. The chip always carries the
 * active window as its value badge, so the current range reads at a glance.
 */
export function TimeRangeFacet({
  label,
  presets,
  range,
  granularity,
  resolvedGranularity,
  onGranularity,
  onPreset,
  onAbsolute,
}: {
  label: string;
  presets: RangePreset[];
  range: TimeRange;
  granularity: TimeGranularityMode;
  resolvedGranularity: TimeGranularity;
  onGranularity: (value: TimeGranularityMode) => void;
  onPreset: (id: string) => void;
  onAbsolute: (from?: string, to?: string) => void;
}) {
  const t = useMessages();
  const locale = useAppLocale();
  const [open, setOpen] = useState(false);
  const abs = range.kind === "absolute" ? range : null;
  const dateOnly = !!abs && !!abs.from && !!abs.to && DATE_ONLY.test(abs.from) && DATE_ONLY.test(abs.to);
  const calendarRange = calendarRangeForTimeRange(range);
  const activePreset = abs ? undefined : presets.find((p) => sameRange(p.range, range));
  // The chip's value: the humanized preset, the picked window, or "Custom" for a datetime window
  // (drag-zoom). Null only when a persisted selection no longer matches the configured presets.
  const value = abs
    ? dateOnly
      ? `${fmtDay(abs.from!, locale)} – ${fmtDay(abs.to!, locale)}`
      : t("timeRange.custom")
    : activePreset
      ? presetLabel(activePreset, t)
      : null;
  const items: PanelPreset[] = presets.map((p) => ({
    label: presetLabel(p, t),
    active: p === activePreset,
    onSelect: () => {
      onPreset(p.id);
      setOpen(false);
    },
  }));
  return (
    <RangeFacet
      label={label}
      value={value}
      open={open}
      onOpenChange={setOpen}
      align="end"
      from={calendarRange?.from ?? ""}
      to={calendarRange?.to ?? ""}
      onChange={({ from, to }) => onAbsolute(from || undefined, to || undefined)}
      presetItems={items}
      footerLeading={
        <GranularitySelect value={granularity} resolved={resolvedGranularity} onChange={onGranularity} />
      }
    />
  );
}

/** A list's date-range filter: quick presets beside a range calendar, the panel the dashboard uses. */
export function DateRangeFacet({ label, from, to, onChange }: {
  label: string; from: string; to: string; onChange: (next: { from: string; to: string }) => void;
}) {
  const t = useMessages();
  const locale = useAppLocale();
  const [open, setOpen] = useState(false);
  return (
    <RangeFacet label={label} hint={t("list.filterHint", { label })} open={open} onOpenChange={setOpen}
      value={from && to ? `${fmtDay(from, locale)} – ${fmtDay(to, locale)}` : null}
      from={from} to={to} onChange={onChange} onClear={() => onChange({ from: "", to: "" })} />
  );
}

/** The chip and its panel, shared by both facets: two months in a popover or a tablet's modal, one on a phone. */
function RangeFacet({ label, hint, value, open, onOpenChange, align, from, to, onChange, presetItems, footerLeading, onClear }: {
  label: string;
  hint?: string;
  /** The picked window as the chip shows it; null while there is none. */
  value: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  align?: "start" | "end";
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  presetItems?: PanelPreset[];
  footerLeading?: ReactNode;
  /** Shows Clear in the sheet's footer; the desktop panel has its own. */
  onClear?: () => void;
}) {
  const overlay = useFacetOverlay();
  const framed = overlay !== "popover";
  return (
    <FacetShell icon={CalendarDays} label={label} hint={hint} open={open} onOpenChange={onOpenChange} align={align} className="w-auto p-0"
      wide panelClear onClear={value != null ? onClear : undefined} footerLeading={footerLeading}
      values={value != null ? <FacetValueBadge>{value}</FacetValueBadge> : null}>
      <DateRangePanel ariaLabel={label} from={from} to={to} onChange={onChange} onClose={() => onOpenChange(false)} presetItems={presetItems}
        touch={overlay === "sheet"} framed={framed} footerLeading={framed ? undefined : footerLeading} />
    </FacetShell>
  );
}
