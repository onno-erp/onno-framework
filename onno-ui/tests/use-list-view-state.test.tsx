import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ListColumn } from "@/components/lists/entity-list";
import { queryClient } from "@/lib/query";
import { moveVisibleColumn, resizeColumn, toggleColumn } from "@/lib/list-view-state";
import { VIEW_STATE_SAVE_DELAY_MS, useListViewState } from "@/lib/use-list-view-state";

const toastError = vi.fn();
vi.mock("@/components/ui/toast", () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }));

const col = (field: string, width = ""): ListColumn => ({ columnName: field, fieldName: field, label: field, width });
const available = [col("number"), col("customer"), col("total"), col("note")];
const developer = [col("number"), col("customer"), col("total")];

type Call = { url: string; method: string; body?: string; keepalive?: boolean };
let calls: Call[];
let saved: unknown;
let failGet: boolean;

function stubFetch() {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method, body: init?.body as string | undefined, keepalive: init?.keepalive });
    if (method === "GET") {
      if (failGet) return new Response("{}", { status: 500 });
      return new Response(JSON.stringify({ key: "documents/orders", state: saved }), { headers: { "Content-Type": "application/json" } });
    }
    return new Response(null, { status: 204 });
  }));
}

const fields = (cols: readonly ListColumn[]) => cols.map((c) => c.fieldName);
const writes = () => calls.filter((c) => c.method !== "GET");

describe("useListViewState", () => {
  beforeEach(() => {
    queryClient.clear();
    saved = null;
    failGet = false;
    toastError.mockReset();
    stubFetch();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("without a view key keeps changes for the session and never calls the server", () => {
    const { result } = renderHook(() => useListViewState({ available, developer, enabled: true }));
    expect(result.current.columns).toBe(developer);
    expect(result.current.persistent).toBe(false);
    act(() => result.current.update((l) => toggleColumn(l, "note", true)));
    expect(fields(result.current.columns)).toEqual(["number", "customer", "total", "note"]);
    expect(result.current.customized).toBe(true);
    expect(calls).toEqual([]);
  });

  it("loads the saved layout for its key", async () => {
    saved = { version: 1, views: [{ id: "default", columns: [{ field: "total", width: 150 }, { field: "number" }] }] };
    const { result } = renderHook(() => useListViewState({ viewKey: "documents/orders", available, developer, enabled: true }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(fields(result.current.columns)).toEqual(["total", "number", "customer"]);
    expect(result.current.columns[0].width).toBe("150");
    expect(calls[0]).toMatchObject({ url: "/api/ui/view-state/documents/orders", method: "GET" });
  });

  it("applies changes at once and saves them in one debounced PUT", async () => {
    const { result } = renderHook(() => useListViewState({ viewKey: "documents/orders", available, developer, enabled: true }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    vi.useFakeTimers();
    act(() => result.current.update((l) => resizeColumn(l, "total", 210)));
    act(() => result.current.update((l) => moveVisibleColumn(l, "total", "number")));
    expect(fields(result.current.columns)).toEqual(["total", "number", "customer"]);
    expect(writes()).toEqual([]);

    await act(async () => { vi.advanceTimersByTime(VIEW_STATE_SAVE_DELAY_MS); });
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ method: "PUT", url: "/api/ui/view-state/documents/orders" });
    expect(JSON.parse(writes()[0].body!).views[0].columns[0]).toEqual({ field: "total", width: 210 });
  });

  it("reset drops a pending save, deletes the state and shows the developer's default", async () => {
    saved = { version: 1, views: [{ id: "default", columns: [{ field: "note" }] }] };
    const { result } = renderHook(() => useListViewState({ viewKey: "documents/orders", available, developer, enabled: true }));
    await waitFor(() => expect(result.current.customized).toBe(true));
    vi.useFakeTimers();
    act(() => result.current.update((l) => resizeColumn(l, "note", 90)));
    act(() => result.current.reset());
    await act(async () => { vi.advanceTimersByTime(VIEW_STATE_SAVE_DELAY_MS * 2); });
    expect(writes().map((c) => c.method)).toEqual(["DELETE"]);
    expect(result.current.columns).toBe(developer);
    expect(result.current.customized).toBe(false);
  });

  it("flushes a pending save when the list unmounts", async () => {
    const { result, unmount } = renderHook(() => useListViewState({ viewKey: "catalogs/books", available, developer, enabled: true }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.update((l) => toggleColumn(l, "customer", false)));
    unmount();
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ method: "PUT", keepalive: true });
  });

  it("when disabled ignores the saved state and offers no changes", () => {
    saved = { version: 1, views: [{ id: "default", columns: [{ field: "note" }] }] };
    const { result } = renderHook(() => useListViewState({ viewKey: "documents/orders", available, developer, enabled: false }));
    act(() => result.current.update((l) => toggleColumn(l, "note", true)));
    expect(result.current.columns).toBe(developer);
    expect(calls).toEqual([]);
  });

  it("falls back to the default silently when the state cannot be loaded", async () => {
    failGet = true;
    const { result } = renderHook(() => useListViewState({ viewKey: "documents/orders", available, developer, enabled: true }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.columns).toBe(developer);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("an invalid key keeps the state for the session only", () => {
    const { result } = renderHook(() => useListViewState({ viewKey: "bad key", available, developer, enabled: true }));
    expect(result.current.persistent).toBe(false);
    act(() => result.current.update((l) => toggleColumn(l, "note", true)));
    expect(calls).toEqual([]);
  });

  it("reports a failed save once", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) =>
      (init?.method ?? "GET") === "GET"
        ? new Response(JSON.stringify({ key: "k", state: null }), { headers: { "Content-Type": "application/json" } })
        : new Response(JSON.stringify({ message: "View state is too large" }), { status: 413, headers: { "Content-Type": "application/json" } })));
    const { result, unmount } = renderHook(() => useListViewState({ viewKey: "k", available, developer, enabled: true }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.update((l) => toggleColumn(l, "note", true)));
    unmount();
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(toastError).toHaveBeenCalledWith("View state is too large");
  });
});
