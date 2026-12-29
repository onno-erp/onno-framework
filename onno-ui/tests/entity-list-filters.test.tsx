import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EntityListView, type ListDescriptor } from "@/components/lists/entity-list";
import { OptionsFacet, SearchChip } from "@/components/lists/list-facets";
import { applyListOptions } from "@/lib/entity-customizations";
import { queryClient } from "@/lib/query";

vi.mock("@/lib/presence-store", () => ({ useViewersById: () => new Map() }));
vi.mock("@/components/maps/list-map-view", () => ({ ListMapView: () => null }));
vi.mock("maplibre-gl", () => ({ default: {}, setWorkerUrl: () => {} }));

class ResizeObserverMock { observe() {} unobserve() {} disconnect() {} }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const base: ListDescriptor = {
  kind: "catalogs", name: "Clients", title: "Clients",
  columns: [
    { columnName: "description", fieldName: "description", label: "Name", width: "", type: "text" },
    { columnName: "blacklisted", fieldName: "blacklisted", label: "Blacklisted", width: "", type: "boolean" },
    { columnName: "manager", fieldName: "manager", label: "Manager", width: "", type: "ref" },
  ],
  searchable: false, sort: { column: null, descending: false }, newUrl: null, pageSize: 20, embedded: true,
};

describe("entity list filters", () => {
  let feeds: URL[];
  let rows: Record<string, unknown>[];
  let managers: (url: URL) => Response;
  beforeEach(() => {
    queryClient.clear();
    feeds = [];
    rows = [{ id: "one", description: "First" }];
    managers = (_url: URL) => json({ rows: [], total: 0, hasMore: false, nextCursor: null });
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.toLowerCase().includes("employees")) return managers(url);
      if (url.pathname === "/api/list/catalogs/Clients") feeds.push(url);
      return json({ rows, total: rows.length, hasMore: false, nextCursor: null });
    }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("offers Yes and No for a yes/no field and asks with a typed predicate", async () => {
    render(<EntityListView list={applyListOptions({ ...base, baseWhere: { active: true } }, { filters: [{ field: "blacklisted", label: "Blocked" }] })} />);
    await screen.findByText("First");
    fireEvent.click(screen.getByRole("button", { name: "Blocked" }));
    fireEvent.click(await screen.findByRole("button", { name: "No" }));
    await waitFor(() => expect(JSON.parse(feeds.at(-1)!.searchParams.get("where")!)).toEqual({
      and: [{ active: true }, { or: [{ blacklisted: false }, { blacklisted: null }] }],
    }));
    expect(feeds.at(-1)!.searchParams.has("eq")).toBe(false);
  });

  it("warns the developer once about a filter with nothing to offer", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    applyListOptions(base, { filters: [{ field: "manager", label: "Managed by" }, { field: "blacklisted", label: "Blocked" }] });
    applyListOptions(base, { filters: [{ field: "manager", label: "Managed by" }] });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('"manager" filter of Clients');
  });

  it("finds a record past the first window by typing, and keeps its name on the chip", async () => {
    const all = [...Array.from({ length: 500 }, (_, i) => ({ id: `e${i}`, description: `Employee ${i}` })), { id: "e500", description: "Zoe Last" }];
    managers = (url) => {
      const { searchParams: q } = url;
      const found = q.has("ids") ? all.filter((r) => q.get("ids")!.split(",").includes(r.id))
        : q.has("q") ? all.filter((r) => r.description.toLowerCase().includes(q.get("q")!.toLowerCase())) : all.slice(0, 500);
      return json({ rows: found, hasMore: !q.has("ids") && !q.has("q"), nextCursor: null });
    };
    const list = applyListOptions(base, { filters: [{ field: "manager", label: "Managed by", optionsFrom: "Employees" }] });
    const view = render(<EntityListView list={list} />);
    await screen.findByText("First");
    fireEvent.click(screen.getByRole("button", { name: "Managed by" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Search Managed by" }), { target: { value: "zoe" } });
    fireEvent.click(await screen.findByRole("button", { name: "Zoe Last" }));
    await waitFor(() => expect(feeds.at(-1)!.search).toContain("e500"));
    expect(await screen.findByRole("button", { name: /Managed by.*Zoe Last/ })).toBeInTheDocument();

    // Restored rather than picked: the name is looked up.
    view.unmount();
    queryClient.clear();
    render(<EntityListView list={{ ...list, defaultFilters: { manager: ["e500"] } }} />);
    expect(await screen.findByRole("button", { name: /Managed by.*Zoe Last/ })).toBeInTheDocument();
  });

  it("walks the choices with the arrows and takes the first match on Enter", () => {
    const onChange = vi.fn();
    const options = Array.from({ length: 12 }, (_, i) => ({ value: `v${i}`, label: `Choice ${i}` }));
    render(<OptionsFacet label="Manager" options={options} multi selected={[]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Manager" }));
    const search = screen.getByRole("textbox");
    search.focus();
    fireEvent.change(search, { target: { value: "choice 1" } }); // 1, 10 and 11
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith(["v1"]);
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: "Choice 1" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(screen.getByRole("button", { name: "Choice 11" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(search).toHaveFocus();
  });

  it("clears an open search chip without closing it", () => {
    const onCommit = vi.fn();
    render(<SearchChip label="Search" value="" onCommit={onCommit} openWidth={200} />);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const field = screen.getByRole("textbox");
    field.focus();
    fireEvent.change(field, { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onCommit).toHaveBeenLastCalledWith("");
    expect(field).toHaveFocus();
    expect(screen.getByRole("button", { name: "Search" })).toHaveAttribute("aria-expanded", "true");
  });

  it("says why there are no choices", () => {
    const retry = vi.fn();
    const facet = (state?: "loading" | "failed") => <OptionsFacet label="Manager" options={[]} multi selected={[]} onChange={() => {}} state={state} onRetry={retry} />;
    const view = render(facet());
    fireEvent.click(screen.getByRole("button", { name: "Manager" }));
    expect(screen.getByText("No values to filter by")).toBeInTheDocument();
    view.rerender(facet("loading"));
    expect(screen.queryByText("No values to filter by")).toBeNull();
    view.rerender(facet("failed"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("offers to clear the filters when nothing matches", async () => {
    rows = [];
    const list = applyListOptions(base, { filters: [{ field: "blacklisted", label: "Blocked" }] });
    render(<EntityListView list={{ ...list, defaultFilters: { blacklisted: ["true"] } }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Clear filters" }));
    await screen.findByText("No records");
    expect(feeds.at(-1)!.searchParams.has("where")).toBe(false);
  });
});
