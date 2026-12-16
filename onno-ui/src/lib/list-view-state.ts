import type { ListColumn } from "../components/lists/entity-list";

/**
 * A user's saved list presentation (#625), layered over the developer's configuration:
 *
 * 1. the model's default: every column the server sent (already filtered by read access);
 * 2. the app's `list` customization: which of them show, in what order, at what width;
 * 3. the user's state: visible columns, their order and pixel widths.
 *
 * A later layer wins. The state names fields only, so it is pure presentation: a field it names that
 * the list no longer offers (removed, renamed, now unreadable) is dropped, and a field the developer
 * adds later appears at the end. The JSON is versioned and keeps `views[]` for named views later;
 * v1 reads and writes only the `"default"` view.
 */
export const LIST_VIEW_STATE_VERSION = 1;
export const DEFAULT_VIEW_ID = "default";

/** Narrowest and widest width a user may drag a column to, in pixels. */
export const MIN_COLUMN_WIDTH = 48;
export const MAX_COLUMN_WIDTH = 1600;

export type ListViewColumnState = { field: string; width?: number; hidden?: boolean };
export type ListViewDefinition = { id: string; columns: ListViewColumnState[] };
export type ListViewState = { version: number; views: ListViewDefinition[] };

/** One column as the user arranges it: shown or not, and the width they dragged it to (if any). */
export type ColumnLayoutItem = {
  key: string;
  label: string;
  visible: boolean;
  /** The user's width in pixels, or null for the developer's / automatic width. */
  width: number | null;
};

/** The stable key a column is saved under: its logical field name, else its column name. */
export function columnKey(column: Pick<ListColumn, "fieldName" | "columnName">): string {
  return column.fieldName || column.columnName;
}

/** A width clamped to the draggable range and rounded to whole pixels. */
export function clampColumnWidth(width: number): number {
  return Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width)));
}

/**
 * Read a stored state tolerantly: anything that is not a versioned object yields null (the
 * developer's default), malformed entries are skipped, unknown properties are ignored.
 */
export function parseListViewState(raw: unknown): ListViewState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const version = record.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return null;
  const views: ListViewDefinition[] = [];
  for (const view of Array.isArray(record.views) ? record.views : []) {
    if (!view || typeof view !== "object") continue;
    const { id, columns } = view as Record<string, unknown>;
    if (typeof id !== "string" || !id) continue;
    const seen = new Set<string>();
    const parsed: ListViewColumnState[] = [];
    for (const column of Array.isArray(columns) ? columns : []) {
      if (!column || typeof column !== "object") continue;
      const { field, width, hidden } = column as Record<string, unknown>;
      if (typeof field !== "string" || !field || seen.has(field)) continue;
      seen.add(field);
      const entry: ListViewColumnState = { field };
      if (typeof width === "number" && Number.isFinite(width) && width > 0) entry.width = clampColumnWidth(width);
      if (hidden === true) entry.hidden = true;
      parsed.push(entry);
    }
    views.push({ id, columns: parsed });
  }
  return { version, views };
}

/**
 * The columns in the order the user sees them in the "Columns" menu: the saved order first (fields
 * the list no longer offers dropped), then the developer's visible columns the state does not know,
 * then every other offered column, hidden. Without a state this is the developer's default.
 *
 * @param available every column the list may show (layer 1), in the server's order
 * @param developer the columns shown by default (layer 2), in order; a subset of `available`
 */
export function resolveColumnLayout(
  available: readonly ListColumn[],
  developer: readonly ListColumn[],
  state: ListViewState | null | undefined
): ColumnLayoutItem[] {
  const byKey = new Map<string, ListColumn>();
  for (const c of [...developer, ...available]) if (!byKey.has(columnKey(c))) byKey.set(columnKey(c), c);
  const shownByDefault = new Set(developer.map(columnKey));
  const saved = state?.views.find((v) => v.id === DEFAULT_VIEW_ID)?.columns ?? [];

  const layout: ColumnLayoutItem[] = [];
  const placed = new Set<string>();
  const place = (key: string, visible: boolean, width: number | null) => {
    const column = byKey.get(key);
    if (!column || placed.has(key)) return;
    placed.add(key);
    layout.push({ key, label: column.label, visible, width });
  };
  for (const entry of saved) place(entry.field, entry.hidden !== true, entry.width ?? null);
  for (const c of developer) place(columnKey(c), true, null);
  for (const c of available) place(columnKey(c), shownByDefault.has(columnKey(c)), null);

  // A state that hides everything (or names only vanished fields as visible) shows the default.
  if (layout.length && !layout.some((item) => item.visible)) {
    return layout.map((item) => ({ ...item, visible: shownByDefault.has(item.key) }));
  }
  return layout;
}

/** The visible columns in layout order, each carrying the user's width when they set one. */
export function layoutColumns(
  layout: readonly ColumnLayoutItem[],
  available: readonly ListColumn[],
  developer: readonly ListColumn[]
): ListColumn[] {
  const byKey = new Map<string, ListColumn>();
  for (const c of [...developer, ...available]) if (!byKey.has(columnKey(c))) byKey.set(columnKey(c), c);
  return layout.flatMap((item) => {
    const column = item.visible ? byKey.get(item.key) : undefined;
    if (!column) return [];
    return [item.width == null ? column : { ...column, width: String(item.width) }];
  });
}

/** The state to save for a layout: every column in order, with the user's widths and hidden flags. */
export function layoutToState(layout: readonly ColumnLayoutItem[]): ListViewState {
  return {
    version: LIST_VIEW_STATE_VERSION,
    views: [{
      id: DEFAULT_VIEW_ID,
      columns: layout.map((item) => {
        const entry: ListViewColumnState = { field: item.key };
        if (item.width != null) entry.width = item.width;
        if (!item.visible) entry.hidden = true;
        return entry;
      }),
    }],
  };
}

/** Set (or, with null, clear) the user's width of one column. */
export function resizeColumn(layout: readonly ColumnLayoutItem[], key: string, width: number | null): ColumnLayoutItem[] {
  return layout.map((item) => (item.key === key ? { ...item, width: width == null ? null : clampColumnWidth(width) } : item));
}

/** Show or hide one column; the last visible column cannot be hidden. */
export function toggleColumn(layout: readonly ColumnLayoutItem[], key: string, visible: boolean): ColumnLayoutItem[] {
  if (!visible && layout.filter((item) => item.visible).length <= 1 && layout.some((item) => item.key === key && item.visible)) {
    return [...layout];
  }
  return layout.map((item) => (item.key === key ? { ...item, visible } : item));
}

/** Move one column to a position in the full layout (the "Columns" menu order). */
export function moveColumn(layout: readonly ColumnLayoutItem[], key: string, toIndex: number): ColumnLayoutItem[] {
  const from = layout.findIndex((item) => item.key === key);
  if (from < 0) return [...layout];
  const next = [...layout];
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, toIndex)), 0, item);
  return next;
}

/**
 * Move a visible column before another visible column (header drag), or to the end of the visible
 * columns when `beforeKey` is null. Hidden columns keep their places relative to each other.
 */
export function moveVisibleColumn(layout: readonly ColumnLayoutItem[], key: string, beforeKey: string | null): ColumnLayoutItem[] {
  if (key === beforeKey) return [...layout];
  const without = layout.filter((item) => item.key !== key);
  const item = layout.find((i) => i.key === key);
  if (!item) return [...layout];
  let index: number;
  if (beforeKey == null) {
    const lastVisible = without.map((i) => i.visible).lastIndexOf(true);
    index = lastVisible + 1;
  } else {
    index = without.findIndex((i) => i.key === beforeKey);
    if (index < 0) return [...layout];
  }
  without.splice(index, 0, item);
  return without;
}

/** True when the layout is exactly what the developer configured (nothing worth saving). */
export function isDefaultLayout(layout: readonly ColumnLayoutItem[], developer: readonly ListColumn[]): boolean {
  const visible = layout.filter((item) => item.visible);
  return visible.length === developer.length
    && visible.every((item, i) => item.key === columnKey(developer[i]) && item.width == null);
}

const VIEW_KEY = /^[A-Za-z0-9][A-Za-z0-9/_.:-]{0,199}$/;

/**
 * Whether a view key is one the server stores (the same rule as its endpoint): letters, digits and
 * `/ _ . : -`, at most 200 characters, starting with a letter or digit, without empty, `.` or `..`
 * segments. A list with an invalid key keeps its state for the session only.
 */
export function isValidViewKey(key: string | null | undefined): key is string {
  if (!key || !VIEW_KEY.test(key) || key.endsWith("/")) return false;
  return key.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}
