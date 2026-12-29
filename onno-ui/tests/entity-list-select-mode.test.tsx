import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  EntityListView,
  type ListDescriptor,
  type ListSelectMode,
  type PickRowState,
} from "@/components/lists/entity-list";
import type { EntityRecord } from "@/lib/types";

vi.mock("@/lib/presence-store", () => ({ useViewersById: () => new Map() }));
vi.mock("@/components/maps/list-map-view", () => ({ ListMapView: () => null }));
vi.mock("maplibre-gl", () => ({ default: {}, setWorkerUrl: () => {} }));
class ResizeObserverMock { observe() {} unobserve() {} disconnect() {} }

const response = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, description: `Row ${i + 1}` }));

function list(extra: Partial<ListDescriptor> = {}): ListDescriptor {
  return { kind: "catalogs", name: "books", title: "Books", columns: [{ columnName: "description", label: "Name", width: "" }],
    searchable: true, sort: { column: null, descending: false }, newUrl: null, canWrite: false, pageSize: 20,
    embedded: true, ...extra };
}

const pickRow = (text: string) => screen.getByText(text).closest("[data-onno-pick-row]") as HTMLElement;

/** A host that owns the highlight, as the picker dialog does. */
function Picker({ states = {}, onActivate, onRowsLoaded, onRowsReset, onFolder, query, focus }: {
  focus?: string;
  query?: string;
  states?: Record<string, PickRowState>;
  onActivate: (row: EntityRecord) => void;
  onFolder?: () => void;
  onRowsLoaded?: (rows: EntityRecord[]) => void;
  onRowsReset?: () => void;
}) {
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const mode: ListSelectMode = {
    highlightedId,
    onHighlight: (row) => setHighlightedId(String(row.id)),
    onActivate,
    rowState: (row) => states[String(row.id)],
    onRowsLoaded,
    onRowsReset,
    query,
  };
  return (
    <div data-onno-picker="">
      <input aria-label="Find" />
      <button type="button" onClick={onFolder}>Folder</button>
      <EntityListView list={list({ focus })} selectMode={mode} toolbarOptions={{ search: false }} />
    </div>
  );
}

describe("list select mode (#411)", () => {
  const navigate = vi.fn();
  beforeEach(() => {
    navigate.mockClear();
    window.addEventListener("onno:open", navigate);
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
    vi.stubGlobal("fetch", vi.fn(async () => response({ rows: rows(5), hasMore: false, nextCursor: null })));
  });
  afterEach(() => {
    window.removeEventListener("onno:open", navigate);
    cleanup();
    vi.unstubAllGlobals();
  });

  it("highlights a row on click and activates it on double click, never opening the record", async () => {
    const onActivate = vi.fn();
    render(<Picker onActivate={onActivate} />);
    await screen.findByText("Row 2");

    fireEvent.click(pickRow("Row 2"));
    expect(pickRow("Row 2")).toHaveAttribute("data-onno-selected", "true");
    expect(pickRow("Row 2")).toHaveAttribute("aria-selected", "true");
    expect(onActivate).not.toHaveBeenCalled();

    fireEvent.doubleClick(pickRow("Row 3"));
    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: "r3" }));
    expect(navigate).not.toHaveBeenCalled();
  });

  it("stamps no record-link marker and keeps the row menu shut", async () => {
    render(<Picker onActivate={vi.fn()} />);
    await screen.findByText("Row 1");

    expect(document.querySelector("[data-onno-row]")).toBeNull();
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    pickRow("Row 1").dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("draws no hidden row and refuses to activate a disabled one", async () => {
    const onActivate = vi.fn();
    render(<Picker onActivate={onActivate} states={{
      r2: { hidden: true },
      r4: { disabled: true, reason: "Booked", badge: "Busy", tone: "danger" },
    }} />);
    await screen.findByText("Row 1");

    expect(screen.queryByText("Row 2")).toBeNull();
    const disabled = pickRow("Row 4");
    expect(disabled).toHaveAttribute("aria-disabled", "true");
    expect(disabled).toHaveAttribute("title", "Booked");
    expect(screen.getByText("Busy")).toBeInTheDocument();
    fireEvent.doubleClick(disabled);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it("moves the highlight with the arrows from the search box and activates on Enter", async () => {
    const onActivate = vi.fn();
    render(<Picker onActivate={onActivate} states={{ r2: { disabled: true } }} />);
    await screen.findByText("Row 1");
    const search = screen.getByLabelText("Find");
    search.focus();

    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(pickRow("Row 1")).toHaveAttribute("data-onno-selected", "true");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(pickRow("Row 2")).toHaveAttribute("data-onno-selected", "true");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onActivate).not.toHaveBeenCalled(); // Row 2 is disabled

    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "ArrowUp" });
    fireEvent.keyDown(search, { key: "ArrowUp" });
    expect(pickRow("Row 1")).toHaveAttribute("data-onno-selected", "true");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }));
  });

  it("lets a host-owned search box drive the feed query", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      response({ rows: rows(2), hasMore: false, nextCursor: null }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Picker onActivate={vi.fn()} query="Row" />);
    await waitFor(() => expect(fetchMock.mock.calls.some((c) =>
      new URL(String(c[0]), "http://localhost").searchParams.get("q") === "Row")).toBe(true));
  });

  it("reports each loaded batch so the host can resolve how to present it", async () => {
    const onRowsLoaded = vi.fn();
    render(<Picker onActivate={vi.fn()} onRowsLoaded={onRowsLoaded} />);
    await waitFor(() => expect(onRowsLoaded).toHaveBeenCalled());
    expect(onRowsLoaded.mock.calls[0][0]).toHaveLength(5);
  });

  /** Two windows; everything in the first is hidden by the picker. */
  const twoWindows = (second: () => Response) => vi.fn(async (input: RequestInfo | URL) => {
    const cursor = new URL(String(input), "http://localhost").searchParams.get("cursor");
    return cursor ? second() : response({ rows: rows(2), hasMore: true, nextCursor: "w2" });
  });
  const hidden = { r1: { hidden: true }, r2: { hidden: true } };

  it("goes on to the window that has rows to offer when the first has none", async () => {
    const fetchMock = twoWindows(() => response({ rows: [{ id: "r3", description: "Row 3" }], hasMore: false, nextCursor: null }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Picker onActivate={vi.fn()} states={hidden} />);
    expect(await screen.findByText("Row 3")).toBeInTheDocument();
    expect(screen.queryByText("No records")).toBeNull();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("cursor="))).toHaveLength(1);
  });

  it("stops on a failed window until asked again, and says it is empty only at the end", async () => {
    let fail = true;
    const fetchMock = twoWindows(() => fail ? new Response("{}", { status: 500 }) : response({ rows: [], hasMore: false, nextCursor: null }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Picker onActivate={vi.fn()} states={hidden} />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("cursor="))).toHaveLength(1);
    expect(screen.queryByText("No records")).toBeNull();
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findByText("No records")).toBeInTheDocument();
  });

  it("leaves Enter to a focused button, and takes the keyboard back with an arrow", async () => {
    const onActivate = vi.fn();
    render(<Picker onActivate={onActivate} onFolder={vi.fn()} />);
    await screen.findByText("Row 1");
    fireEvent.click(pickRow("Row 1"));
    for (const name of ["Folder", "Name"]) {
      const button = screen.getByRole("button", { name });
      button.focus();
      // Not prevented: the browser goes on to press the button.
      expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
    }
    expect(onActivate).not.toHaveBeenCalled();

    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: "r2" }));
  });

  it("tells the host when the rows it was shown are gone", async () => {
    const calls: string[] = [];
    // An array every time: hosts map over it.
    const host = {
      onActivate: vi.fn(),
      onRowsLoaded: (batch: EntityRecord[]) => { calls.push(batch.map((row) => row.id).join()); },
      onRowsReset: () => { calls.push("reset"); },
    };
    const view = render(<Picker {...host} query="" />);
    await screen.findByText("Row 1");
    expect(calls).toEqual(["r1,r2,r3,r4,r5"]);
    view.rerender(<Picker {...host} query="x" />);
    await waitFor(() => expect(calls).toEqual(["r1,r2,r3,r4,r5", "reset", "r1,r2,r3,r4,r5"]));
  });

  it("looks above a list opened on a record when nothing below it can be offered", async () => {
    let fail = true;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (!new URL(String(input), "http://localhost").searchParams.get("before")) {
        return response({ rows: rows(2), hasMore: false, nextCursor: null, focus: "r1", hasPrevious: true, prevCursor: "p1" });
      }
      return fail ? new Response("{}", { status: 500 })
        : response({ rows: [{ id: "r0", description: "Row 0" }], hasMore: false, nextCursor: null, hasPrevious: false, prevCursor: null });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Picker onActivate={vi.fn()} states={hidden} focus="r1" />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText("No records")).toBeNull();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("before="))).toHaveLength(1);
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findByText("Row 0")).toBeInTheDocument();
  });

  it("loads the window above once a list that stands at its top has filled up", async () => {
    let fail = true;
    const feed = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      if (params.get("before")) {
        return fail ? new Response("{}", { status: 500 })
          : response({ rows: [{ id: "above", description: "Above" }], hasMore: false, nextCursor: null, hasPrevious: false, prevCursor: null });
      }
      if (params.get("cursor")) return response({ rows: rows(60).slice(2), hasMore: true, nextCursor: "n2", hasPrevious: true, prevCursor: "x" });
      return response({ rows: rows(2), hasMore: true, nextCursor: "n1", focus: "r1", hasPrevious: true, prevCursor: "p1" });
    });
    vi.stubGlobal("fetch", feed);
    render(<Picker onActivate={vi.fn()} focus="r1" />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(feed.mock.calls.filter(([url]) => String(url).includes("before="))).toHaveLength(1);
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findByText("Above")).toBeInTheDocument();
  });

  it("leaves an ordinary list untouched: rows open their record", async () => {
    render(<EntityListView list={list()} />);
    await screen.findByText("Row 1");

    expect(document.querySelector("[data-onno-pick-row]")).toBeNull();
    fireEvent.click(screen.getByText("Row 1").closest("[data-onno-row]") as HTMLElement);
    expect(navigate).toHaveBeenCalled();
  });
});
