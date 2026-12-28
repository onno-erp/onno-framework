import { Fragment, memo, type ReactNode } from "react";
import { useMessages } from "../../providers/messages-provider";
import { isImageInput } from "../../lib/cell-format";
import type { PresenceViewer } from "../../lib/api";
import type { EntityRecord } from "../../lib/types";
import { PresenceAvatars } from "../collaboration/presence-avatars";
import { cn, enumDotStyle } from "../../lib/utils";
import { isRestrictedRef } from "../fields/restricted-ref";
import { displayCellValue, ListCell, rawCellValue, responseKey, StatusLabel, type ListColumn } from "./entity-list";

/** Height of a phone's two-line list row; the virtual window counts in it as a table counts in `ROW_H`. */
export const PHONE_ROW_H = 64;

/** Where each of a list's columns goes on a phone, where a record is two lines instead of a table row. */
export type PhoneRowLayout = {
  media?: ListColumn;
  title?: ListColumn;
  amount?: ListColumn;
  status?: ListColumn;
  /** The second line, in column order. */
  details: ListColumn[];
};

const isCode = (c: ListColumn) => ["_number", "_code", "number", "code"].includes(c.columnName);
const isPosted = (c: ListColumn) => c.columnName === "_posted" || responseKey(c) === "posted";
const isMoney = (c: ListColumn) => !!c.format && typeof c.format === "object" && "money" in c.format;

/**
 * Lay the list's own columns out as a phone row: the first image leads, the first descriptive text or
 * reference is the title, the amount and the status stand at the right edge, the rest is the second line.
 */
export function phoneRowLayout(columns: ListColumn[]): PhoneRowLayout {
  const media = columns.find((c) => isImageInput(c.input));
  const rest = columns.filter((c) => !isImageInput(c.input));
  const numbers = rest.filter((c) => c.type === "number" && !isCode(c));
  const amount = rest.find(isMoney) ?? (numbers.length === 1 ? numbers[0] : undefined);
  const status = rest.find((c) => c.type === "enum") ?? rest.find(isPosted);
  const open = rest.filter((c) => c !== amount && c !== status);
  const title = open.find((c) => (c.type === "text" || c.type === "ref" || !c.type) && !isCode(c) && c.input !== "color" && !isPosted(c))
    ?? open.find(isCode) ?? open[0];
  return { media, title, amount, status, details: open.filter((c) => c !== title) };
}

const ownCell = (row: EntityRecord, col: ListColumn) =>
  !!col.render || isRestrictedRef(row, responseKey(col)) || isRestrictedRef(row, col.columnName);

/** One value as running text; an app's own renderer, a colour and a withheld reference keep their cell. */
function Value({ row, col }: { row: EntityRecord; col: ListColumn }) {
  const t = useMessages();
  if (ownCell(row, col) || col.input === "color")
    return <ListCell row={row} col={col} />;
  return <>{displayCellValue(rawCellValue(row, col, t), col)}</>;
}

function detail(row: EntityRecord, col: ListColumn, raw: string): ReactNode {
  // A cell of its own may be a block (a colour, an app's markup): inline, it stays on the line.
  if (ownCell(row, col) || (col.input === "color" && raw !== ""))
    return <span className={cn("inline-flex max-w-full items-center align-bottom", !ownCell(row, col) && "[&_span]:text-inherit")}><Value row={row} col={col} /></span>;
  if (col.type === "boolean" && !isPosted(col)) return raw === "true" ? col.label : null;
  if (raw === "") return null;
  // A bare number says nothing without its column's header.
  return col.type === "number" && !isCode(col) ? <>{col.label} <Value row={row} col={col} /></> : <Value row={row} col={col} />;
}

/** The contents of a phone row. Memoized like {@link ListCell}: the selection and the window redraw none of it. */
export const PhoneRowCells = memo(function PhoneRowCells({ row, layout, viewers }: {
  row: EntityRecord; layout: PhoneRowLayout;
  /** Who else has the record open. */
  viewers?: PresenceViewer[];
}) {
  const t = useMessages();
  const { media, title, amount, status } = layout;
  const details = layout.details
    .map((col) => ({ col, node: detail(row, col, rawCellValue(row, col, t)) }))
    .filter(({ node }) => node != null);
  const statusText = status ? displayCellValue(rawCellValue(row, status, t), status) : "";
  const showStatus = !!status && (statusText !== "" || ownCell(row, status));
  const dot = status && enumDotStyle((row[`${responseKey(status)}Color`] ?? row[`${status.columnName}_color`]) as string | undefined);
  const hasTitle = title && (ownCell(row, title) || rawCellValue(row, title, t) !== "");
  return (
    <>
      {media ? <span className="flex w-9 shrink-0 justify-center [&_img]:size-9"><ListCell row={row} col={media} /></span> : null}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-3">
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <span className="truncate text-base font-medium text-foreground">
              {hasTitle ? <Value row={row} col={title} /> : "—"}
            </span>
            {viewers ? <PresenceAvatars viewers={viewers} size={16} max={3} overlap /> : null}
          </span>
          {amount ? <span className="shrink-0 text-base tabular-nums text-foreground"><Value row={row} col={amount} /></span> : null}
        </span>
        {details.length || showStatus ? (
          <span className="mt-0.5 flex items-center gap-3 text-sm text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">
              {details.map(({ col, node }, i) => <Fragment key={col.columnName}>{i ? " · " : null}{node}</Fragment>)}
            </span>
            {showStatus ? (
              <span className="max-w-[45%] shrink-0">
                {ownCell(row, status) ? <ListCell row={row} col={status} />
                  : dot ? <StatusLabel dot={dot} className="text-muted-foreground">{statusText}</StatusLabel>
                  : <span className="block truncate">{statusText}</span>}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
    </>
  );
});

/** Loading placeholders with the rows' own height, so nothing moves when the records arrive. */
export function PhoneRowSkeleton({ count, media }: { count: number; media: boolean }) {
  return <>{Array.from({ length: count }, (_, i) => (
    <div key={i} className="flex items-center gap-3 border-b border-border/50 px-4" style={{ height: PHONE_ROW_H }}>
      {media ? <span className="size-9 shrink-0 rounded-full bg-accent" /> : null}
      <span className="flex flex-1 flex-col gap-2">
        <span className="h-3.5 rounded bg-accent" style={{ width: `${40 + (i * 17) % 25}%` }} />
        <span className="h-3 rounded bg-accent/60" style={{ width: `${50 + (i * 23) % 30}%` }} />
      </span>
    </div>
  ))}</>;
}
