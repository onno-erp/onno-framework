import { cloneElement, isValidElement, useContext, useId, type ComponentType, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { ChevronRight, CircleAlert, CircleCheck, Info, Inbox, RotateCw, TriangleAlert } from "lucide-react";
import { useMessages } from "../../providers/messages-provider";
import { SectionVariantContext, type SectionVariant } from "../../lib/section-variant";
import { StatRowContext } from "../../lib/stat-row";
import { cn } from "../../lib/utils";
import { RouteLink } from "../pages/route-link";
import { Button } from "./button";

/**
 * The surfaces and states a page is made of, with their look already decided: spacing, type scale,
 * radius, tones, loading/empty/error states and the phone layout. A page supplies content only.
 */

type IconType = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

/** What a status means; the theme decides its colour. */
export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

const SOFT: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  info: "bg-[hsl(var(--info-text)/0.1)] text-info-text",
  success: "bg-success/10 text-success-text",
  warning: "bg-warning/15 text-warning-text",
  danger: "bg-destructive/10 text-destructive-text",
};

const SOLID: Record<Tone, string> = {
  neutral: "bg-muted-foreground/40",
  info: "bg-[hsl(var(--chart-1))]",
  success: "bg-success-solid",
  warning: "bg-warning-solid",
  danger: "bg-destructive",
};

export interface SectionProps {
  title?: ReactNode;
  /** One line under the title, only when the title is not enough. */
  description?: ReactNode;
  /** Right edge of the header: a link, a button, a `Segmented`. */
  actions?: ReactNode;
  /** Content runs to the edges: for `DataTable`, `ItemList` and charts that own their padding. */
  flush?: boolean;
  /** `card` (default) draws a bordered card; `plain` is a title over a hairline, for a stacked outlet such as a record's aside (the default there). */
  variant?: SectionVariant;
  children?: ReactNode;
  className?: string;
}

/** A titled block of a page: an island, or a plain one inside a surface. Do not nest sections. */
export function Section({ title, description, actions, flush, variant, children, className }: SectionProps) {
  const id = useId();
  const inherited = useContext(SectionVariantContext);
  const plain = (variant ?? inherited) === "plain";
  const header = title != null || actions != null;
  return (
    <section aria-labelledby={title != null ? id : undefined}
      className={cn("min-w-0", !plain && "overflow-hidden rounded-panel border border-border bg-card text-card-foreground", className)}>
      {header ? (
        <header className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-2", plain ? "min-h-8 border-b border-border pb-1.5" : cn("px-4 pt-3.5", flush ? "pb-3" : "pb-0"))}>
          <div className="min-w-0">
            {title != null ? <h2 id={id} className={cn("font-medium", plain ? "text-xs text-muted-foreground" : "text-base text-foreground")}>{title}</h2> : null}
            {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={plain ? (header && !flush ? "pt-3" : undefined) : flush ? (header ? undefined : "-mt-px") : "p-4"}>{children}</div>
    </section>
  );
}

/** The page's headline figures (`Stat`s): equal tiles in one row, two per row on phones. */
export function StatRow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <StatRowContext.Provider value>
      <div className={cn("grid w-full grid-cols-2 gap-2 md:auto-cols-fr md:grid-flow-col md:grid-cols-none md:gap-3 [&>*]:h-full [&>*]:min-w-0", className)}>{children}</div>
    </StatRowContext.Provider>
  );
}

export interface FieldProps {
  label: string;
  hint?: ReactNode;
  /** Shown in place of the hint, and marks the control invalid. */
  error?: ReactNode;
  required?: boolean;
  /** Exactly one control: `Input`, `Textarea`, `SelectField`, `DatePicker`, `RefSelect`, … */
  children: ReactElement;
  className?: string;
}

/** A labelled control with its hint or error, wired for assistive technology. */
export function Field({ label, hint, error, required, children, className }: FieldProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const noteId = `${id}-note`;
  const note = error ?? hint;
  const own = (isValidElement(children) ? children.props : {}) as Record<string, unknown>;
  const controlId = (own.id as string | undefined) ?? id;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label id={labelId} htmlFor={controlId} className="break-words text-sm font-medium leading-tight">
        {label}{required ? <span aria-hidden="true" className="ml-1 text-destructive">*</span> : null}
      </label>
      {cloneElement(children as ReactElement<Record<string, unknown>>, {
        id: controlId,
        "aria-labelledby": own["aria-labelledby"] ?? labelId,
        ...(note ? { "aria-describedby": noteId } : {}),
        ...(error ? { "aria-invalid": true } : {}),
        ...(required ? { "aria-required": true } : {}),
      })}
      {note ? <p id={noteId} className={cn("text-xs", error ? "text-destructive-text" : "text-muted-foreground")}>{note}</p> : null}
    </div>
  );
}

/** Fields side by side where there is room, one column on phones. */
export function FieldGrid({ columns = 2, children, className }: { columns?: 2 | 3; children: ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-1 gap-4", columns === 3 ? "md:grid-cols-3" : "md:grid-cols-2", className)}>{children}</div>;
}

/** Nothing to show, and what to do about it. */
export function EmptyState({ title, description, icon: Icon = Inbox, action, className }: {
  title: string; description?: ReactNode; icon?: IconType; action?: ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-10 text-center", className)}>
      <span className="mb-3 grid size-10 place-items-center rounded-field bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <p className="text-base font-medium text-foreground">{title}</p>
      {description ? <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/** Placeholder rows while a read is on its way. */
export function LoadingState({ rows = 4, className }: { rows?: number; className?: string }) {
  const t = useMessages();
  return (
    <div role="status" aria-busy="true" aria-label={t("loading.generic")} className={cn("flex flex-col gap-3 p-4", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex animate-pulse items-center gap-3 motion-reduce:animate-none">
          <div className="size-8 shrink-0 rounded-field bg-muted" />
          <div className="flex flex-1 flex-col gap-1.5">
            <div className="h-3 rounded-field bg-muted" style={{ width: `${70 - (i % 3) * 14}%` }} />
            <div className="h-2.5 rounded-field bg-muted" style={{ width: `${42 - (i % 2) * 12}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A failed read in its own space, with a way to try again. */
export function ErrorState({ error, onRetry, className }: { error?: unknown; onRetry?: () => void; className?: string }) {
  const t = useMessages();
  const detail = typeof error === "string" ? error : error instanceof Error ? error.message : null;
  return (
    <div role="alert" className={cn("flex flex-col items-center justify-center px-6 py-10 text-center", className)}>
      <span className="mb-3 grid size-10 place-items-center rounded-field bg-destructive/10 text-destructive-text">
        <CircleAlert className="size-5" aria-hidden="true" />
      </span>
      <p className="text-base font-medium text-foreground">{t("widget.loadError")}</p>
      {detail ? <p className="mt-1 max-w-sm text-sm text-muted-foreground">{detail}</p> : null}
      {onRetry ? <Button variant="outline" size="sm" className="mt-4" tooltip={false} onClick={onRetry}><RotateCw />{t("error.retry")}</Button> : null}
    </div>
  );
}

/** The part of a query {@link QueryState} reads: any `useRecords`/`useQuery` result fits. */
export interface QueryLike<T> { data: T | undefined; error?: unknown; refetch?: () => unknown }

/**
 * A read's four states in one place: skeleton, error with retry, `empty` for an empty list, else
 * the children with the data. Stale data stays on screen while a refetch fails or runs.
 */
export function QueryState<T>({ query, empty, rows, children }: {
  query: QueryLike<T>; empty?: ReactNode; rows?: number; children: (data: T) => ReactNode;
}) {
  if (query.data === undefined) {
    return query.error ? <ErrorState error={query.error} onRetry={query.refetch ? () => void query.refetch!() : undefined} /> : <LoadingState rows={rows} />;
  }
  if (empty !== undefined && Array.isArray(query.data) && query.data.length === 0) return <>{empty}</>;
  return <>{children(query.data)}</>;
}

const NOTICE_ICON: Record<Tone, IconType> = {
  neutral: Info, info: Info, success: CircleCheck, warning: TriangleAlert, danger: CircleAlert,
};

/** A message that belongs to the content around it; a passing confirmation is a `toast`. */
export function Notice({ tone = "info", title, children, action, className }: {
  tone?: Tone; title?: string; children?: ReactNode; action?: ReactNode; className?: string;
}) {
  const Icon = NOTICE_ICON[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("flex items-start gap-2.5 rounded-field px-3 py-2.5 text-sm", SOFT[tone], className)}>
      <Icon className="mt-px size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {title ? <p className="font-medium">{title}</p> : null}
        {children ? <div className="text-foreground">{children}</div> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export interface MeterSegment {
  value: number;
  label: string;
  /** What the part means (done, late). */
  tone?: Tone;
  /** Which category it is, when parts are kinds rather than states (a department, a product). */
  series?: number;
}

/**
 * The colour of a category: the same number gives the same colour in a `Meter`, a `Chart` and the
 * page's own drawings. Numbers past the palette repeat it.
 */
export function seriesColor(series: number, alpha?: number): string {
  const slot = ((Math.max(1, Math.trunc(series)) - 1) % 8) + 1;
  return alpha === undefined ? `hsl(var(--chart-${slot}))` : `hsl(var(--chart-${slot}) / ${alpha})`;
}

export interface Figure { label: string; value: ReactNode; note?: ReactNode; tone?: Tone }

const FIGURE_TONE: Record<Tone, string> = {
  neutral: "text-foreground", info: "text-info-text", success: "text-success-text", warning: "text-warning-text", danger: "text-destructive-text",
};

/** Key figures of one thing in a strip, without a box each. A page's own headline is `StatRow`. */
export function Figures({ items, className }: { items: readonly Figure[]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-2 gap-x-6 gap-y-4 md:auto-cols-fr md:grid-flow-col md:grid-cols-none", className)}>
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="truncate text-xs text-muted-foreground">{item.label}</dt>
          <dd>
            <span className={cn("mt-1 block text-2xl font-medium tabular-nums md:truncate", FIGURE_TONE[item.tone ?? "neutral"])}>{item.value}</span>
            {item.note ? <span className="mt-0.5 block text-xs text-muted-foreground">{item.note}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Where a record is in its life: the steps passed, the current one and what is left. */
export function Steps({ steps, current, label, className }: {
  steps: readonly { value: string; label: string }[];
  /** The current step's `value`. */
  current: string;
  /** Accessible name of the whole line. */
  label?: string;
  className?: string;
}) {
  const at = steps.findIndex((s) => s.value === current);
  return (
    <ol aria-label={label} className={cn("flex w-full min-w-0 gap-1.5", className)}>
      {steps.map((step, i) => (
        <li key={step.value} aria-current={i === at ? "step" : undefined} className={cn("min-w-0 flex-1", i === at && "max-md:flex-[3]")}>
          <span aria-hidden="true" className={cn("block h-1 rounded-pill", i <= at ? "bg-primary" : "bg-muted")} />
          <span title={step.label} className={cn("mt-1.5 block truncate text-xs", i === at ? "font-medium text-foreground" : "text-muted-foreground max-md:sr-only")}>{step.label}</span>
        </li>
      ))}
    </ol>
  );
}

export interface TabItem<T extends string> { value: T; label: string; count?: number }

/** Views of one page, under its header (`Page tabs`). A switch inside a toolbar is `Segmented`. */
export function Tabs<T extends string>({ value, onChange, items, className }: {
  value: T; onChange: (value: T) => void; items: readonly TabItem<T>[]; className?: string;
}) {
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (items.findIndex((i) => i.value === value) + step + items.length) % items.length;
    onChange(items[next].value);
    event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus();
  };
  return (
    <div role="tablist" onKeyDown={move} className={cn("flex w-full gap-5 overflow-x-auto border-b border-border [scrollbar-width:none]", className)}>
      {items.map((item) => {
        const on = item.value === value;
        return (
          <button key={item.value} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} onClick={() => onChange(item.value)}
            className={cn("-mb-px flex shrink-0 items-center gap-1.5 rounded-t-field border-b-2 pb-2.5 pt-1 text-base font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              on ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {item.label}
            {item.count !== undefined ? <span className="text-xs tabular-nums text-muted-foreground">{item.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Parts of a capacity (seats taken, budget spent): a stacked bar, with an optional legend. */
export function Meter({ segments, total, legend, format = String, label, className }: {
  segments: MeterSegment[];
  /** The full capacity; what the segments leave over stays empty. */
  total: number;
  legend?: boolean;
  /** How the legend writes a value (money, hours). */
  format?: (value: number) => string;
  /** Accessible name; by default it lists the segments. */
  label?: string;
  className?: string;
}) {
  const sum = segments.reduce((acc, s) => acc + Math.max(0, s.value), 0);
  const whole = Math.max(total, sum, 1);
  return (
    <div className={cn("flex w-full min-w-0 flex-col gap-2", className)}>
      <div role="img" aria-label={label ?? `${segments.map((s) => `${s.label}: ${format(s.value)}`).join(", ")} / ${format(total)}`}
        className="flex h-1.5 w-full gap-px overflow-hidden rounded-pill bg-muted">
        {segments.map((s) => s.value > 0 ? (
          <div key={s.label} className={cn("h-full transition-[width] duration-300 motion-reduce:transition-none", s.series === undefined && SOLID[s.tone ?? "info"])}
            style={{ width: `${(s.value / whole) * 100}%`, ...(s.series === undefined ? {} : { background: seriesColor(s.series) }) }} />
        ) : null)}
      </div>
      {legend ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {segments.map((s) => (
            <li key={s.label} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={cn("size-2 rounded-pill", s.series === undefined && SOLID[s.tone ?? "info"])} style={s.series === undefined ? undefined : { background: seriesColor(s.series) }} />
              {s.label}<span className="font-medium tabular-nums text-foreground">{format(s.value)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Read-only label/value pairs of a record. An absent value shows as a dash. */
export function Facts({ items, columns = 2, className }: {
  items: { label: string; value: ReactNode }[]; columns?: 1 | 2 | 3 | 4; className?: string;
}) {
  const grid = { 1: "", 2: "md:grid-cols-2", 3: "md:grid-cols-3", 4: "md:grid-cols-4" }[columns];
  return (
    <dl className={cn("grid gap-x-6 gap-y-3.5", columns === 1 ? "grid-cols-1" : "grid-cols-2", grid, className)}>
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd className="mt-0.5 break-words text-base text-foreground">{item.value === null || item.value === undefined || item.value === "" ? "—" : item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Rows of a short list inside a `Section flush`; a long or sortable one is `DataTable`. */
export function ItemList({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn("divide-y divide-border border-t border-border first:border-t-0", className)}>{children}</ul>;
}

/** One row of an {@link ItemList}: what it is, one supporting line, and its status or figure. */
export function Item({ title, description, icon: Icon, tone = "neutral", leading, trailing, to, onSelect }: {
  title: ReactNode;
  description?: ReactNode;
  icon?: IconType;
  /** Tints the icon well. */
  tone?: Tone;
  /** Instead of `icon`: a count, a date, an avatar. */
  leading?: ReactNode;
  trailing?: ReactNode;
  /** Where the row leads: an app path or `onno://` link. */
  to?: string;
  onSelect?: () => void;
}) {
  const well = leading ?? (Icon ? <Icon className="size-4" aria-hidden="true" /> : null);
  const body = (
    <>
      {well != null ? <span className={cn("grid h-9 min-w-9 shrink-0 place-items-center rounded-field px-1.5 text-sm font-medium tabular-nums", SOFT[tone])}>{well}</span> : null}
      {/* A long status drops under the text when the row is narrow, before it would crush the title. */}
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="min-w-0 flex-1 basis-44">
          <span className="block truncate text-base font-medium text-foreground">{title}</span>
          {description ? <span className="mt-0.5 block truncate text-xs text-muted-foreground">{description}</span> : null}
        </span>
        {trailing != null ? <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{trailing}</span> : null}
      </span>
      {to || onSelect ? <ChevronRight className="size-4 shrink-0 text-tertiary" aria-hidden="true" /> : null}
    </>
  );
  const row = "flex w-full min-w-0 items-center gap-3 px-4 py-3 text-left";
  const live = "outline-none transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  return (
    <li>
      {to ? <RouteLink to={to} className={cn(row, live)}>{body}</RouteLink>
        : onSelect ? <button type="button" onClick={onSelect} className={cn(row, live)}>{body}</button>
          : <div className={row}>{body}</div>}
    </li>
  );
}
