import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { TabularSectionEditor } from "@/components/entities/record-form";
import { cellFromText, lineColumn, parseClipboardCells } from "@/components/entities/line-grid";
import { openRoute } from "@/lib/navigation";
import { publishDisplayTimeZone } from "@/lib/time-zone";
import type { AttributeMeta, EntityRecord, TabularSectionMeta } from "@/lib/types";

vi.mock("@/lib/navigation", async (original) => ({ ...await original<typeof import("@/lib/navigation")>(), openRoute: vi.fn() }));

afterEach(cleanup);
const attribute = (fieldName: string, extra = {}) => ({
  fieldName, displayName: fieldName, javaType: "String", length: 100, ...extra,
}) as AttributeMeta;
const section: TabularSectionMeta = {
  name: "items", tableName: "items", attributes: [attribute("product"), attribute("quantity", { javaType: "Integer" })],
};
function Editor({ initial = [], meta = section, readOnly = false }: {
  initial?: EntityRecord[]; meta?: TabularSectionMeta; readOnly?: boolean;
}) {
  const [rows, setRows] = useState(initial);
  return <><TabularSectionEditor section={meta} rows={rows} readOnly={readOnly} onRows={setRows}
    onCell={(index, field, value) => setRows(rows.map((row, i) => i === index ? { ...row, [field]: value } : row))} />
    <output data-testid="rows">{JSON.stringify(rows)}</output></>;
}
const field = (row: number, name: string) => within(screen.getByRole("group", { name: `Row ${row}: ${name}` }))
  .getByRole(name === "quantity" ? "spinbutton" : "textbox");

describe("Tabular section editing", () => {
  it("focuses added rows and continues through scalar cells with Enter, preserving edits", () => {
    render(<Editor />);
    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    expect(field(1, "product")).toHaveFocus();
    fireEvent.change(field(1, "product"), { target: { value: "Paper" } });
    fireEvent.keyDown(field(1, "product"), { key: "Enter" });
    expect(field(1, "quantity")).toHaveFocus();
    fireEvent.change(field(1, "quantity"), { target: { value: "12" } });
    fireEvent.keyDown(field(1, "quantity"), { key: "Enter" });
    expect(field(2, "product")).toHaveFocus();
    fireEvent.keyDown(field(2, "product"), { key: "Enter", shiftKey: true });
    expect(field(1, "quantity")).toHaveFocus();
    expect(screen.getByTestId("rows")).toHaveTextContent('[{"product":"Paper","quantity":12},{}]');
  });
  it("keeps surviving row controls mounted and restores removed values without discarding later edits", () => {
    render(<Editor initial={[{ product: "First" }, { product: "Second" }]} />);
    const second = field(2, "product");
    fireEvent.click(screen.getByRole("button", { name: "Remove row 1" }));
    expect(field(1, "product")).toBe(second);
    expect(second).toHaveFocus();
    fireEvent.change(second, { target: { value: "Edited" } });
    fireEvent.click(screen.getByRole("button", { name: "Undo remove" }));
    expect(field(1, "product")).toHaveValue("First");
    expect(field(2, "product")).toBe(second);
    expect(second).toHaveValue("Edited");
  });
  it("returns focus to Add row when the final row is removed", () => {
    render(<Editor initial={[{ product: "Paper" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove row 1" }));
    expect(screen.getByRole("button", { name: "Add row" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Undo remove" }));
    expect(field(1, "product")).toHaveValue("Paper");
    expect(field(1, "product")).toHaveFocus();
  });
  it("leaves multiline and composing Enter alone", () => {
    render(<Editor meta={{ ...section, attributes: [attribute("product", { input: "textarea" })] }} initial={[{ product: "Notes" }]} />);
    fireEvent.keyDown(field(1, "product"), { key: "Enter" });
    expect(screen.getAllByRole("row")).toHaveLength(2);
    cleanup();
    render(<Editor initial={[{}]} />);
    field(1, "product").focus();
    fireEvent.keyDown(field(1, "product"), { key: "Enter", isComposing: true });
    expect(field(1, "product")).toHaveFocus();
  });
  it("disables read-only cells and hides editing actions", () => {
    render(<Editor readOnly initial={[{ product: "Paper" }]} />);
    expect(field(1, "product")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Add row" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove row 1" })).not.toBeInTheDocument();
  });
  it("does not offer to add rows when the only editable column is hidden", () => {
    render(<Editor meta={{ ...section, attributes: [
      attribute("product", { readOnly: true }),
      attribute("quantity", { visibleInForm: false }),
    ] }} initial={[{ product: "Paper" }]} />);
    fireEvent.keyDown(field(1, "product"), { key: "Enter" });
    expect(screen.getByTestId("rows")).toHaveTextContent('[{"product":"Paper"}]');
    fireEvent.click(screen.getByRole("button", { name: "Remove row 1" }));
    expect(screen.queryByRole("button", { name: "Add row" })).not.toBeInTheDocument();
    expect(screen.getByText("No rows yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo remove" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Undo remove" }));
    expect(field(1, "product")).toHaveValue("Paper");
    expect(screen.getByRole("button", { name: "Remove row 1" })).toHaveFocus();
  });
  it("returns focus to the restored row when all columns are locked", () => {
    render(<Editor meta={{ ...section, attributes: [attribute("product", { readOnly: true })] }}
      initial={[{ product: "First" }, { product: "Second" }]} />);
    const remove = screen.getByRole("button", { name: "Remove row 2" });
    act(() => remove.focus());
    fireEvent.click(remove);
    const undo = screen.getByRole("button", { name: "Undo remove" });
    expect(undo).toHaveFocus();
    fireEvent.click(undo);
    expect(field(2, "product")).toHaveValue("Second");
    expect(screen.getByRole("button", { name: "Remove row 2" })).toHaveFocus();
  });
  it("focuses the first editable column when adding to a partially locked section", () => {
    render(<Editor meta={{ ...section, attributes: [
      attribute("product", { readOnly: true }),
      attribute("quantity", { javaType: "Integer" }),
    ] }} />);
    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    expect(field(1, "quantity")).toHaveFocus();
  });
  it("moves by cell with Tab, by row with the arrows, and skips a cell's own buttons", () => {
    const status = attribute("status", { isEnum: true, javaType: "Status", enumValues: [{ id: "n", name: "NEW", label: "New" }] });
    render(<Editor meta={{ ...section, attributes: [attribute("product"), status, attribute("quantity", { javaType: "Integer" })] }}
      initial={[{ product: "A", status: "n", quantity: 1 }, { product: "B", status: "n", quantity: 2 }]} />);
    const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey });
    field(1, "product").focus();
    tab();
    expect(document.activeElement).toHaveAttribute("role", "combobox");
    tab();
    expect(field(1, "quantity")).toHaveFocus();
    tab();
    expect(field(2, "product")).toHaveFocus();
    tab(true);
    expect(field(1, "quantity")).toHaveFocus();
    fireEvent.keyDown(field(1, "quantity"), { key: "ArrowDown" });
    expect(field(2, "quantity")).toHaveFocus();
    expect(field(1, "quantity")).toHaveValue(1);
    tab();
    expect(screen.getByRole("button", { name: "Add row" })).toHaveFocus();
    tab(true);
    expect(field(2, "quantity")).toHaveFocus();
  });
  it("duplicates a row under itself without its id, locked or unique values", () => {
    render(<Editor meta={{ ...section, attributes: [attribute("product"), attribute("serial", { uniqueWithinSection: true }),
      attribute("total", { readOnly: true }), attribute("quantity", { javaType: "Integer" })] }}
      initial={[{ id: "1", product: "A", serial: "S", total: "9", quantity: 3 }, { product: "B" }]} />);
    fireEvent.keyDown(field(1, "quantity"), { key: "d", ctrlKey: true });
    expect(screen.getByTestId("rows").textContent).toBe(
      '[{"id":"1","product":"A","serial":"S","total":"9","quantity":3},{"product":"A","quantity":3},{"product":"B"}]');
    expect(field(2, "quantity")).toHaveFocus();
    fireEvent.keyDown(field(2, "quantity"), { key: "Backspace", ctrlKey: true, shiftKey: true });
    expect(screen.getAllByRole("row")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Duplicate row 2" }));
    expect(field(3, "product")).toHaveValue("B");
  });
  it("pastes spreadsheet cells from the focused cell on, adds rows, counts what was not taken, and undoes it", () => {
    render(<Editor meta={{ ...section, attributes: [attribute("product"), attribute("book", { isRef: true, refTarget: "Books", javaType: "Ref" }),
      attribute("quantity", { javaType: "Integer" })] }} initial={[{ product: "Old" }]} />);
    const paste = (text: string) => fireEvent.paste(field(1, "product"), { clipboardData: { getData: () => text } });
    paste("Paper\tEmma\t1,200\r\nPens\t\tmany\r\n");
    expect(screen.getByTestId("rows").textContent).toBe('[{"product":"Paper","quantity":1200},{"product":"Pens"}]');
    expect(screen.getByText(/^Cells pasted: 3\. Not taken: 2/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo paste" }));
    expect(screen.getByTestId("rows").textContent).toBe('[{"product":"Old"}]');
    // One value in a text cell is the browser's own paste.
    expect(paste("Paper\n")).toBe(true);
  });
  describe("undo after a change made elsewhere", () => {
    const book = attribute("book", { isRef: true, refTarget: "Books", refKind: "catalog", javaType: "Ref", refFilterBy: { supplier: "supplier" } });
    const meta = { ...section, attributes: [attribute("product"), book] };
    /** As the record form does it: a new supplier empties the books chosen from the old one. */
    function WithHeader({ initial }: { initial: EntityRecord[] }) {
      const [rows, setRows] = useState(initial);
      const [supplier, setSupplier] = useState("old");
      const [, rerender] = useState(0);
      return <><TabularSectionEditor section={meta} rows={[...rows]} headerValues={{ supplier }} onRows={setRows}
        onCell={(index, name, value) => setRows((prev) => prev.map((row, i) => i === index ? { ...row, [name]: value } : row))} />
        <button onClick={() => { setSupplier("new"); setRows((prev) => prev.map((row) => ({ ...row, book: undefined }))); }}>New supplier</button>
        <button onClick={() => setRows((prev) => prev.map((row) => ({ ...row })))}>Reload</button>
        <button onClick={() => rerender((n) => n + 1)}>Render</button></>;
    }
    const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    it.each(["New supplier", "Reload"])("ends for a paste: %s", (change) => {
      render(<WithHeader initial={[{ product: "Old", book: "b1" }]} />);
      fireEvent.paste(field(1, "product"), { clipboardData: { getData: () => "Paper\nPens" } });
      press("Render");
      expect(screen.getByRole("button", { name: "Undo paste" })).toBeInTheDocument();
      press(change);
      expect(screen.queryByRole("button", { name: "Undo paste" })).toBeNull();
    });
    it("ends for a removed row, also when no row is left to change", () => {
      for (const initial of [[{ book: "b1" }, { book: "b2" }], [{ book: "b1" }]]) {
        render(<WithHeader initial={initial} />);
        press("Remove row 1");
        press("Render");
        expect(screen.getByRole("button", { name: "Undo remove" })).toBeInTheDocument();
        press("New supplier");
        expect(screen.queryByRole("button", { name: "Undo remove" })).toBeNull();
        cleanup();
      }
    });
  });
  it("opens the record of a reference cell with Ctrl+Enter", () => {
    const book = attribute("book", { isRef: true, refTarget: "Books", refKind: "catalog", javaType: "Ref" });
    render(<Editor meta={{ ...section, attributes: [book, attribute("product")] }} initial={[{ book: "b1" }, {}]} />);
    const press = (row: number, name: string) => {
      const cell = screen.getByRole("group", { name: `Row ${row}: ${name}` });
      fireEvent.keyDown(cell.querySelector("button, input")!, { key: "Enter", ctrlKey: true });
    };
    press(2, "book");
    press(1, "product");
    expect(openRoute).not.toHaveBeenCalled();
    press(1, "book");
    expect(openRoute).toHaveBeenCalledExactlyOnceWith("onno://catalogs/books/b1", { newWorkspaceTab: true });
  });
  it("takes a date and a time copied as two cells", () => {
    render(<Editor meta={{ ...section, attributes: [attribute("at", { javaType: "LocalDateTime" }), attribute("time")] }} initial={[{}]} />);
    fireEvent.paste(within(screen.getByRole("group", { name: "Row 1: at" })).getAllByRole("spinbutton")[0],
      { clipboardData: { getData: () => "23.04.2019\t14:30" } });
    expect(screen.getByTestId("rows").textContent).toBe('[{"at":"2019-04-23T00:00","time":"14:30"}]');
  });
  it("clears cells with blank ones, which can be undone, and adds no rows for them", () => {
    const initial = [{ product: "A", quantity: 0 }, { product: "B", quantity: 2 }];
    render(<Editor initial={initial} />);
    const paste = () => fireEvent.paste(field(1, "product"), { clipboardData: { getData: () => "\t\r\n\t\r\n\t\r\n" } });
    paste();
    expect(screen.getByTestId("rows").textContent).toBe('[{"product":"","quantity":""},{"product":"","quantity":""}]');
    expect(screen.getByText("Cells cleared: 4")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo paste" }));
    expect(screen.getByTestId("rows").textContent).toBe(JSON.stringify(initial));
    paste();
    paste();
    expect(screen.queryByRole("button", { name: "Undo paste" })).toBeNull();
  });
  it("does not take a number it would round, alone or among cells", () => {
    render(<Editor meta={{ ...section, attributes: [attribute("quantity", { javaType: "Long" }), attribute("product")] }} initial={[{ quantity: 1 }]} />);
    const paste = (text: string) => fireEvent.paste(field(1, "quantity"), { clipboardData: { getData: () => text } });
    expect(paste("9007199254740993")).toBe(false);
    expect(screen.getByText(/^Cells pasted: 0\. Not taken: 1/)).toBeInTheDocument();
    paste("9007199254740993\tPaper");
    expect(screen.getByText(/^Cells pasted: 1\. Not taken: 1/)).toBeInTheDocument();
    expect(screen.getByTestId("rows").textContent).toBe('[{"quantity":1,"product":"Paper"}]');
  });
  it("refuses a lone decimal it would round, and leaves other text to the control", () => {
    render(<Editor meta={{ ...section, attributes: [attribute("quantity", { javaType: "BigDecimal" })] }} initial={[{ quantity: 1 }]} />);
    const paste = (text: string) => fireEvent.paste(field(1, "quantity"), { clipboardData: { getData: () => text } });
    expect(paste("90071992547409.93001")).toBe(false);
    expect(screen.getByText(/^Cells pasted: 0\. Not taken: 1/)).toBeInTheDocument();
    expect(screen.getByTestId("rows").textContent).toBe('[{"quantity":1}]');
    expect(paste("90071992547409.93001e0")).toBe(false);
    expect(paste('"12\n34"')).toBe(false);
    expect(paste("$12")).toBe(true);
    expect(paste("1e5")).toBe(true);
  });
  it("leaves a date cell from its last segment with Tab", () => {
    render(<Editor meta={{ ...section, attributes: [attribute("at", { javaType: "LocalDateTime" }), attribute("product")] }} initial={[{ at: "2026-09-09T14:30" }]} />);
    const segments = within(screen.getByRole("group", { name: "Row 1: at" })).getAllByRole("spinbutton");
    segments[segments.length - 1].focus();
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(field(1, "product")).toHaveFocus();
  });
  it("keeps the lines a pasted 'no' adds", () => {
    render(<Editor meta={{ ...section, attributes: [attribute("paid", { javaType: "boolean" })] }} initial={[{}]} />);
    const paste = (text: string) => fireEvent.paste(within(screen.getByRole("group", { name: "Row 1: paid" })).getByRole("checkbox"),
      { clipboardData: { getData: () => text } });
    paste("no\nno");
    expect(screen.getByTestId("rows").textContent).toBe('[{"paid":false},{"paid":false}]');
    paste("yes\nno\nno");
    expect(screen.getByTestId("rows").textContent).toBe('[{"paid":true},{"paid":false},{"paid":false}]');
  });
  it("shows an empty locked cell as text", () => {
    render(<Editor readOnly initial={[{ product: "" }]} />);
    expect(within(screen.getByRole("group", { name: "Row 1: product" })).queryByRole("textbox")).toBeNull();
  });
});

describe("Line grid values and widths", () => {
  it("reads copied cells, quoted ones included", () => {
    expect(parseClipboardCells('a\t"two\nlines ""x"""\t\r\nb\tc\td\n')).toEqual([["a", 'two\nlines "x"', ""], ["b", "c", "d"]]);
    expect(parseClipboardCells('5" pipe\t"')).toEqual([['5" pipe', '"']]);
    expect(parseClipboardCells("")).toEqual([[""]]);
  });
  it("converts text by column type and locale", () => {
    const decimal = attribute("n", { javaType: "BigDecimal" });
    expect(cellFromText(decimal, "1\u00a0234,50", "ru")).toBe(1234.5);
    expect(cellFromText(decimal, "1,234", "ru")).toBe(1.234);
    expect(cellFromText(decimal, "1,234", "en")).toBe(1234);
    expect(cellFromText(decimal, "1.234,5", "en")).toBe(1234.5);
    expect(cellFromText(decimal, "12 pcs", "en")).toBeUndefined();
    expect(cellFromText(attribute("n", { javaType: "Integer" }), "1.5", "en")).toBeUndefined();
    expect(cellFromText(attribute("b", { javaType: "boolean" }), "Да")).toBe(true);
    expect(cellFromText(attribute("d", { javaType: "LocalDate" }), "23.04.2019", "ru")).toBe("2019-04-23");
    expect(cellFromText(attribute("d", { javaType: "LocalDate" }), "4/23/2019", "en-US")).toBe("2019-04-23");
    expect(cellFromText(attribute("d", { javaType: "LocalDateTime" }), "2019-04-23 14:30")).toBe("2019-04-23T14:30");
    expect(cellFromText(attribute("t", { javaType: "LocalTime" }), "9:05")).toBe("09:05");
    const status = attribute("s", { isEnum: true, javaType: "Status", enumValues: [{ id: "x", name: "NEW", label: "Новый" }] });
    expect(cellFromText(status, "новый")).toBe("x");
    expect(cellFromText(status, "other")).toBeUndefined();
    expect(cellFromText(attribute("text", { length: 3 }), "four")).toBeUndefined();
    expect(cellFromText(attribute("text", { readOnly: true }), "x")).toBeUndefined();
  });
  it("reads a lone dot by the locale's own group separator", () => {
    const decimal = attribute("n", { javaType: "BigDecimal" });
    for (const locale of ["de", "es"]) {
      expect(cellFromText(decimal, "1.234", locale)).toBe(1234);
      expect(cellFromText(decimal, "-1.234.567", locale)).toBe(-1234567);
      expect(cellFromText(decimal, "1.5", locale)).toBe(1.5);
      expect(cellFromText(decimal, "1,234", locale)).toBe(1.234);
    }
    for (const locale of ["ru", "en"]) expect(cellFromText(decimal, "1.234", locale)).toBe(1.234);
  });
  it("keeps the moment of a timestamp in the hour a clock change repeats", () => {
    const at = attribute("at", { javaType: "Instant" });
    publishDisplayTimeZone("America/New_York");
    try {
      expect(cellFromText(at, "2026-11-01T06:30:00Z", "en")).toBe("2026-11-01T06:30:00.000Z");
      expect(cellFromText(at, "2026-11-01T01:30:00-0400", "en")).toBe("2026-11-01T05:30:00.000Z");
      for (const type of ["Instant", "LocalDateTime"]) {
        for (const text of ["2026-02-31T00:00:00Z", "2026-02-00T00:00:00Z"]) {
          expect(cellFromText(attribute("at", { javaType: type }), text, "en")).toBeUndefined();
        }
      }
      expect(cellFromText(at, "2026-03-01T10:00:00-03:30", "en")).toBe("2026-03-01T13:30:00.000Z");
      expect(cellFromText(attribute("at", { javaType: "LocalDateTime" }), "2026-03-01T10:00:00-03:30", "en")).toMatch(/^2026-03-01T08:30/);
    } finally {
      publishDisplayTimeZone(undefined);
    }
  });
  it("makes no number of uneven groups or of two lines", () => {
    const decimal = attribute("price", { javaType: "BigDecimal" });
    for (const locale of ["en", "ru", "de"]) {
      for (const text of ["12\n34", "1,23.45", "1.23,45", "12 34", "1234 567", "1.2.3", "1,2,3", "1,234,56,789.01", "123 45 678", "123,45,678.1", ",", "-"]) {
        expect(cellFromText(decimal, text, locale), `${locale} ${text}`).toBeUndefined();
      }
      expect(cellFromText(decimal, "1 234 567,5", locale)).toBe(1234567.5);
      expect(cellFromText(decimal, "\u22121\u202f234.50", locale)).toBe(-1234.5);
      expect(cellFromText(decimal, "1’234.5", locale)).toBe(1234.5);
      expect(cellFromText(decimal, "12,34,567.89", locale)).toBe(1234567.89);
      expect(cellFromText(decimal, ".5", locale)).toBe(0.5);
      for (const quarter of ["0,250", "0.250"]) expect(cellFromText(decimal, quarter, locale)).toBe(0.25);
    }
  });
  it("refuses numbers whose digits would be lost", () => {
    const read = (javaType: string, text: string) => cellFromText(attribute("n", { javaType }), text, "en");
    for (const type of ["Long", "BigInteger"]) {
      expect(read(type, "9007199254740991")).toBe(9007199254740991);
      expect(read(type, "-9007199254740991")).toBe(-9007199254740991);
      expect(read(type, "9007199254740992")).toBeUndefined();
      expect(read(type, "9007199254740993")).toBeUndefined();
    }
    expect(read("BigDecimal", "1234567890123.45")).toBe(1234567890123.45);
    expect(read("BigDecimal", "90071992547409.93001")).toBeUndefined();
    expect(read("BigDecimal", "0.30000000000000004")).toBe(0.30000000000000004);
    expect(read("BigDecimal", "0.0000001200")).toBe(0.00000012);
    expect(read("BigDecimal", "1,200.00")).toBe(1200);
    expect(read("BigDecimal", "0.00")).toBe(0);
    expect(read("Double", "0.12345678901234567890")).toBe(0.12345678901234568);
    for (const type of ["Double", "BigDecimal", "Long"]) expect(read(type, "9".repeat(400))).toBeUndefined();
  });
  it("gives spare width to text and references unless the customization says otherwise", () => {
    expect(lineColumn(attribute("name")).grow).toBe(true);
    expect(lineColumn(attribute("n", { javaType: "Integer" })).grow).toBe(false);
    expect(lineColumn(attribute("name", { width: "half" })).grow).toBe(false);
    expect(lineColumn(attribute("n", { javaType: "Integer", width: "full" })).grow).toBe(true);
    expect(lineColumn(attribute("n", { javaType: "Integer", displayName: "Продолжительность обслуживания" })).width).toBeGreaterThan(128);
  });
});
