import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRecordRelations } from "@/components/entities/record-relations";
import { RecordForm } from "@/components/entities/record-form";
import { invalidateEntity, queryClient } from "@/lib/query";
import { setModel } from "@/lib/model-store";
import type { AppModel } from "@/lib/app-model";

const specs = { offers: { entity: "Offers", via: "supplier", columns: ["price"], sort: "-price" } };
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
const first = Array.from({ length: 500 }, (_, i) => ({ id: `offer-${i}`, price: 1000 - i }));

vi.mock("@/components/actions/record-actions", () => ({ RecordActions: () => null }));

function renderSupplier(viaReadOnly: boolean) {
  const writes: unknown[] = [];
  const attributes = [
    { fieldName: "supplier", readOnly: viaReadOnly, javaType: "Ref" },
    { fieldName: "price", javaType: "String", displayName: "Price" },
    { fieldName: "active", readOnly: true, javaType: "Boolean", displayName: "Active" },
    { fieldName: "token", readOnly: true, secret: true, javaType: "String", displayName: "Token" },
  ];
  const offers = [{ id: "A", price: "First" }, { id: "B", price: "Second", active: null, token: "__SECRET_SET__" }];
  vi.stubGlobal("fetch", vi.fn(async (url: string, opts?: RequestInit) => {
    if (url.startsWith("/api/ui/view/")) return json({ form: { meta: { attributes } } });
    if (url.startsWith("/api/list/")) return json({ rows: writes.length ? offers.slice(1) : offers, hasMore: false });
    if (url.endsWith("/validate")) return json({ fieldErrors: {}, formErrors: [] });
    if (opts?.method === "PUT") {
      writes.push(JSON.parse(String(opts.body)));
      return json({ id: "s1", description: "Saved" });
    }
    if (url === "/api/catalogs/suppliers/s1") return json({ id: "s1", description: "Reloaded" });
    throw new Error(`Unexpected request: ${url}`);
  }));
  render(<RecordForm form={{
    kind: "catalogs", name: "suppliers", id: "s1", meta: { name: "Suppliers", attributes: [] },
    initial: { id: "s1", description: "Supplier" }, relations: { offers: { entity: "Offers", via: "supplier" } },
  }} />);
  return writes;
}

beforeEach(() => {
  setModel({ entities: [{ kind: "catalogs", name: "offers", logicalName: "Offers", title: "Offers", route: "/catalogs/offers", canWrite: true }], informationRegisters: [], constants: [] } as unknown as AppModel);
  queryClient.setDefaultOptions({ queries: { retry: false } });
});
afterEach(() => { cleanup(); queryClient.clear(); queryClient.setDefaultOptions({ queries: { retry: 1, staleTime: 30000, refetchOnWindowFocus: false } }); vi.unstubAllGlobals(); });

it("keeps existing links editable but prevents adding one through a protected via field", async () => {
  renderSupplier(true);
  const last = await screen.findByDisplayValue("Second");
  expect(last).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Add row" })).not.toBeInTheDocument();
  fireEvent.keyDown(last, { key: "Enter" });
  expect(screen.getAllByRole("button", { name: /Remove row/ })).toHaveLength(2);
});

it("omits protected relation values and forgets the deleted link after a successful save", async () => {
  const writes = renderSupplier(false);
  await screen.findByDisplayValue("Second");
  expect(screen.getByRole("button", { name: "Add row" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Remove row 1" }));
  expect(screen.getByRole("button", { name: "Undo remove" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  await screen.findByDisplayValue("Saved");
  expect(screen.queryByRole("button", { name: "Undo remove" })).not.toBeInTheDocument();
  await waitFor(() => expect(screen.queryByDisplayValue("First")).not.toBeInTheDocument());
  expect(writes[0]).toEqual(expect.objectContaining({
    "@relations": [{ entity: "Offers", via: "supplier", rows: [{ id: "B", price: "Second" }] }],
  }));
});

it("keeps a pending relation removal until Reload discards both the draft and Undo", async () => {
  const writes = renderSupplier(false);
  await screen.findByDisplayValue("First");
  fireEvent.click(screen.getByRole("button", { name: "Remove row 1" }));
  act(() => invalidateEntity("catalogs/suppliers", ["s1"]));
  const reload = await screen.findByText("Reload");
  expect(screen.getByRole("button", { name: "Undo remove" })).toBeEnabled();
  expect(screen.queryByDisplayValue("First")).not.toBeInTheDocument();
  fireEvent.click(reload);
  await screen.findByDisplayValue("Reloaded");
  expect(await screen.findByDisplayValue("First")).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Undo remove" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  await screen.findByDisplayValue("Saved");
  expect(writes[0]).not.toHaveProperty("@relations");
});

it("loads every relation page before allowing an edit and preserves the last link in the save payload", async () => {
  let finish!: (response: Response) => void;
  const fetcher = vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.startsWith("/api/ui/view")) return json({ form: { meta: { attributes: [{ fieldName: "price", javaType: "BigDecimal", displayName: "Price" }] } } });
    if (url.searchParams.has("cursor")) return new Promise<Response>((resolve) => { finish = resolve; });
    return json({ rows: first, hasMore: true, nextCursor: "page-2" });
  });
  vi.stubGlobal("fetch", fetcher);
  const { result } = renderHook(() => useRecordRelations(specs, "supplier-1", vi.fn()));
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url.includes("cursor=page-2"))).toBe(true));
  expect(result.current.relations[0].loaded).toBe(false);
  expect(result.current.payload()).toEqual([]);
  await act(async () => finish(json({ rows: [{ id: "offer-500", price: 500 }], hasMore: false, nextCursor: null })));
  await waitFor(() => expect(result.current.relations[0].loaded).toBe(true));
  expect(result.current.relations[0].rows).toHaveLength(501);
  act(() => result.current.setRows("offers", result.current.relations[0].rows.map((row, i) => i === 0 ? { ...row, price: 9999 } : row)));
  expect(result.current.payload()[0].rows).toHaveLength(501);
  expect(result.current.payload()[0].rows.at(-1)).toEqual({ id: "offer-500", price: 500 });
  for (const [input] of fetcher.mock.calls.filter(([url]) => url.startsWith("/api/list/"))) {
    const params = new URL(input, "http://localhost").searchParams;
    expect(JSON.parse(params.get("where")!)).toEqual({ supplier: { eq: "supplier-1" } });
    expect(params.get("sort")).toBe("price");
    expect(params.get("dir")).toBe("desc");
  }
});

it.each(["missing cursor", "repeated cursor", "failed page"])("never offers a partial replacement after a %s", async (failure) => {
  const fetcher = vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.startsWith("/api/ui/view")) return json({ form: { meta: { attributes: [{ fieldName: "price", javaType: "BigDecimal" }] } } });
    if (failure === "failed page" && url.searchParams.has("cursor")) return new Response("Unavailable", { status: 503 });
    return json({ rows: first, hasMore: true, nextCursor: failure === "missing cursor" ? null : "same-cursor" });
  });
  vi.stubGlobal("fetch", fetcher);
  const { result } = renderHook(() => useRecordRelations(specs, "supplier-1", vi.fn()));
  await waitFor(() => expect(queryClient.getQueryState(["onno", "Offers", "relation-rows", "supplier", "supplier-1", "-price"])?.status).toBe("error"));
  expect(result.current.relations[0].loaded).toBe(false);
  expect(result.current.relations[0].rows).toEqual([]);
  act(() => result.current.setRows("offers", [{ id: "offer-0", price: 42 }]));
  expect(result.current.payload()).toEqual([]);
});

it("loads document relations through every page with the same sort and owner scope", async () => {
  setModel({ entities: [{ kind: "documents", name: "offers", logicalName: "Offers", title: "Offers", route: "/documents/offers", canWrite: true }], informationRegisters: [], constants: [] } as unknown as AppModel);
  const fetcher = vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.startsWith("/api/ui/view")) return json({ form: { meta: { attributes: [{ fieldName: "price", javaType: "BigDecimal" }] } } });
    const last = url.searchParams.has("cursor");
    return json({ rows: [{ id: last ? "second" : "first", price: 1 }], hasMore: !last, nextCursor: last ? null : "next" });
  });
  vi.stubGlobal("fetch", fetcher);
  const { result } = renderHook(() => useRecordRelations(specs, "supplier-1", vi.fn()));
  await waitFor(() => expect(result.current.relations[0].loaded).toBe(true));
  expect(result.current.relations[0].rows.map((row) => row.id)).toEqual(["first", "second"]);
  const requests = fetcher.mock.calls.filter(([url]) => url.startsWith("/api/list/documents/offers"));
  expect(requests).toHaveLength(2);
  for (const [input] of requests) {
    const params = new URL(input, "http://localhost").searchParams;
    expect(params.get("sort")).toBe("price");
    expect(params.get("dir")).toBe("desc");
    expect(JSON.parse(params.get("where")!)).toEqual({ supplier: { eq: "supplier-1" } });
  }
});
