import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EntityListView, ROW_H, type ListDescriptor } from "@/components/lists/entity-list";

vi.mock("@/lib/presence-store", () => ({ useViewersById: () => new Map() }));
vi.mock("@/components/maps/list-map-view", () => ({ ListMapView: () => null }));
vi.mock("maplibre-gl", () => ({ default: {}, setWorkerUrl: () => {} }));
class ResizeObserverMock { observe() {} unobserve() {} disconnect() {} }

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverMock);
  const rows = Array.from({ length: 200 }, (_, i) => ({ id: `r${i}`, description: `Row ${i}` }));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(
    JSON.stringify({ rows, hasMore: false, nextCursor: null, total: 200 }),
    { headers: { "Content-Type": "application/json" } },
  )));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("draws nothing while scrolling inside a window step, then only the rows that enter", async () => {
  const drawn: string[] = [];
  const list: ListDescriptor = {
    kind: "catalogs", name: "books", title: "Books", searchable: false, sort: { column: null, descending: false },
    newUrl: null, canWrite: true, pageSize: 200, embedded: true,
    columns: [{ columnName: "description", label: "Name", width: "", render: (value) => { drawn.push(String(value)); return String(value); } }],
  };
  render(<EntityListView list={list} />);
  let scroller: HTMLElement | null = (await screen.findByText("Row 0")).closest<HTMLElement>("[data-onno-row]");
  while (scroller && !scroller.className.includes("overflow-auto")) scroller = scroller.parentElement;
  const scrollTo = (top: number) => {
    drawn.length = 0;
    scroller!.scrollTop = top;
    fireEvent.scroll(scroller!);
  };

  scrollTo(ROW_H * 3);
  expect(drawn).toEqual([]);

  scrollTo(ROW_H * 20);
  expect(screen.getByText("Row 20")).toBeInTheDocument();
  expect(screen.queryByText("Row 0")).toBeNull();
  // Rows 12 to 31 are drawn now; the ones already on screen are kept.
  expect(new Set(drawn).size).toBe(drawn.length);

  const onScreen = screen.getAllByText(/^Row \d+$/).map((cell) => cell.textContent);
  scrollTo(ROW_H * 24);
  expect(drawn.length).toBeGreaterThan(0);
  expect(drawn.filter((text) => onScreen.includes(text))).toEqual([]);
});
