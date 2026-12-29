import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { useMessages } from "../../providers/messages-provider";
import { useViewport } from "../../lib/viewport";
import { openRoute } from "../../lib/navigation";
import { cn } from "../../lib/utils";
import { EmptyState, ErrorState, LoadingState, type QueryLike } from "../ui/blocks";
import { RouteLink } from "../pages/route-link";

export interface DataColumn<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** `end` for figures: right-aligned with tabular digits. */
  align?: "start" | "end";
  /** Fixed width in pixels; the other columns share the rest. */
  width?: number;
  /**
   * Its place in a phone row: `title` (first line), `status` (right edge), `detail` (labelled under
   * the title, the default) or `hidden`. The first column is the title unless another claims it.
   */
  phone?: "title" | "status" | "detail" | "hidden";
}

export interface DataTableProps<T> {
  columns: readonly DataColumn<T>[];
  /** The rows, or the query that reads them (then loading, error and retry are handled). */
  rows: readonly T[] | QueryLike<readonly T[]>;
  rowKey: (row: T) => string;
  /** Where a row leads: an app path or `onno://` link. */
  rowTo?: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** What an empty table says; pass an `EmptyState` with the next step where there is one. */
  empty?: ReactNode;
  /** Splits the rows under headings, in the order they come. */
  groupBy?: (row: T) => string;
  /** A total under the columns, by column key. */
  footer?: Partial<Record<string, ReactNode>>;
  className?: string;
}

/**
 * Tabular data the page already has (a report, a computed feed): a table on desktop, stacked rows on
 * phones. An entity's records are `EntityList`, which adds sorting, filters and paging.
 */
export function DataTable<T>({ columns, rows: source, rowKey, rowTo, onRowClick, empty, groupBy, footer, className }: DataTableProps<T>) {
  const t = useMessages();
  const phone = useViewport() === "mobile";
  const query = "data" in source ? source : null;
  const rows = query ? query.data : (source as readonly T[]);
  if (!rows && query?.error) return <ErrorState error={query.error} onRetry={query.refetch ? () => void query.refetch!() : undefined} />;
  if (!rows && phone) return <LoadingState />;
  if (rows && !rows.length) return <>{empty ?? <EmptyState title={t("empty.noRecords")} />}</>;

  const groups: { name: string | null; rows: T[] }[] = [];
  for (const row of rows ?? []) {
    const name = groupBy ? groupBy(row) : null;
    const last = groups[groups.length - 1];
    if (last && last.name === name) last.rows.push(row);
    else groups.push({ name, rows: [row] });
  }
  const clickable = !!(rowTo || onRowClick);
  const open = (row: T, newTab = false) => {
    if (rowTo) { if (newTab) openRoute(rowTo(row), { newWorkspaceTab: true }); else openRoute(rowTo(row)); }
    else onRowClick?.(row);
  };

  if (phone) {
    const titleKey = (columns.find((c) => c.phone === "title") ?? columns[0]).key;
    const details = columns.filter((c) => c.key !== titleKey && (c.phone ?? "detail") === "detail");
    const status = columns.filter((c) => c.key !== titleKey && c.phone === "status");
    const title = columns.find((c) => c.key === titleKey)!;
    const totals = columns.filter((c) => footer?.[c.key] != null);
    return (
      <div className={cn("w-full", className)}>
        {groups.map((group, g) => (
          <div key={g}>
            {group.name != null ? <h3 className="border-t border-border bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground">{group.name}</h3> : null}
            <ul className="divide-y divide-border border-t border-border">
              {group.rows.map((row) => {
                const body = (
                  <>
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0 text-base font-medium text-foreground">{title.cell(row)}</span>
                      {status.map((c) => <span key={c.key} className="shrink-0">{c.cell(row)}</span>)}
                    </span>
                    {details.length ? (
                      <span className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5">
                        {details.map((c) => (
                          <span key={c.key} className="min-w-0 text-sm text-foreground">
                            <span className="block text-xs text-muted-foreground">{c.header}</span>{c.cell(row)}
                          </span>
                        ))}
                      </span>
                    ) : null}
                  </>
                );
                const cls = "block w-full px-4 py-3 text-left";
                return (
                  <li key={rowKey(row)}>
                    {rowTo ? <RouteLink to={rowTo(row)} className={cn(cls, "active:bg-accent")}>{body}</RouteLink>
                      : onRowClick ? <button type="button" className={cn(cls, "active:bg-accent")} onClick={() => onRowClick(row)}>{body}</button>
                        : <div className={cls}>{body}</div>}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {totals.length ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-border bg-muted/50 px-4 py-3">
            {totals.map((c) => <div key={c.key}><dt className="text-xs text-muted-foreground">{c.header}</dt><dd className="text-sm font-medium tabular-nums">{footer![c.key]}</dd></div>)}
          </dl>
        ) : null}
      </div>
    );
  }

  // A link or button inside a cell keeps its own click.
  const ownClick = (event: MouseEvent) => !!(event.target as HTMLElement).closest("a,button,input,textarea,select,label,[role=button]");
  const onRow = (row: T) => (event: MouseEvent) => { if (!ownClick(event)) open(row, event.metaKey || event.ctrlKey); };
  // A middle press opens a new workspace tab, as in an entity list.
  const onAux = (row: T) => (event: MouseEvent) => {
    if (event.button !== 1 || ownClick(event)) return;
    event.preventDefault();
    open(row, true);
  };
  const onKey = (row: T) => (event: KeyboardEvent) => {
    if ((event.key !== "Enter" && event.key !== " ") || event.target !== event.currentTarget) return;
    event.preventDefault();
    open(row, event.metaKey || event.ctrlKey);
  };
  // Rows as tall as an entity list's, with the same lines and hover. One long text wraps and does not
  // push the other columns out.
  const cell = "h-10 max-w-[28rem] break-words px-3 py-2 align-middle first:pl-4 last:pr-4";
  return (
    <div className={cn("w-full overflow-x-auto", className)}>
      {rows ? null : <span role="status" className="sr-only">{t("loading.generic")}</span>}
      <table aria-busy={!rows || undefined} className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border">
            {columns.map((c) => (
              <th key={c.key} scope="col" style={c.width ? { width: c.width } : undefined}
                className={cn("whitespace-nowrap px-3 py-2 text-xs font-medium text-muted-foreground first:pl-4 last:pr-4", c.align === "end" ? "text-right" : "text-left")}>{c.header}</th>
            ))}
          </tr>
        </thead>
        {rows ? null : (
          <tbody aria-hidden="true">
            {Array.from({ length: 5 }, (_, i) => (
              <tr key={i} className="border-b border-border/50 last:border-b-0">
                {columns.map((c) => <td key={c.key} className={cell}><span className={cn("block h-3.5 w-2/3 rounded bg-accent", c.align === "end" && "ml-auto")} /></td>)}
              </tr>
            ))}
          </tbody>
        )}
        {groups.map((group, g) => (
          <tbody key={g}>
            {group.name != null ? (
              <tr className={cn("border-b border-border bg-muted/40", g > 0 && "border-t")}><th scope="rowgroup" colSpan={columns.length} className="px-4 py-1.5 text-left text-xs font-medium text-foreground">{group.name}</th></tr>
            ) : null}
            {group.rows.map((row) => (
              <tr key={rowKey(row)} tabIndex={clickable ? 0 : undefined} onClick={clickable ? onRow(row) : undefined} onAuxClick={rowTo ? onAux(row) : undefined} onKeyDown={clickable ? onKey(row) : undefined}
                className={cn("border-b border-border/50 last:border-b-0", clickable && "cursor-pointer outline-none hover:bg-foreground/[0.045] focus-visible:bg-foreground/[0.045] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring")}>
                {columns.map((c) => <td key={c.key} className={cn(cell, c.align === "end" && "text-right tabular-nums")}>{c.cell(row)}</td>)}
              </tr>
            ))}
          </tbody>
        ))}
        {footer && rows ? (
          <tfoot><tr className="border-t border-border bg-muted/50 font-medium">
            {columns.map((c) => <td key={c.key} className={cn(cell, c.align === "end" && "text-right tabular-nums")}>{footer[c.key]}</td>)}
          </tr></tfoot>
        ) : null}
      </table>
    </div>
  );
}
