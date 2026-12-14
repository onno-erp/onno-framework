import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setUnauthorizedHandler } from "@/lib/api";
import { count, sum } from "@/lib/measure";
import { clearModel, setModel } from "@/lib/model-store";
import { invalidateEntity, queryClient } from "@/lib/query";

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  loading: vi.fn(() => "loading-1"),
  dismiss: vi.fn(),
}));

const timeRangeState = vi.hoisted(() => ({
  range: { kind: "absolute" as const, from: "2026-01-01T00:00:00", to: "2026-02-01T00:00:00" },
}));

vi.mock("@/components/ui/toast", () => ({ toast }));
vi.mock("@/lib/presence-store", () => ({ useViewersById: () => new Map() }));
vi.mock("@/components/maps/list-map-view", () => ({ ListMapView: () => null }));
vi.mock("@/components/maps/map-view", () => ({ MapView: () => <div data-testid="map-view" /> }));
vi.mock("maplibre-gl", () => ({ default: {}, setWorkerUrl: () => {} }));
vi.mock("@/providers/time-range-provider", () => ({
  useTimeRange: () => ({
    range: timeRangeState.range,
    granularity: "auto",
    setAbsolute: () => {},
  }),
}));
vi.mock("@/components/ui/animated-number", () => ({
  AnimatedNumber: ({ value }: { value: string }) => <span data-testid="headline">{value}</span>,
}));
vi.mock("@/components/widgets/trend-line", () => ({
  TrendLine: ({ data }: { data: Array<{ value: number }> }) => (
    <div data-testid="trend-line">{data.map((d) => d.value).join(",")}</div>
  ),
}));

import { CommentThread } from "@/components/collaboration/comments";
import { EntityListView, type ListDescriptor } from "@/components/lists/entity-list";
import { EntityMap } from "@/components/maps/entity-map";
import { Chart } from "@/components/widgets/chart";
import { Gauge } from "@/components/widgets/gauge";
import { RecentRecords } from "@/components/widgets/recent-records";
import { Sparkline } from "@/components/widgets/sparkline";
import { Stat } from "@/components/widgets/stat";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function seedModel() {
  setModel({
    user: { username: "u", displayName: "U", avatarUrl: "", roles: [], permissions: [], unrestricted: false },
    roles: [],
    features: { comments: true, notifications: false },
    informationRegisters: [],
    constants: [],
    entities: [
      {
        kind: "documents",
        name: "orders",
        logicalName: "Orders",
        title: "Orders",
        context: "",
        route: "/documents/orders",
        canWrite: true,
      },
      {
        kind: "catalogs",
        name: "stores",
        logicalName: "Stores",
        title: "Stores",
        context: "",
        route: "/catalogs/stores",
        canWrite: true,
      },
    ],
  });
}

function ordersList(): ListDescriptor {
  return {
    kind: "documents",
    name: "orders",
    title: "Orders",
    pageSize: 50,
    searchable: true,
    sort: { column: null, descending: false },
    newUrl: null,
    canWrite: false,
    columns: [{ columnName: "number", label: "Number", width: "" }],
  };
}

beforeEach(() => {
  queryClient.clear();
  queryClient.setDefaultOptions({ queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: false } });
  timeRangeState.range = { kind: "absolute", from: "2026-01-01T00:00:00", to: "2026-02-01T00:00:00" };
  seedModel();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.values(toast).forEach((fn) => { if (typeof fn === "function" && "mockClear" in fn) fn.mockClear(); });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  queryClient.setDefaultOptions({ queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 } });
  clearModel();
  setUnauthorizedHandler(null);
  vi.unstubAllGlobals();
});

describe("loading, error and empty states across data components", () => {
  it("Stat: shows skeleton while loading, inline error with silent read on failure, keeps data on background failure, and surfaces errors on param change", async () => {
    const first = deferred<Response>();
    let failRange = true;
    let failRefresh = false;
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("from=2026-02-01")) {
        return Promise.resolve(failRange
          ? json(500, { message: "Range down" })
          : json(200, { buckets: [{ key: null, value: 84 }], truncated: false }));
      }
      if (failRefresh) return Promise.resolve(json(500, { message: "Refresh down" }));
      return fetchMock.mock.calls.length === 1
        ? first.promise
        : Promise.resolve(json(200, { buckets: [{ key: null, value: 42 }], truncated: false }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(<Stat title="Orders" measure={count("Orders")} trend={false} compare={false} />);

    expect(screen.getByLabelText("Loading…")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("0")).toBeNull();

    await act(async () => { first.resolve(json(500, { message: "Server down" })); });

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this data.");
    expect(toast.error).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("headline")).toHaveTextContent("42");

    // Failed background refresh on the same query keeps the last good figure.
    failRefresh = true;
    await act(async () => { invalidateEntity("Orders"); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(screen.getByTestId("headline")).toHaveTextContent("42");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();

    // Switching parameters (time range) surfaces the error instead of showing the old range's placeholderData.
    timeRangeState.range = { kind: "absolute", from: "2026-02-01T00:00:00", to: "2026-03-01T00:00:00" };
    rerender(<Stat title="Orders" measure={count("Orders")} trend={false} compare={false} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this data.");

    failRange = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("headline")).toHaveTextContent("84");
  });

  it("Sparkline and Gauge: show skeleton while loading, inline error without toast on failure, and retry", async () => {
    const sparkPending = deferred<Response>();
    const gaugePending = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (url.includes("groupBy=date")) {
        return fetchCalls.spark++ === 0
          ? sparkPending.promise
          : Promise.resolve(json(200, { buckets: [{ key: "2026-01-01T00:00:00", value: 7 }], truncated: false }));
      }
      return fetchCalls.gauge++ === 0
        ? gaugePending.promise
        : Promise.resolve(json(200, { buckets: [{ key: null, value: 80 }], truncated: false }));
    }));
    const fetchCalls = { spark: 0, gauge: 0 };

    const { unmount } = render(<Sparkline title="Daily" measure={count("Orders")} />);
    expect(screen.getAllByLabelText("Loading…").length).toBeGreaterThan(0);

    await act(async () => { sparkPending.resolve(json(500, { message: "Boom" })); });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this data.");
    expect(toast.error).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("headline")).toHaveTextContent("7");
    unmount();

    render(<Gauge title="Goal" measure={count("Orders")} target={100} />);
    expect(screen.getByLabelText("Loading…")).toHaveAttribute("aria-busy", "true");

    await act(async () => { gaugePending.resolve(json(500, { message: "Boom" })); });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this data.");
    expect(toast.error).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("headline")).toHaveTextContent("80");
    expect(screen.getByText(/80% of/)).toBeTruthy();
  });

  it("Chart: shows truncated notice, keeps last good data on background failure, and surfaces errors when parameters change", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("from=2026-02-01")) {
        return failRange ? json(500, { message: "Range error" }) : json(200, {
          buckets: [{ key: "2026-02-02T00:00:00", value: 99 }],
          truncated: false,
        });
      }
      if (failRefresh) return json(500, { message: "Background refresh error" });
      return json(200, {
        buckets: [{ key: "2026-01-02T00:00:00", value: 15 }],
        truncated: true,
      });
    });
    let failRefresh = false;
    let failRange = true;
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(<Chart title="Revenue" measure={sum("Orders", "total")} />);
    expect(await screen.findByTestId("headline")).toHaveTextContent("15");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing part of the data: there are more groups than the chart can load."
    );

    // Background refresh failure on the same query keeps the existing chart without toasts.
    failRefresh = true;
    await act(async () => { invalidateEntity("Orders"); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("headline")).toHaveTextContent("15");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();

    // Switching parameters (time range) must NOT show the previous range's placeholderData on failure.
    timeRangeState.range = { kind: "absolute", from: "2026-02-01T00:00:00", to: "2026-03-01T00:00:00" };
    rerender(<Chart title="Revenue" measure={sum("Orders", "total")} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this data.");
    expect(screen.queryByTestId("headline")).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();

    failRange = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("headline")).toHaveTextContent("99");
  });

  it("EntityMap: shows skeleton while loading, inline error on failure without toast, and retries", async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(json(200, {
        rows: [{ id: "s-1", description: "Main Store", lat: 55.75, lng: 37.61 }],
        hasMore: false,
        nextCursor: null,
      }));
    vi.stubGlobal("fetch", fetchMock);

    render(<EntityMap title="Stores" entity="Stores" lat="lat" lng="lng" />);
    expect(screen.getByLabelText("Loading…")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("No locations yet")).toBeNull();

    await act(async () => { pending.resolve(json(500, { message: "Map error" })); });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this data.");
    expect(toast.error).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("map-view")).toBeTruthy();
  });

  it("RecentRecords: reads via api layer silently, keeps rows on failed live refresh, and retries initial failures", async () => {
    const pending = deferred<Response>();
    let call = 0;
    const fetchMock = vi.fn((url: string) => {
      if (url.startsWith("/api/ui/view/")) return Promise.resolve(json(200, {}));
      if (!url.startsWith("/api/list/")) return Promise.resolve(json(200, {}));
      call += 1;
      if (call === 1) return pending.promise;
      if (call === 2) return Promise.resolve(json(200, {
        rows: [{ id: "o-1", number: "O-1", date: "2026-01-10T00:00:00" }],
        hasMore: false,
      }));
      return Promise.resolve(json(500, { message: "Refresh failed" }));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<RecentRecords title="Recent orders" entity="Orders" />);
    expect(screen.getAllByLabelText("Loading…").length).toBeGreaterThan(0);
    expect(screen.queryByText("No records")).toBeNull();

    await act(async () => { pending.resolve(json(500, { message: "Initial failed" })); });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this data.");
    expect(toast.error).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("O-1")).toBeTruthy();

    // Failed live refresh preserves the existing rows.
    await act(async () => { invalidateEntity("Orders"); });
    await waitFor(() => expect(call).toBe(3));
    expect(screen.getByText("O-1")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("EntityListView: shows ListLoadError with retry on failed first window, clears stale count, and triggers session recovery on 401", async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    let mode: "ok" | "500" | "401" | "ok-after" = "ok";
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("/api/commands/")) return json(200, { commands: [], state: {} });
      if (mode === "500") return json(500, { message: "Feed down" });
      if (mode === "401") return json(401, { message: "Unauthorized" });
      return json(200, {
        rows: mode === "ok"
          ? [{ id: "o-1", number: "O-1" }, { id: "o-2", number: "O-2" }]
          : [{ id: "o-3", number: "O-3" }],
        total: mode === "ok" ? 2 : 1,
        hasMore: false,
        nextCursor: null,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(<EntityListView list={ordersList()} state={{ search: "", onSearchChange: () => {} }} />);
    expect(await screen.findByText("O-1")).toBeTruthy();
    expect(screen.getByText("Rows: 2")).toBeTruthy();

    // Soft live refresh failure keeps rows on screen.
    mode = "500";
    await act(async () => { invalidateEntity("documents/orders"); });
    await waitFor(() => expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("count=exact")).length).toBeGreaterThanOrEqual(2));
    expect(screen.getByText("O-1")).toBeTruthy();

    // Hard query change that fails clears stale count and renders ListLoadError instead of "No records".
    rerender(<EntityListView list={ordersList()} state={{ search: "missing", onSearchChange: () => {} }} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the records.");
    expect(screen.queryByText("No records")).toBeNull();
    expect(screen.queryByText("Rows: 2")).toBeNull();

    // Retry recovers.
    mode = "ok-after";
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("O-3")).toBeTruthy();
    expect(screen.getByText("Rows: 1")).toBeTruthy();

    // 401 invokes session recovery handler and shows ListLoadError.
    mode = "401";
    rerender(<EntityListView list={ordersList()} state={{ search: "expired", onSearchChange: () => {} }} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the records.");
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("EntityListView with toolbarPlacement=\"renderer\" passes loadFailed and retryLoad while keeping toolbar", async () => {
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.startsWith("/api/commands/")) return json(200, { commands: [], state: {} });
      if (fail) return json(500, { message: "Feed down" });
      return json(200, { rows: [{ id: "o-1", number: "O-1" }], total: 1, hasMore: false, nextCursor: null });
    }));
    const list: ListDescriptor = { ...ordersList(), custom: { label: "Custom", defaultView: true } };
    render(
      <EntityListView
        list={list}
        toolbarPlacement="renderer"
        renderer={({ toolbar, loadFailed, retryLoad, rows }) => (
          <div>
            {toolbar}
            {loadFailed ? (
              <div role="alert">
                <span>Custom error</span>
                <button type="button" onClick={retryLoad}>Retry custom</button>
              </div>
            ) : (
              <div>{rows.map((r) => String(r.number)).join(",")}</div>
            )}
          </div>
        )}
      />
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Custom error");
    expect(screen.getByRole("button", { name: "Table" })).toBeTruthy();

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry custom" }));
    expect(await screen.findByText("O-1")).toBeTruthy();
  });

  it("CommentThread: shows inline loadError with retry instead of empty-thread prompt on failure", async () => {
    let commentAttempt = 0;
    const fetchMock = vi.fn((url: string) => {
      if (url === "/api/events") return new Promise<Response>(() => {});
      if (!url.startsWith("/api/comments/")) return Promise.resolve(json(200, {}));
      commentAttempt += 1;
      if (commentAttempt === 1) return Promise.resolve(json(500, { message: "Comments failed" }));
      return Promise.resolve(json(200, {
        rows: [{
          id: "c-1",
          authorName: "Mara",
          authorAvatarUrl: null,
          body: "Loaded after retry",
          parentId: null,
          mentions: [],
          reactions: [],
          createdAt: "2026-11-17T09:00:00Z",
          editedAt: null,
          mine: false,
          canDelete: false,
        }],
        nextCursor: null,
        hasMore: false,
      }));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<CommentThread target={{ kind: "documents", name: "orders", id: "o-1" }} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the comments.");
    expect(screen.queryByText(/No comments yet/i)).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Loaded after retry")).toBeTruthy();
  });
});
