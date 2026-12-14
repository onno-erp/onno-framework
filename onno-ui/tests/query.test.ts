import { afterEach, describe, expect, it, vi } from "vitest";
import type { UiEvent } from "@/lib/types";

let emit: (event: UiEvent) => void = () => {};
vi.mock("@/lib/ui-event-bus", () => ({
  subscribeUiEvents: (listener: (event: UiEvent) => void) => {
    emit = listener;
    return () => {};
  },
}));

const { queryClient, queryKeys, startQueryInvalidation, invalidateEntity } = await import("@/lib/query");
const { useEntityEvents } = await import("@/hooks/use-entity-events");
const { routeTarget } = await import("@/lib/entity-events");
const { setModel } = await import("@/lib/model-store");
const { act, cleanup, renderHook } = await import("@testing-library/react");

const model = {
  entities: [
    { kind: "documents", name: "sales_orders", logicalName: "Sales Orders", title: "Sales Orders", context: "", route: "/documents/sales_orders", canWrite: true },
    { kind: "registers", name: "stock", logicalName: "Stock", title: "Stock", context: "", route: "/registers/stock", canWrite: false },
  ],
  informationRegisters: [],
  constants: [],
} as unknown as import("@/lib/app-model").AppModel;

/** What a component keeping its own view of `entity` hears, in order. */
function listen(entity: string) {
  const heard: (readonly string[] | null)[] = [];
  const hook = renderHook(() => useEntityEvents(routeTarget(entity), (ids) => heard.push(ids)));
  return { heard, unmount: hook.unmount };
}

describe("live query invalidation", () => {
  afterEach(() => {
    cleanup();
    queryClient.clear();
    vi.useRealTimers();
  });

  it("shares one change and query key across route spellings, SSE and commands (#247)", async ({ onTestFinished }) => {
    vi.useFakeTimers();
    setModel(model);
    onTestFinished(startQueryInvalidation());
    const views = ["sales_orders", "SalesOrders", "SALES_ORDERS", "salesorders"].map(name => listen(`documents/${name}`));
    const key = queryKeys.records("Sales Orders");
    queryClient.setQueryData(key, []);
    invalidateEntity("/documents/SalesOrders", ["a"]);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    queryClient.setQueryData(key, []);
    for (const entityName of ["Sales Orders", "SALES_ORDERS"]) {
      emit({ type: "updated", entityType: "document", entityName, id: "b" });
    }
    await act(async () => vi.advanceTimersByTimeAsync(150));
    for (const view of views) expect(view.heard).toEqual([["a"], ["b"]]);
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it("prefers the exact logical name when different kinds have the same normalized name", () => {
    setModel({ ...model, entities: [
      { ...model.entities[0], kind: "catalogs", name: "foo_bar", logicalName: "FooBar", route: "/catalogs/foo_bar" },
      { ...model.entities[0], kind: "documents", name: "foobar", logicalName: "Foobar", route: "/documents/foobar" },
    ] });
    const catalog = listen("catalogs/foo_bar");
    const doc = listen("documents/foobar");
    const catalogKey = queryKeys.records("FooBar");
    const docKey = queryKeys.records("Foobar");
    queryClient.setQueryData(catalogKey, []);
    queryClient.setQueryData(docKey, []);
    invalidateEntity("Foobar", ["d"]);
    expect(queryClient.getQueryState(docKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(catalogKey)?.isInvalidated).toBe(false);
    expect(doc.heard).toEqual([["d"]]);
    expect(catalog.heard).toEqual([]);
  });

  it("cancels pending view and query updates when the stream stops, including custom delays", ({ onTestFinished }) => {
    vi.useFakeTimers();
    const stop = startQueryInvalidation();
    const view = listen("documents/orders");
    const delayed = vi.fn();
    renderHook(() => useEntityEvents({ kind: "documents", name: "orders" }, delayed, { debounce: 200 }));
    const key = queryKeys.records("Orders");
    queryClient.setQueryData(key, []);
    const change = { type: "updated", entityType: "document", entityName: "Orders", id: "a" };
    emit(change);
    stop();
    vi.advanceTimersByTime(250);
    expect(view.heard).toEqual([]);
    expect(delayed).not.toHaveBeenCalled();
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
    onTestFinished(startQueryInvalidation());
    emit({ ...change, id: "b" });
    vi.advanceTimersByTime(200);
    expect(view.heard).toEqual([["b"]]);
    expect(delayed.mock.calls).toEqual([[["b"]]]);
  });

  it("ignores unrelated event kinds even with the same entity name and id", async ({ onTestFinished }) => {
    vi.useFakeTimers();
    setModel(model);
    onTestFinished(startQueryInvalidation());
    const doc = listen("documents/sales_orders");
    const key = queryKeys.records("Sales Orders");
    queryClient.setQueryData(key, []);
    for (const entityType of ["catalog", "page", "tag", "comment", "presence", "unknown"]) {
      emit({ type: "updated", entityType, entityName: "Sales Orders", id: "a" });
    }
    await act(async () => vi.advanceTimersByTimeAsync(150));
    expect(doc.heard).toEqual([]);
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
  });

  it("batches each entity independently without a model, including acronyms and digits", async ({ onTestFinished }) => {
    vi.useFakeTimers();
    onTestFinished(startQueryInvalidation());
    const list = listen("catalogs/c_r_m_inbox2_items");
    emit({ type: "updated", entityType: "catalog", entityName: "CRMInbox2Items", id: "a" });
    await act(async () => vi.advanceTimersByTimeAsync(75));
    emit({ type: "updated", entityType: "document", entityName: "Other", id: "b" });
    await act(async () => vi.advanceTimersByTimeAsync(40));
    expect(list.heard).toEqual([["a"]]);
  });

  it("only replays a pending burst within the subscriber's debounce window", ({ onTestFinished }) => {
    vi.useFakeTimers();
    onTestFinished(startQueryInvalidation());
    const target = { kind: "documents", name: "Orders" } as const;
    const change = { type: "updated", entityType: "document", entityName: "Orders" };
    emit({ ...change, id: "a" });
    emit({ ...change, id: "b" });
    vi.advanceTimersByTime(50);
    const list = listen("documents/orders");
    const expired = vi.fn();
    renderHook(() => useEntityEvents(target, expired, { debounce: 40 }));
    vi.advanceTimersByTime(50);
    expect(list.heard).toEqual([["a", "b"]]);
    expect(expired).not.toHaveBeenCalled();
    const late = listen("documents/orders");
    vi.advanceTimersByTime(100);
    expect(late.heard).toEqual([]);
  });

  it("uses the requested debounce once, keeps every id and gives collection changes priority", ({ onTestFinished }) => {
    vi.useFakeTimers();
    onTestFinished(startQueryInvalidation());
    const immediate = vi.fn();
    const batched = vi.fn();
    const target = { kind: "documents", name: "Orders" } as const;
    renderHook(() => useEntityEvents(target, immediate, { debounce: 0 }));
    renderHook(() => useEntityEvents(target, batched, { debounce: 40 }));
    const change = (type: string, id: string) => emit({ type, id, entityType: "document", entityName: "Orders" });
    change("updated", "a");
    change("posted", "a");
    vi.advanceTimersByTime(20);
    change("unposted", "b");
    expect(immediate).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(39);
    expect(batched).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(batched.mock.calls).toEqual([[["a", "b"]]]);
    change("updated", "a");
    change("deleted", "b");
    change("updated", "c");
    vi.advanceTimersByTime(40);
    expect(batched.mock.calls).toEqual([[["a", "b"]], [null]]);
  });

  it("cancels work on target changes, disable and unmount, and keeps the latest callback", ({ onTestFinished }) => {
    vi.useFakeTimers();
    onTestFinished(startQueryInvalidation());
    const received = vi.fn();
    const change = (id: string) => emit({ type: "updated", id, entityType: "catalog", entityName: "Rooms" });
    const hook = renderHook(({ id, version }) => useEntityEvents(
      id ? { kind: "catalogs", name: "rooms", id } : null,
      ids => received(version, ids),
    ), { initialProps: { id: "a", version: 1 } });
    change("a");
    hook.rerender({ id: "b", version: 2 });
    change("a");
    vi.advanceTimersByTime(150);
    expect(received).not.toHaveBeenCalled();
    change("b");
    hook.rerender({ id: "b", version: 3 });
    vi.advanceTimersByTime(100);
    expect(received.mock.calls).toEqual([[3, ["b"]]]);
    change("b");
    hook.rerender({ id: "", version: 4 });
    vi.advanceTimersByTime(150);
    hook.rerender({ id: "b", version: 5 });
    change("b");
    hook.unmount();
    vi.advanceTimersByTime(150);
    expect(received).toHaveBeenCalledTimes(1);
  });

  it("treats a posting wildcard as a collection refresh for both register kinds only", ({ onTestFinished }) => {
    vi.useFakeTimers();
    setModel({ ...model, informationRegisters: [
      { logicalName: "Exchange Rates", name: "exchange_rates", title: "Rates", context: "", periodic: true },
    ] });
    onTestFinished(startQueryInvalidation());
    const balances = listen("registers/stock");
    const rates = listen("information-registers/ExchangeRates");
    const embedded = listen("registers/embedded");
    const docs = listen("documents/sales_orders");
    const key = ["onno", "Exchange Rates", "slice-last"];
    queryClient.setQueryData(key, []);
    const change = { type: "changed", entityName: "*", id: "posting-document" };
    emit({ ...change, entityType: "page" });
    emit({ ...change, entityType: "document" });
    vi.advanceTimersByTime(150);
    expect(balances.heard).toEqual([]);
    expect(rates.heard).toEqual([]);
    emit({ ...change, entityType: "register" });
    vi.advanceTimersByTime(150);
    expect(balances.heard).toEqual([null]);
    expect(rates.heard).toEqual([null]);
    expect(embedded.heard).toEqual([null]);
    expect(docs.heard).toEqual([]);
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it("tells an entity's subscribers which records changed in place, by route or logical name", async () => {
    vi.useFakeTimers();
    setModel(model);
    const stop = startQueryInvalidation();
    const byRoute = listen("documents/sales_orders");
    const byName = listen("documents/Sales Orders");
    const other = listen("registers/stock");

    // Two in-place changes in one burst arrive as one change naming both records.
    emit({ type: "updated", entityType: "document", entityName: "Sales Orders", id: "o1" });
    emit({ type: "posted", entityType: "document", entityName: "Sales Orders", id: "o2" });
    await act(async () => vi.advanceTimersByTimeAsync(150));
    expect(byRoute.heard).toEqual([["o1", "o2"]]);
    expect(byName.heard).toEqual([["o1", "o2"]]);
    expect(other.heard).toEqual([]);

    // A create changes the set itself: subscribers reload.
    emit({ type: "created", entityType: "document", entityName: "Sales Orders", id: "o3" });
    await act(async () => vi.advanceTimersByTimeAsync(150));
    expect(byRoute.heard).toEqual([["o1", "o2"], null]);

    // Posting's register wildcard reaches every register, not the documents.
    emit({ type: "changed", entityType: "register", entityName: "*" });
    await act(async () => vi.advanceTimersByTimeAsync(150));
    expect(other.heard).toEqual([null]);
    expect(byRoute.heard).toHaveLength(2);

    byRoute.unmount(); byName.unmount(); other.unmount();
    setModel(null);
    stop();
  });

  it("matches an entity the model doesn't offer by its route", async () => {
    vi.useFakeTimers();
    const stop = startQueryInvalidation();
    const list = listen("catalogs/crm_conversations");
    emit({ type: "updated", entityType: "catalog", entityName: "CrmConversations", id: "c1" });
    await act(async () => vi.advanceTimersByTimeAsync(150));
    expect(list.heard).toEqual([["c1"]]);
    list.unmount();
    stop();
  });

  it("invalidates only the changed entity's queries, coalescing bursts", () => {
    vi.useFakeTimers();
    const stop = startQueryInvalidation();
    queryClient.setQueryData(queryKeys.records("Orders"), [{ id: "1" }]);
    queryClient.setQueryData(queryKeys.records("Books"), [{ id: "2" }]);

    emit({ type: "changed", entityType: "document", entityName: "Orders" });
    emit({ type: "posted", entityType: "document", entityName: "Orders" });
    vi.advanceTimersByTime(150);

    expect(queryClient.getQueryState(queryKeys.records("Orders"))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(queryKeys.records("Books"))?.isInvalidated).toBe(false);
    stop();
  });

  it("keeps the broad query fallback without a model but only notifies register views", () => {
    vi.useFakeTimers();
    const stop = startQueryInvalidation();
    const books = listen("catalogs/books");
    const stock = listen("registers/stock");
    queryClient.setQueryData(queryKeys.records("Books"), []);

    emit({ type: "presence", entityType: "presence", entityName: "Books" });
    vi.advanceTimersByTime(150);
    expect(queryClient.getQueryState(queryKeys.records("Books"))?.isInvalidated).toBe(false);

    emit({ type: "changed", entityType: "register", entityName: "*" });
    vi.advanceTimersByTime(150);
    expect(queryClient.getQueryState(queryKeys.records("Books"))?.isInvalidated).toBe(true);
    expect(books.heard).toEqual([]);
    expect(stock.heard).toEqual([null]);
    stop();
  });
});
