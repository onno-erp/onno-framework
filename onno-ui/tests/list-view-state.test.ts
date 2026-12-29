import { describe, expect, it } from "vitest";
import type { ListColumn } from "@/components/lists/entity-list";
import {
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  isDefaultLayout,
  layoutColumns,
  layoutToState,
  moveColumn,
  moveVisibleColumn,
  parseListViewState,
  resizeColumn,
  resolveColumnLayout,
  toggleColumn,
  type ListViewState,
} from "@/lib/list-view-state";

const col = (field: string, width = ""): ListColumn => ({ columnName: field, fieldName: field, label: field.toUpperCase(), width });

// Layer 1: everything the server offers. Layer 2: the developer shows three, in their own order.
const available = [col("number"), col("date"), col("customer"), col("total", "120"), col("note")];
const developer = [col("number"), col("customer"), col("total", "120")];

const state = (columns: ListViewState["views"][number]["columns"]): ListViewState =>
  ({ version: 1, views: [{ id: "default", columns }] });

const keys = (cols: ListColumn[]) => cols.map((c) => c.fieldName);

describe("resolveColumnLayout", () => {
  it("without a state is the developer's default, other offered columns hidden at the end", () => {
    const layout = resolveColumnLayout(available, developer, null);
    expect(layout.map((i) => [i.key, i.visible])).toEqual([
      ["number", true], ["customer", true], ["total", true], ["date", false], ["note", false],
    ]);
    expect(keys(layoutColumns(layout, available, developer))).toEqual(["number", "customer", "total"]);
    expect(isDefaultLayout(layout, developer)).toBe(true);
  });

  it("applies the user's order, visibility and widths over the developer's", () => {
    const layout = resolveColumnLayout(available, developer, state([
      { field: "total", width: 200 }, { field: "note" }, { field: "number" }, { field: "customer", hidden: true },
    ]));
    const cols = layoutColumns(layout, available, developer);
    expect(keys(cols)).toEqual(["total", "note", "number"]);
    expect(cols[0].width).toBe("200");
    expect(cols[2].width).toBe("");
    expect(isDefaultLayout(layout, developer)).toBe(false);
  });

  it("drops a removed or renamed field and appends a field the developer added later", () => {
    const layout = resolveColumnLayout(available, developer, state([
      { field: "customerName", width: 300 }, { field: "number" },
    ]));
    // "customerName" (renamed to "customer") is gone; "customer" and "total" come back at the end.
    expect(keys(layoutColumns(layout, available, developer))).toEqual(["number", "customer", "total"]);
    expect(layout.some((i) => i.key === "customerName")).toBe(false);
  });

  it("keeps a developer-hidden but offered column hidden unless the user showed it", () => {
    const layout = resolveColumnLayout(available, developer, state([{ field: "number" }]));
    expect(layout.find((i) => i.key === "note")?.visible).toBe(false);
  });

  it("falls back to the default when the state would show nothing", () => {
    const layout = resolveColumnLayout(available, developer, state(
      available.map((c) => ({ field: c.fieldName!, hidden: true }))
    ));
    expect(keys(layoutColumns(layout, available, developer))).toEqual(["number", "customer", "total"]);
  });

  it("matches columns without a field name by column name", () => {
    const register = [{ columnName: "warehouse", label: "Warehouse", width: "" }, { columnName: "qty", label: "Qty", width: "" }];
    const layout = resolveColumnLayout(register, register, state([{ field: "qty", width: 90 }]));
    expect(layoutColumns(layout, register, register).map((c) => [c.columnName, c.width])).toEqual([["qty", "90"], ["warehouse", ""]]);
  });

  it("ignores views other than the default one", () => {
    const layout = resolveColumnLayout(available, developer,
      { version: 1, views: [{ id: "mine", columns: [{ field: "note" }] }] });
    expect(isDefaultLayout(layout, developer)).toBe(true);
  });
});

describe("parseListViewState", () => {
  it("rejects anything that is not a versioned object", () => {
    for (const raw of [null, undefined, "x", 1, [], {}, { version: 0 }, { version: "1" }, { version: 1.5 }]) {
      expect(parseListViewState(raw)).toBeNull();
    }
  });

  it("skips malformed entries, duplicates and unknown properties, and clamps widths", () => {
    const parsed = parseListViewState({
      version: 1, extra: true,
      views: [
        { id: "default", columns: [
          { field: "a", width: 5 }, { field: "a", width: 300 }, { field: "", width: 1 }, "junk",
          { field: "b", width: 99999, hidden: "yes", future: 1 }, { field: "c", width: -3, hidden: true },
        ] },
        { columns: [] },
      ],
    });
    expect(parsed).toEqual({ version: 1, views: [{ id: "default", columns: [
      { field: "a", width: MIN_COLUMN_WIDTH }, { field: "b", width: MAX_COLUMN_WIDTH }, { field: "c", hidden: true },
    ] }] });
  });

  it("reads a newer version's default view as far as it understands it", () => {
    expect(parseListViewState({ version: 2, views: [{ id: "default", columns: [{ field: "a" }] }] }))
      .toEqual({ version: 2, views: [{ id: "default", columns: [{ field: "a" }] }] });
  });
});

describe("layout operations", () => {
  const base = resolveColumnLayout(available, developer, null);

  it("serializes the whole layout and round-trips through parse", () => {
    const layout = resizeColumn(toggleColumn(base, "note", true), "number", 33);
    const saved = layoutToState(layout);
    expect(saved.views[0].columns).toEqual([
      { field: "number", width: MIN_COLUMN_WIDTH }, { field: "customer" }, { field: "total" },
      { field: "date", hidden: true }, { field: "note" },
    ]);
    expect(resolveColumnLayout(available, developer, parseListViewState(JSON.parse(JSON.stringify(saved))))).toEqual(layout);
  });

  it("clears a width back to the developer's", () => {
    const layout = resizeColumn(resizeColumn(base, "total", 300), "total", null);
    expect(layoutColumns(layout, available, developer).find((c) => c.fieldName === "total")?.width).toBe("120");
  });

  it("never hides the last visible column", () => {
    let layout = toggleColumn(base, "number", false);
    layout = toggleColumn(layout, "customer", false);
    layout = toggleColumn(layout, "total", false);
    expect(keys(layoutColumns(layout, available, developer))).toEqual(["total"]);
  });

  it("moves in the menu order and among visible columns", () => {
    expect(moveColumn(base, "note", 0).map((i) => i.key)).toEqual(["note", "number", "customer", "total", "date"]);
    expect(moveColumn(base, "missing", 0)).toEqual(base);
    expect(moveVisibleColumn(base, "total", "number").map((i) => i.key)).toEqual(["total", "number", "customer", "date", "note"]);
    expect(moveVisibleColumn(base, "number", null).map((i) => i.key)).toEqual(["customer", "total", "number", "date", "note"]);
    expect(moveVisibleColumn(base, "number", "number")).toEqual(base);
  });
});
