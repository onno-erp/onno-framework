// The page parts apps compose: behaviour a page relies on, not their looks (stories show those).
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ActionDialog, Badge, DataTable, Field, Figures, FilterBar, Input, Page, QueryState, SelectField, Steps, Tabs, filterDates, filterList, seriesColor } from "../src/index";

type Row = { id: string; name: string; day: string };
const rows: Row[] = [{ id: "1", name: "Crane", day: "Mon" }, { id: "2", name: "Lift", day: "Mon" }, { id: "3", name: "Pump", day: "Tue" }];
const columns = [{ key: "name", header: "Name", cell: (r: Row) => r.name }];

describe("DataTable", () => {
  it("reads a query: error with retry, then rows under their groups", () => {
    const refetch = vi.fn();
    const { rerender } = render(<DataTable columns={columns} rows={{ data: undefined, error: new Error("offline"), refetch }} rowKey={(r) => r.id} />);
    expect(screen.getByRole("alert").textContent).toContain("offline");
    fireEvent.click(screen.getByRole("button"));
    expect(refetch).toHaveBeenCalled();
    rerender(<DataTable columns={columns} rows={{ data: rows }} rowKey={(r) => r.id} groupBy={(r) => r.day} />);
    expect(screen.getByText("Mon")).toBeTruthy();
    expect(screen.getByText("Tue")).toBeTruthy();
    expect(screen.getByText("Pump")).toBeTruthy();
  });

  it("opens a row on click and Enter, and leaves a cell's own button alone", () => {
    const open = vi.fn();
    const inner = vi.fn();
    render(<DataTable columns={[...columns, { key: "x", header: "", cell: (r: Row) => <button onClick={inner}>act {r.id}</button> }]} rows={rows} rowKey={(r) => r.id} onRowClick={open} />);
    fireEvent.click(screen.getByText("Lift"));
    expect(open).toHaveBeenLastCalledWith(rows[1]);
    fireEvent.keyDown(screen.getByText("Pump").closest("tr")!, { key: "Enter" });
    expect(open).toHaveBeenLastCalledWith(rows[2]);
    fireEvent.keyDown(screen.getByText("Crane").closest("tr")!, { key: " " });
    expect(open).toHaveBeenLastCalledWith(rows[0]);
    fireEvent.click(screen.getByText("act 1"));
    expect(inner).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledTimes(3);
  });
});

describe("Field", () => {
  it("names the control and announces its error", () => {
    render(<Field label="Reason" error="Required"><Input /></Field>);
    const input = screen.getByRole("textbox", { name: "Reason" });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent).toBe("Required");
  });

  it("names a SelectField, which shows its placeholder while empty", () => {
    render(<Field label="City"><SelectField value="" onChange={() => {}} options={[{ value: "a", label: "Oslo" }]} placeholder="Any city" /></Field>);
    expect(screen.getByRole("combobox", { name: "City" }).textContent).toContain("Any city");
  });
});

describe("FilterBar", () => {
  it("commits search on Enter, keeps other filters and clears only the filters", () => {
    const change = vi.fn();
    const filters = [{ key: "status", label: "Status", options: [{ value: "late", label: "Late" }] }] as const;
    render(<FilterBar filters={filters} value={{ status: "late", search: "cr" }} onChange={change} />);
    const box = screen.getByRole("searchbox");
    fireEvent.change(box, { target: { value: "crane" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(change).toHaveBeenLastCalledWith({ status: "late", search: "crane" });
    fireEvent.click(screen.getByRole("button", { name: /clear all/i }));
    expect(change).toHaveBeenLastCalledWith({ search: "cr" });
  });

  it("reads stored values back", () => {
    expect(filterDates("2026-01-02..2026-01-09")).toEqual({ from: "2026-01-02", to: "2026-01-09" });
    expect(filterDates(undefined)).toEqual({ from: "", to: "" });
    expect(filterList("a,b")).toEqual(["a", "b"]);
    expect(filterList("")).toEqual([]);
  });
});

describe("ActionDialog", () => {
  it("keeps the dialog open with the failure, and closes on success", async () => {
    const onOpenChange = vi.fn();
    const onConfirm = vi.fn().mockRejectedValueOnce(new Error("No seats left")).mockResolvedValueOnce(undefined);
    render(<ActionDialog open onOpenChange={onOpenChange} title="Book" confirmLabel="Book seat" onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: "Book seat" }));
    await screen.findByText("No seats left");
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Book seat" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("submits its inputs from the footer button and on form submit", async () => {
    const onConfirm = vi.fn();
    render(<ActionDialog open onOpenChange={vi.fn()} title="Move" confirmLabel="Move it" onConfirm={onConfirm}><Input aria-label="Reason" /></ActionDialog>);
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Move it" });
    const form = screen.getByLabelText("Reason").closest("form");
    expect(form).toBeTruthy();
    expect(button.form).toBe(form);
    fireEvent.click(button);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.submit(form!);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
  });
});

describe("QueryState", () => {
  it("shows empty only for a loaded empty list and keeps stale data over an error", () => {
    const { rerender } = render(<QueryState query={{ data: undefined as string[] | undefined }} empty="Nothing">{(d) => d.join()}</QueryState>);
    expect(screen.getByRole("status")).toBeTruthy();
    rerender(<QueryState query={{ data: [] as string[] }} empty="Nothing">{(d) => d.join()}</QueryState>);
    expect(screen.getByText("Nothing")).toBeTruthy();
    rerender(<QueryState query={{ data: ["a"], error: new Error("x") }} empty="Nothing">{(d) => d.join()}</QueryState>);
    expect(screen.getByText("a")).toBeTruthy();
  });
});

describe("Page header parts", () => {
  it("puts the state beside the title and moves between tabs with the arrow keys", () => {
    const change = vi.fn();
    render(<Page title="R-1042" status={<Badge>Confirmed</Badge>}
      tabs={<Tabs value="parts" onChange={change} items={[{ value: "parts", label: "Parts" }, { value: "history", label: "History", count: 3 }]} />} />);
    expect(screen.getByRole("heading", { level: 1 }).parentElement?.textContent).toContain("Confirmed");
    const tab = screen.getByRole("tab", { name: "Parts" });
    expect(tab.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(tab, { key: "ArrowRight" });
    expect(change).toHaveBeenLastCalledWith("history");
    expect(document.activeElement?.textContent).toContain("History");
    fireEvent.keyDown(tab, { key: "ArrowLeft" });
    expect(change).toHaveBeenLastCalledWith("history");
  });

  it("marks the current step and pairs a figure with its label", () => {
    render(<><Steps current="b" steps={[{ value: "a", label: "Asked" }, { value: "b", label: "Agreed" }, { value: "c", label: "Done" }]} /><Figures items={[{ label: "Free", value: 12 }]} /></>);
    expect(screen.getAllByRole("listitem").filter((li) => li.getAttribute("aria-current") === "step").map((li) => li.textContent)).toEqual(["Agreed"]);
    expect(screen.getByRole("definition").textContent).toBe("12");
  });

  it("repeats category colours past the palette", () => {
    expect(seriesColor(9)).toBe(seriesColor(1));
    expect(seriesColor(2, 0.2)).toBe("hsl(var(--chart-2) / 0.2)");
  });
});
