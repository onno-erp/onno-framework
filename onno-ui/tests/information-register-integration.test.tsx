import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StrictMode, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { InformationRegisterSurface } from "@/components/lists/information-register-surface";
import type { ListDescriptor } from "@/components/lists/entity-list";
import { queryClient } from "@/lib/query";

vi.mock("@/lib/presence-store", () => ({ useViewersById: () => new Map() }));
vi.mock("@/components/maps/list-map-view", () => ({ ListMapView: () => null }));
vi.mock("maplibre-gl", () => ({ default: {} }));
class ResizeObserverMock { observe() {} unobserve() {} disconnect() {} }
const response = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
const list: ListDescriptor = {
  kind: "registers", name: "book_prices", title: "Book prices", canWrite: false,
  columns: [{ columnName: "book", fieldName: "book", label: "Book", width: "1fr", type: "ref" }, { columnName: "_period", fieldName: "period", label: "Date", width: "1fr", type: "date" }],
  sort: { column: "_period", descending: true }, newUrl: null, searchable: false, pageSize: 50,
  feed: "/api/list/information-registers/book_prices",
  filters: [{ key: "book", column: "book", label: "Book", type: "multiOptions", optionsFrom: "Books", options: [] }, { key: "period", column: "_period", label: "Date", type: "dateRange", options: [] }],
};
function RoutedRegister() {
  const [route, setRoute] = useState(() => ({ path: window.location.pathname + window.location.search, key: "initial" }));
  return <InformationRegisterSurface key={route.key} register={{ periodic: true, list }} route={{ path: route.path, change: (path, replace) => {
    window.history[replace ? "replaceState" : "pushState"]({}, "", path);
    setRoute(current => ({ path, key: replace ? current.key : path }));
  } }} />;
}
beforeEach(() => {
  window.history.replaceState({}, "", "/information-registers/book_prices");
  vi.stubGlobal("ResizeObserver", ResizeObserverMock);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
});
afterEach(() => { cleanup(); queryClient.clear(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });
it("applies the restored slice, filters and sort from its tab rather than another tab's browser URL", async () => {
  window.history.replaceState({}, "", "/catalogs/other?f.book=other&sort=other");
  const requests: URL[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.includes("/list/catalogs/")) return response({ rows: [], hasMore: false, nextCursor: null });
    requests.push(url);
    return response({ rows: [], total: 0, nextCursor: null, hasMore: false });
  }));
  const change = vi.fn();
  const path = "/information-registers/book_prices?mode=latest&at=2026-11-16&f.book=b7&sort=book&dir=asc&f.period.from=2026-10-01";
  render(<StrictMode><InformationRegisterSurface register={{ periodic: true, list }} route={{ path, change }} /></StrictMode>);
  await waitFor(() => expect(requests.length).toBeGreaterThan(0));
  for (const request of requests) {
    expect(request.searchParams.get("at")).toBe("2026-11-16T23:59:59.999999");
    expect(request.searchParams.getAll("in")).toContain("book,b7");
    expect(request.searchParams.get("sort")).toBe("book");
    expect(request.searchParams.get("dir")).toBe("asc");
    expect(request.searchParams.getAll("gte").some(value => value.startsWith("_period,"))).toBe(false);
  }
  expect(window.location.pathname + window.location.search).toBe("/catalogs/other?f.book=other&sort=other");
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("History", { exact: true }));
  const history = new URL(change.mock.calls.at(-1)![0], "http://localhost");
  expect(history.searchParams.has("at")).toBe(false);
  expect(history.searchParams.get("f.period.from")).toBe("2026-10-01");
  expect(history.searchParams.get("f.book")).toBe("b7");
});
it("searches book titles, sends the selected ID and keeps it when switching to dated values", async () => {
  const requests: URL[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.includes("/list/catalogs/")) return response({ rows: Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, description: i === 7 ? "Dune" : `Book ${i}` })), hasMore: false, nextCursor: null });
    requests.push(url);
    const selected = url.searchParams.getAll("in").includes("book,b7");
    return response({ rows: selected ? [{ id: "r7", book: "b7", bookDisplay: "Dune", period: "2026-11-01T00:00:00" }] : [], total: selected ? 1 : 0, nextCursor: null, hasMore: false });
  }));
  render(<RoutedRegister />);
  const trigger = await screen.findByRole("button", { name: /^Book$/, expanded: false });
  fireEvent.click(trigger);
  const search = await screen.findByPlaceholderText("Search…");
  fireEvent.change(search, { target: { value: "dun" } });
  const option = await screen.findByText("Dune", { exact: true });
  fireEvent.click(option);
  await waitFor(() => expect(requests.some(url => url.searchParams.getAll("in").includes("book,b7"))).toBe(true));
  expect(screen.getByPlaceholderText("Search…")).toBe(search);
  expect(new URLSearchParams(window.location.search).get("f.book")).toBe("b7");
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(screen.getByText("Latest values"));
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-11-10" } });
  await waitFor(() => expect(requests.some(url => url.searchParams.has("at") && url.searchParams.getAll("in").includes("book,b7"))).toBe(true));
  await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 50)); });
  const latestRequests = requests.filter(url => url.searchParams.has("at"));
  expect(latestRequests.length).toBeGreaterThan(0);
  expect(latestRequests.every(url => url.searchParams.getAll("in").includes("book,b7"))).toBe(true);
  expect(latestRequests.at(-1)?.searchParams.get("at")).toBe("2026-11-10T23:59:59.999999");
  const beforeReturn = requests.length;
  fireEvent.click(screen.getByText("History", { exact: true }));
  await waitFor(() => expect(requests.slice(beforeReturn).some(url => !url.searchParams.has("at") && url.searchParams.getAll("in").includes("book,b7"))).toBe(true));
  expect(screen.queryByRole("button", { name: /^New$/ })).toBeNull();
});
