import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StrictMode, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { InformationRegisterSurface } from "@/components/lists/information-register-surface";
import type { ListDescriptor } from "@/components/lists/entity-list";
import { queryClient } from "@/lib/query";
import { MobileNavigationFrame } from "@/components/shell/mobile-navigation-frame";
import { activeTab, changeTabRoute, tabForPath, type Workspace } from "@/views/workspace-navigation";

vi.mock("@/lib/presence-store", () => ({ useViewersById: () => new Map() }));
vi.mock("@/components/maps/list-map-view", () => ({ ListMapView: () => null }));
vi.mock("maplibre-gl", () => ({ default: {}, setWorkerUrl: () => {} }));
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
    setRoute(current => ({ path, key: replace || current.path.split("?")[0] === path.split("?")[0] ? current.key : path }));
  } }} />;
}
function MobileRoutedRegister() {
  const path = "/information-registers/book_prices";
  const [workspace, setWorkspace] = useState<Workspace>(() => ({
    panes: [{ id: "main", activePath: path, tabs: [tabForPath(path)] }], focused: "main", sizes: [1],
  }));
  const pane = workspace.panes[0];
  const textList: ListDescriptor = { ...list, columns: [{ columnName: "book", fieldName: "book", label: "Book", width: "1fr", type: "text" }],
    filters: [{ key: "book", column: "book", label: "Book", type: "contains", options: [] }] };
  return <MobileNavigationFrame path={pane.activePath} pageKey={activeTab(pane)?.renderKey}
    roots={[path]} navigation={<nav>Workspace navigation</nav>} back={vi.fn()} backLabel="Back"
    render={route => <InformationRegisterSurface register={{ periodic: true, list: textList }} route={{ path: route, change: (next, replace) => {
      window.history[replace ? "replaceState" : "pushState"]({}, "", next);
      setWorkspace(current => changeTabRoute(current, route, next, replace));
    } }} />} />;
}
beforeEach(() => {
  window.history.replaceState({}, "", "/information-registers/book_prices");
  vi.stubGlobal("ResizeObserver", ResizeObserverMock);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  window.history.replaceState({}, "", "/");
});
it.each([390, 900])("keeps editing the active mobile register after a filter route replacement at width %i", async width => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width: 767px") ? width < 768 : query.includes("min-width: 768px") ? width >= 768 : false,
    addEventListener() {}, removeEventListener() {},
  }));
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    const filter = url.searchParams.getAll("like").find(value => value.startsWith("book,"))?.slice(5) ?? "all";
    return response({ rows: [{ id: "price", book: `Result ${filter}` }], total: 1, hasMore: false, nextCursor: null });
  }));
  const view = render(<MobileRoutedRegister />);
  const activePage = () => view.container.querySelector<HTMLElement>('[data-slide-page][aria-hidden="false"]')!;
  await waitFor(() => expect(within(activePage()).getByText("Result all", { exact: true })).toBeInTheDocument());
  fireEvent.click(within(activePage().querySelector<HTMLElement>("[data-filter-rail]")!).getByRole("button", { name: "Book" }));
  const editor = await screen.findByPlaceholderText(/^Book…?$/);
  fireEvent.change(editor, { target: { value: "Dune" } });
  await waitFor(() => expect(within(activePage()).getByText("Result Dune", { exact: true })).toBeInTheDocument());
  fireEvent.change(editor, { target: { value: "Dune2" } });
  await waitFor(() => expect(within(activePage()).getByText("Result Dune2", { exact: true })).toBeInTheDocument());
  expect(screen.getByPlaceholderText(/^Book…?$/)).toBe(editor);
  expect(new URLSearchParams(window.location.search).get("f.book")).toBe("Dune2");
  expect(view.container.querySelectorAll("[data-slide-page]")).toHaveLength(1);
});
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
    expect(request.searchParams.getAll("ge").some(value => value.startsWith("_period,"))).toBe(false);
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
  fireEvent.change(screen.getByLabelText("Date", { selector: "input" }), { target: { value: "2026-11-10" } });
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
it("restores a retained period filter when switching to History after mounting on a dated slice", async () => {
  window.history.replaceState({}, "", "/information-registers/book_prices?mode=latest&at=2026-11-16&f.book=b7&f.period.from=2026-10-01");
  const requests: URL[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.includes("/list/catalogs/")) return response({ rows: [], hasMore: false, nextCursor: null });
    requests.push(url);
    return response({ rows: [], total: 0, nextCursor: null, hasMore: false });
  }));
  render(<StrictMode><RoutedRegister /></StrictMode>);
  await waitFor(() => expect(requests.some(url => url.searchParams.get("at") === "2026-11-16T23:59:59.999999")).toBe(true));
  expect(requests.every(url => !url.searchParams.getAll("ge").some(value => value.startsWith("_period,")))).toBe(true);
  const beforeHistory = requests.length;
  fireEvent.click(screen.getByText("History", { exact: true }));
  await waitFor(() => expect(requests.slice(beforeHistory).some(url =>
    !url.searchParams.has("at")
    && url.searchParams.getAll("ge").includes("_period,2026-10-01")
    && url.searchParams.getAll("in").includes("book,b7")
  )).toBe(true));
  expect(requests.slice(beforeHistory).every(url => url.searchParams.getAll("ge").includes("_period,2026-10-01"))).toBe(true);
  expect(new URLSearchParams(window.location.search).get("f.period.from")).toBe("2026-10-01");
});
