import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MOBILE_QUERY } from "@/lib/viewport";
import { EntityListView, type ListColumn, type ListDescriptor } from "@/components/lists/entity-list";
import { PHONE_ROW_H, phoneRowLayout } from "@/components/lists/phone-row";

const viewers = vi.hoisted(() => new Map<string, unknown[]>());
vi.mock("@/lib/presence-store", () => ({ useViewersById: () => viewers }));
vi.mock("@/components/maps/list-map-view", () => ({ ListMapView: () => null }));
vi.mock("maplibre-gl", () => ({ default: {}, setWorkerUrl: () => {} }));

const col = (columnName: string, type: ListColumn["type"], extra: Partial<ListColumn> = {}): ListColumn =>
  ({ columnName, label: columnName, width: "", type, ...extra });
const names = (columns: ListColumn[]) => {
  const { media, title, amount, status, details } = phoneRowLayout(columns);
  return { media: media?.columnName, title: title?.columnName, amount: amount?.columnName, status: status?.columnName, details: details.map((c) => c.columnName) };
};

describe("the phone row's layout", () => {
  it("leads with who or what, and keeps the amount and the status at the edge", () => {
    expect(names([col("_number", "text"), col("_date", "date"), col("customer", "ref"), col("status", "enum"),
      col("total", "number", { format: { money: "USD" } }), col("assigned_to", "ref")]))
      .toEqual({ media: undefined, title: "customer", amount: "total", status: "status", details: ["_number", "_date", "assigned_to"] });
  });
  it("leads with a picture, and falls back to the code where nothing else names the record", () => {
    expect(names([col("photo", "text", { input: "image" }), col("_code", "text"), col("_posted", "boolean")]))
      .toEqual({ media: "photo", title: "_code", amount: undefined, status: "_posted", details: [] });
  });
  it("puts a register's only number at the edge, and names several beside their values", () => {
    expect(names([col("book", "ref"), col("quantity", "number")])).toMatchObject({ title: "book", amount: "quantity" });
    expect(names([col("book", "ref"), col("quantity", "number"), col("weight", "number")]))
      .toMatchObject({ title: "book", amount: undefined, details: ["quantity", "weight"] });
  });
});

/** jsdom has no pointer events: without this the pointer's type and place are dropped. */
class TouchPointerEvent extends MouseEvent {
  pointerType: string;
  isPrimary: boolean;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? "";
    this.isPrimary = init.isPrimary ?? false;
  }
}

const rows = [
  { id: "one", _number: "O-1", customerDisplay: "Ada", customer: "a", statusDisplay: "New", status: "n", total: 12 },
  { id: "two", _number: "O-2", customerDisplay: "Ben", customer: "b", statusDisplay: "Done", status: "d", total: 34 },
];
const response = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
const list = (extra: Partial<ListDescriptor> = {}): ListDescriptor => ({
  kind: "documents", name: "orders", title: "Orders", searchable: true, newUrl: "onno://documents/orders/new", canWrite: true, pageSize: 20, embedded: true,
  columns: [col("_number", "text"), col("customer", "ref"), col("status", "enum"), col("total", "number")],
  sort: { column: "_number", descending: false }, commands: [{ key: "sync", title: "Sync orders", target: "collection" }], ...extra,
});

describe("a list on a phone", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === MOBILE_QUERY || query.includes("coarse"), media: query, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal("PointerEvent", TouchPointerEvent);
    fetchMock = vi.fn(async () => response({ rows, total: 2, hasMore: false, nextCursor: null }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => { cleanup(); viewers.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  const rowOf = (text: string) => screen.getByText(text).closest<HTMLElement>("[style*='height']")!;

  it("shows two-line rows in place of the table, with nothing to scroll sideways", async () => {
    const { container } = render(<EntityListView list={list()} />);
    await screen.findByText("Ada");
    expect(rowOf("Ada")).toHaveStyle({ height: `${PHONE_ROW_H}px` });
    expect(rowOf("Ada")).toHaveTextContent("Ada12O-1New");
    expect(screen.queryByText("customer")).toBeNull();
    expect(container.querySelector("[style*='min-width']")).toBeNull();
  });

  it("names every command in the ⋯ sheet", async () => {
    render(<EntityListView list={list()} />);
    await screen.findByText("Ada");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Sync orders" })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Select" }));
    expect(screen.getByRole("checkbox", { name: /Select O-1/ })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("0");
  });

  it("chooses a row by touch and hold, then by tap, and leaves on ✕", async () => {
    render(<EntityListView list={list()} />);
    await screen.findByText("Ada");
    vi.useFakeTimers();
    fireEvent.pointerDown(rowOf("Ada"), { pointerType: "touch", isPrimary: true, clientX: 5, clientY: 5 });
    act(() => { vi.advanceTimersByTime(500); });
    vi.useRealTimers();
    fireEvent.pointerUp(rowOf("Ada"), { pointerType: "touch" });
    fireEvent.click(rowOf("Ada"));
    expect(await screen.findByRole("checkbox", { name: /Select O-1/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(rowOf("Ben"));
    expect(screen.getByRole("checkbox", { name: /Select O-2/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("Orders")).toBeInTheDocument();
  });

  it("does not choose a row when the finger scrolls", async () => {
    render(<EntityListView list={list()} />);
    await screen.findByText("Ada");
    vi.useFakeTimers();
    fireEvent.pointerDown(rowOf("Ada"), { pointerType: "touch", isPrimary: true, clientX: 5, clientY: 5 });
    fireEvent.pointerMove(rowOf("Ada"), { pointerType: "touch", isPrimary: true, clientX: 5, clientY: 40 });
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("sorts from a sheet", async () => {
    render(<EntityListView list={list()} />);
    await screen.findByText("Ada");
    fireEvent.click(screen.getByRole("button", { name: /_number/ }));
    fireEvent.click(await screen.findByRole("button", { name: "total" }));
    await waitFor(() => expect(String(fetchMock.mock.calls.at(-1)![0])).toContain("sort=total"));
  });

  it("marks who has a record open beside its title, without moving the rows", async () => {
    viewers.set("one", [{ userId: "u", displayName: "Mara Ellis" }]);
    render(<EntityListView list={list()} />);
    await screen.findByText("Ada");
    expect(within(rowOf("Ada")).getByRole("status", { name: "1 person viewing" })).toBeInTheDocument();
    expect(rowOf("Ben").className).toBe(rowOf("Ada").className);
    expect(rowOf("Ben")).toHaveClass("px-4");
  });

  it("keeps ⋯ while searching, so what was found can be exported or chosen", async () => {
    render(<EntityListView list={list()} />);
    await screen.findByText("Ada");
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Ada" } });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: "Select" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { hidden: true })).toHaveValue("Ada");
  });

  it("offers a single chosen record only the commands it allows, and leaves on Escape", async () => {
    fetchMock.mockImplementation(async () => response({ total: 2, hasMore: false, nextCursor: null,
      rows: [{ ...rows[0], actions: { ship: { visible: false, enabled: true }, tag: { visible: true, enabled: false, title: "Tag Ada" } } }, rows[1]] }));
    render(<EntityListView list={list({ commands: [{ key: "ship", title: "Ship", target: "record" }, { key: "tag", title: "Tag", target: "record" }] })} />);
    await screen.findByText("Ada");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Select" }));
    fireEvent.click(rowOf("Ada"));
    expect(screen.queryByRole("button", { name: "Ship" })).toBeNull();
    expect(screen.getByRole("button", { name: "Tag Ada" })).toBeDisabled();
    fireEvent.click(rowOf("Ben"));
    expect(screen.getByRole("button", { name: "Ship" })).toBeEnabled();
    fireEvent.click(rowOf("Ada"));
    fireEvent.click(rowOf("Ben"));
    await waitFor(() => { fireEvent.keyDown(window, { key: "Escape" }); expect(screen.queryByRole("checkbox")).toBeNull(); });
  });

  it("draws a withheld reference and an app's own cell as the table does", async () => {
    fetchMock.mockImplementation(async () => response({ total: 1, hasMore: false, nextCursor: null,
      rows: [{ id: "one", _number: "O-1", customer: null, customerRestricted: true, vip: false }] }));
    render(<EntityListView list={list({ columns: [col("_number", "text"), col("customer", "ref"),
      col("vip", "boolean", { render: () => <b>regular</b> } as never)] })} />);
    expect(await screen.findByText("regular")).toBeInTheDocument();
    expect(screen.queryByText("—")).toBeNull();
  });

  it("keeps the table a picker scores its candidates in", async () => {
    render(<EntityListView list={list()} selectMode={{ onSelect: vi.fn() } as never} />);
    await screen.findByText("Ada");
    expect(screen.getByText("customer")).toBeInTheDocument();
  });
});
