import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { changesKey } from "@/lib/entity-events";
import { queryClient } from "@/lib/query";
import { RefPickerDialog, type RefPickerDialogProps } from "@/components/fields/ref-picker-dialog";

// Opening takes three requests in a row; on a busy machine that outlasts the default second.
configure({ asyncUtilTimeout: 5000 });

vi.mock("@/lib/presence-store", () => ({ useViewersById: () => new Map() }));
vi.mock("@/components/maps/list-map-view", () => ({ ListMapView: () => null }));
vi.mock("maplibre-gl", () => ({ default: {}, setWorkerUrl: () => {} }));
class ResizeObserverMock { observe() {} unobserve() {} disconnect() {} }

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

type Row = { id: string; description: string; folder?: boolean; parent?: string | null };
const TOOLS: Row = { id: "f-tools", description: "Tools", folder: true, parent: null };
const HAND: Row = { id: "f-hand", description: "Hand", folder: true, parent: "f-tools" };
const PAINT: Row = { id: "f-paint", description: "Paint", folder: true, parent: null };
const HAMMER: Row = { id: "i-hammer", description: "Hammer", parent: "f-tools" };
const SAW: Row = { id: "i-saw", description: "Saw", parent: "f-tools" };
const LOOSE: Row = { id: "i-loose", description: "Loose", parent: null };
const ALL = [TOOLS, HAND, PAINT, HAMMER, SAW, LOOSE];

/** The server's pruned path tree for `ids` (as `/tree?ids=` answers). */
function pathTree(ids: string[]) {
  const keep = new Set<string>();
  for (const id of ids) {
    for (let r = ALL.find((x) => x.id === id); r; r = ALL.find((x) => x.id === r!.parent)) keep.add(r.id);
  }
  const build = (parent: string | null): unknown[] => ALL
    .filter((r) => keep.has(r.id) && (r.parent ?? null) === parent)
    .map((r) => ({ ...r, children: build(r.id) }));
  return build(null);
}

function descriptor(hierarchical: boolean) {
  return {
    kind: "catalogs", name: "Items", title: "Items", columns: [{ columnName: "description", label: "Name", width: "" }],
    searchable: true, sort: { column: null, descending: false }, newUrl: null, canWrite: false, actions: [], inputs: [],
    filters: [], pageSize: 50, hierarchical,
  };
}

/** A fake server: picker descriptor, the list feed (understands the clauses the dialog sends), decorate. */
function server(opts: { hierarchical?: boolean; decorate?: (ids: string[]) => unknown } = {}) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname.startsWith("/api/ui/pickers/")) return json(descriptor(!!opts.hierarchical));
    if (url.pathname === "/api/ref-options/decorate") {
      const body = JSON.parse(String(init?.body)) as { ids: string[] };
      return json(opts.decorate ? opts.decorate(body.ids) : { offered: body.ids, decorations: {} });
    }
    if (url.pathname === "/api/catalogs/Items/children" && url.searchParams.get("folders") === "true") {
      const parent = url.searchParams.get("parent");
      return json({
        rows: ALL.filter((r) => r.folder && (r.parent ?? null) === parent)
          .map((r) => ({ ...r, hasChildFolders: ALL.some((c) => c.folder && c.parent === r.id) })),
        nextCursor: null,
        hasMore: false,
      });
    }
    if (url.pathname === "/api/catalogs/Items/tree") {
      return json(pathTree((url.searchParams.get("ids") ?? "").split(",").filter(Boolean)));
    }
    if (url.pathname === "/api/list/catalogs/Items") {
      const ids = url.searchParams.get("ids");
      if (ids) return json({ rows: ALL.filter((r) => r.id === ids), hasMore: false, nextCursor: null });
      const q = url.searchParams.get("q");
      let rows = ALL;
      const parent = parentOf(whereOf(url));
      if (parent !== undefined) rows = rows.filter((r) => (r.parent ?? null) === parent);
      if (q) rows = rows.filter((r) => r.description.toLowerCase().includes(q.toLowerCase()));
      return json({ rows, hasMore: false, nextCursor: null });
    }
    return json({});
  });
}

type Where = Record<string, unknown> & { and?: Where[] };
const whereOf = (url: URL): Where | null => JSON.parse(url.searchParams.get("where") ?? "null") as Where | null;
/** The folder a `where` scopes to (`{ parent }`, possibly inside an `and`), undefined when none. */
function parentOf(where: Where | null): string | null | undefined {
  if (!where) return undefined;
  if ("parent" in where) return where.parent as string | null;
  for (const w of where.and ?? []) {
    const p = parentOf(w);
    if (p !== undefined) return p;
  }
  return undefined;
}

const calls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.map((c) => new URL(String(c[0]), "http://localhost"));
const feedCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  calls(fetchMock).filter((u) => u.pathname === "/api/list/catalogs/Items" && !u.searchParams.get("ids"));

function open(props: Partial<RefPickerDialogProps> = {}) {
  const onPick = vi.fn();
  const onClose = vi.fn();
  render(<RefPickerDialog open onClose={onClose} onPick={onPick} fieldLabel="Item" targetKind="catalog"
    targetName="Items" {...props} />);
  return { onPick, onClose };
}

const pickRow = (text: string) => {
  const grid = document.querySelector("[data-onno-picker]") as HTMLElement;
  return within(grid).getAllByText(text).map((el) => el.closest("[data-onno-pick-row]")).find(Boolean) as HTMLElement;
};

describe("reference picker dialog (#411)", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
  });
  afterEach(() => { cleanup(); queryClient.clear(); vi.unstubAllGlobals(); });

  it("lists the target under the field's fixed where and picks on double click", async () => {
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    const { onPick, onClose } = open({ where: { region: "north" } });

    await waitFor(() => expect(pickRow("Hammer")).toBeTruthy());
    expect(screen.getByRole("heading")).toHaveTextContent("Select: Item");
    expect(screen.getByText("The list is limited by this field's conditions")).toBeInTheDocument();
    expect(feedCalls(fetchMock).every((u) => u.searchParams.get("filter") === null)).toBe(true);
    expect(feedCalls(fetchMock).every((u) => JSON.stringify(whereOf(u)) === '{"region":"north"}')).toBe(true);
    expect(screen.getByLabelText("Search")).toHaveFocus();

    fireEvent.doubleClick(pickRow("Saw"));
    expect(onPick).toHaveBeenCalledWith("i-saw", expect.objectContaining({ id: "i-saw" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("enables Select only for a highlighted row and picks it", async () => {
    vi.stubGlobal("fetch", server());
    const { onPick } = open();
    await waitFor(() => expect(pickRow("Hammer")).toBeTruthy());
    const select = screen.getByRole("button", { name: "Select" });
    expect(select).toBeDisabled();

    fireEvent.click(pickRow("Hammer"));
    expect(select).toBeEnabled();
    fireEvent.click(select);
    expect(onPick).toHaveBeenCalledWith("i-hammer", expect.anything());
  });

  it("navigates folders with a double click and the breadcrumbs, and searches across them", async () => {
    const fetchMock = server({ hierarchical: true });
    vi.stubGlobal("fetch", fetchMock);
    const { onPick } = open({ where: { active: true } });

    await waitFor(() => expect(pickRow("Tools")).toBeTruthy());
    expect(screen.queryByText("Hammer")).toBeNull();
    expect(whereOf(feedCalls(fetchMock).at(-1)!)).toEqual({ and: [{ active: true }, { parent: null }] });

    fireEvent.doubleClick(pickRow("Tools")); // a folder opens, it is not picked
    await waitFor(() => expect(pickRow("Hammer")).toBeTruthy());
    expect(onPick).not.toHaveBeenCalled();
    // the folder's own highlight does not survive the navigation
    expect(screen.getByRole("button", { name: "Select" })).toBeDisabled();
    const crumbs = screen.getByRole("navigation", { name: "Folders" });
    expect(within(crumbs).getByText("Tools")).toHaveAttribute("aria-current", "location");

    fireEvent.click(within(crumbs).getByText("Items"));
    await waitFor(() => expect(pickRow("Loose")).toBeTruthy());

    const beforeSearch = feedCalls(fetchMock).length;
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "saw" } });
    await waitFor(() => expect(pickRow("Saw")).toBeTruthy());
    const searched = feedCalls(fetchMock).at(-1)!;
    expect(whereOf(searched)).toEqual({ active: true });
    expect(searched.searchParams.get("q")).toBe("saw");
    // Removing the folder scope must not briefly load every record before applying the query.
    expect(feedCalls(fetchMock).slice(beforeSearch).every((u) => u.searchParams.get("q") === "saw")).toBe(true);
  });

  it("draws an expand arrow only on folders that hold sub-folders", async () => {
    vi.stubGlobal("fetch", server({ hierarchical: true }));
    open();
    const tree = await screen.findByRole("tree");
    await within(tree).findByText("Tools");
    const node = (name: string) => within(tree).getByText(name).closest("li") as HTMLElement;
    expect(node("Tools").querySelector("[data-onno-tree-toggle]")).not.toBeNull();
    expect(node("Paint").querySelector("[data-onno-tree-toggle]")).toBeNull();
    expect(node("Paint")).not.toHaveAttribute("aria-expanded");
  });

  it("shows where each hit lives while a search spans every folder", async () => {
    const fetchMock = server({ hierarchical: true });
    vi.stubGlobal("fetch", fetchMock);
    open();
    await waitFor(() => expect(pickRow("Tools")).toBeTruthy());
    expect(screen.queryByText("Location")).toBeNull();

    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "a" } });
    await waitFor(() => expect(screen.getByText("Location")).toBeInTheDocument());
    await waitFor(() => expect(within(pickRow("Hammer")).getByText("Tools")).toBeInTheDocument());
    // one path request for the whole window, not one per row
    const treeCalls = calls(fetchMock).filter((u) => u.pathname === "/api/catalogs/Items/tree");
    expect(treeCalls).toHaveLength(1);
    expect(treeCalls[0].searchParams.get("ids")?.split(",")).toEqual(expect.arrayContaining(["i-hammer", "i-saw"]));
  });

  it("names the highlighted record beside the actions", async () => {
    vi.stubGlobal("fetch", server());
    open();
    await waitFor(() => expect(pickRow("Hammer")).toBeTruthy());
    fireEvent.click(pickRow("Hammer"));
    expect(document.querySelector("[data-onno-picker-status]")).toHaveTextContent("Selected: Hammer");
  });

  it("highlights the first hit of a search, so typing is enough to pick", async () => {
    vi.stubGlobal("fetch", server());
    open();
    await waitFor(() => expect(pickRow("Hammer")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "saw" } });
    await waitFor(() => expect(pickRow("Saw")).toHaveAttribute("data-onno-selected", "true"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Select" })).toBeEnabled());
  });

  it("offers a retry when the target's list cannot be read", async () => {
    let fail = true;
    const base = server();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => fail && String(input).includes("/api/ui/pickers/")
      ? new Response("{}", { status: 500 }) : base(input, init)));
    open();
    const retry = await screen.findByRole("button", { name: /Try again|Retry/ });
    fail = false;
    fireEvent.click(retry);
    await waitFor(() => expect(pickRow("Hammer")).toBeTruthy());
  });

  it("shows a folder tree whose nodes open their folder", async () => {
    vi.stubGlobal("fetch", server({ hierarchical: true }));
    open();
    const tree = await screen.findByRole("tree");
    const toolsNode = await within(tree).findByText("Tools");
    fireEvent.click(toolsNode);
    await waitFor(() => expect(pickRow("Hammer")).toBeTruthy());
  });

  it("opens in the current value's folder with that value highlighted and selectable", async () => {
    const fetchMock = server({ hierarchical: true });
    vi.stubGlobal("fetch", fetchMock);
    open({ value: "i-saw" });

    await waitFor(() => expect(pickRow("Saw")).toHaveAttribute("data-onno-selected", "true"));
    expect(feedCalls(fetchMock).at(-1)?.searchParams.get("focus")).toBe("i-saw");
    expect(whereOf(feedCalls(fetchMock).at(-1)!)).toEqual({ parent: "f-tools" });
    // the whole path came from one request, not one lookup per level
    expect(calls(fetchMock).filter((u) => u.pathname === "/api/catalogs/Items/tree")).toHaveLength(1);
    expect(calls(fetchMock).some((u) => u.searchParams.get("ids") && u.pathname.startsWith("/api/list/"))).toBe(false);
    await waitFor(() => expect(screen.getByRole("button", { name: "Select" })).toBeEnabled());
  });

  it("hides what the field's PickerOptions filter out and keeps disabled rows unselectable", async () => {
    vi.stubGlobal("fetch", server({
      decorate: (ids) => ({
        offered: ids.filter((id) => id !== "i-saw"),
        decorations: { "i-hammer": { disabled: true, badge: "Busy", reason: "Booked", tone: "danger" } },
      }),
    }));
    const { onPick } = open({ optionContext: { ownerKind: "document", ownerName: "Rentals", fieldPath: "item", formValues: {} } });

    await waitFor(() => expect(screen.getByText("Busy")).toBeInTheDocument());
    expect(screen.queryByText("Saw")).toBeNull();
    fireEvent.doubleClick(pickRow("Hammer"));
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(pickRow("Hammer"));
    expect(screen.getByRole("button", { name: "Select" })).toBeDisabled();
  });

  it("keeps values picked in sibling rows visible but unselectable", async () => {
    vi.stubGlobal("fetch", server());
    const { onPick } = open({ excludedIds: ["i-loose"] });
    await waitFor(() => expect(pickRow("Loose")).toHaveAttribute("aria-disabled", "true"));
    expect(screen.getByText("Already selected")).toBeInTheDocument();
    fireEvent.doubleClick(pickRow("Loose"));
    expect(onPick).not.toHaveBeenCalled();
  });

  it("lets a press outside close an open popup first, then the picker", async () => {
    vi.stubGlobal("fetch", server());
    const { onClose } = open();
    await waitFor(() => expect(pickRow("Hammer")).toBeTruthy());
    const portal = screen.getByRole("dialog").parentElement!.querySelector(":scope > .contents")!;
    const popup = document.createElement("div");
    popup.setAttribute("data-state", "open");
    portal.appendChild(popup);
    const pressOutside = () => {
      fireEvent.pointerDown(document.body, { button: 0, pointerType: "mouse" });
      fireEvent.mouseDown(document.body, { button: 0 });
      fireEvent.pointerUp(document.body, { button: 0, pointerType: "mouse" });
      fireEvent.mouseUp(document.body, { button: 0 });
      fireEvent.click(document.body, { button: 0 });
    };

    pressOutside();
    expect(onClose).not.toHaveBeenCalled();

    popup.remove();
    pressOutside();
    expect(onClose).toHaveBeenCalled();
  });

  it("carries the dropdown's query into its search and closes on Cancel", async () => {
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    const { onClose } = open({ initialQuery: "ham" });
    expect(screen.getByLabelText("Search")).toHaveValue("ham");
    await waitFor(() => expect(feedCalls(fetchMock).some((u) => u.searchParams.get("q") === "ham")).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
  });

  const search = (value: string) => fireEvent.change(screen.getByLabelText("Search"), { target: { value } });
  const status = () => document.querySelector("[data-onno-picker-status]");
  const select = () => screen.getByRole("button", { name: "Select" });

  it("takes Enter after a trailing space", async () => {
    vi.stubGlobal("fetch", server());
    const { onPick } = open();
    await waitFor(() => expect(pickRow("Hammer")).toBeTruthy());
    search("saw");
    await waitFor(() => expect(select()).toBeEnabled());
    search("saw ");
    screen.getByLabelText("Search").focus();
    fireEvent.keyDown(screen.getByLabelText("Search"), { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("i-saw", expect.anything());
  });

  it("drops the highlight with the rows it was in, and selects nothing while a search is pending", async () => {
    vi.stubGlobal("fetch", server());
    const { onPick } = open({ value: "i-hammer" });
    await waitFor(() => expect(status()).toHaveTextContent("Selected: Hammer"));
    expect(select()).toBeEnabled();
    search("nothing like it");
    expect(select()).toBeDisabled();
    fireEvent.doubleClick(pickRow("Saw"));
    expect(onPick).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("Hammer")).toBeNull());
    await waitFor(() => expect(status()).not.toHaveTextContent("Hammer"));
    expect(select()).toBeDisabled();
  });

  it("does not select a record the list's own filter took away", async () => {
    let answer: () => void = () => {};
    const gate = new Promise<void>((resolve) => { answer = resolve; });
    const base = server();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.startsWith("/api/ui/pickers/")) {
        return json({ ...descriptor(false), filters: [{ key: "status", column: "status", label: "Status", type: "options", options: [{ value: "new", label: "New" }] }] });
      }
      if (url.pathname === "/api/list/catalogs/Items" && url.search.includes("status")) {
        await gate;
        return json({ rows: [SAW], hasMore: false, nextCursor: null });
      }
      return base(input, init);
    }));
    open();
    await waitFor(() => expect(pickRow("Hammer")).toBeTruthy());
    fireEvent.click(pickRow("Hammer"));
    expect(select()).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: /Status/ }));
    fireEvent.click(await screen.findByText("New"));
    await waitFor(() => expect(select()).toBeDisabled());
    answer();
    await waitFor(() => expect(pickRow("Saw")).toBeTruthy());
    expect(status()).not.toHaveTextContent("Hammer");
    expect(select()).toBeDisabled();
  });

  it("highlights a search's first hit that can be picked, once the PickerOptions have answered", async () => {
    let answer: () => void = () => {};
    const gate = new Promise<void>((resolve) => { answer = resolve; });
    const base = server({
      decorate: (ids) => ({ offered: ids.filter((id) => id !== "f-hand"), decorations: { "f-paint": { disabled: true } } }),
    });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/decorate")) await gate;
      return base(input, init);
    }));
    // "a" finds Hand (not offered), Paint (disabled), Hammer and Saw.
    const { onPick } = open({ initialQuery: "a", optionContext: { ownerKind: "document", ownerName: "Rentals", fieldPath: "item", formValues: {} } });
    await waitFor(() => expect(pickRow("Hand")).toBeTruthy());
    expect(status()).not.toHaveTextContent("Hand");
    expect(select()).toBeDisabled();
    answer();
    await waitFor(() => expect(status()).toHaveTextContent("Selected: Hammer"));
    expect(screen.queryByText("Hand")).toBeNull();
    screen.getByLabelText("Search").focus();
    fireEvent.keyDown(screen.getByLabelText("Search"), { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("i-hammer", expect.anything());
  });

  const rental = { ownerKind: "document" as const, ownerName: "Rentals", fieldPath: "item", formValues: {} };

  it("stops at a failed PickerOptions request and goes on when it is retried", async () => {
    let fail = true;
    const base = server();
    let windows = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/ref-options/decorate" && fail) return new Response("{}", { status: 500 });
      if (url.pathname === "/api/list/catalogs/Items") {
        windows += 1;
        return json({ rows: [{ id: `w${windows}`, description: `Window ${windows}` }], hasMore: windows < 40, nextCursor: windows < 40 ? `c${windows}` : null });
      }
      return base(input, init);
    }));
    open({ optionContext: rental });
    const retry = await screen.findByRole("button", { name: /Try again|Retry/ });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(windows).toBe(1);
    expect(screen.queryByText("No records")).toBeNull();
    fail = false;
    fireEvent.click(retry);
    await waitFor(() => expect(pickRow("Window 1")).not.toHaveAttribute("aria-disabled"));
    expect(screen.queryByRole("button", { name: /Try again|Retry/ })).toBeNull();
  });

  it("lets go of a highlighted record that a live refresh no longer finds", async () => {
    let gone = false;
    const base = server();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      gone && String(input).includes("/api/list/catalogs/Items") ? json({ rows: [SAW, LOOSE], hasMore: false, nextCursor: null }) : base(input, init)));
    open();
    await waitFor(() => expect(pickRow("Hammer")).toBeTruthy());
    fireEvent.click(pickRow("Hammer"));
    expect(select()).toBeEnabled();
    gone = true;
    act(() => { queryClient.setQueryData(changesKey("catalogs", "Items"), { seq: 1, ids: null }); });
    await waitFor(() => expect(screen.queryByText("Hammer")).toBeNull());
    await waitFor(() => expect(status()).not.toHaveTextContent("Hammer"));
    expect(select()).toBeDisabled();
  });

  it.each([["first hit", undefined], ["field's own value", "i-saw"]])("selects no other hit when a live refresh takes the highlighted %s away", async (_, value) => {
    let gone = false;
    const base = server();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes("/api/list/catalogs/Items") && String(input).includes("q=")
        ? json({ rows: String(input).includes("q=sx") ? [] : gone ? [LOOSE] : [SAW, LOOSE], hasMore: false, nextCursor: null }) : base(input, init)));
    open({ value });
    await waitFor(() => expect(pickRow("Hammer")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "s" } });
    await waitFor(() => expect(screen.queryByText("Hammer")).toBeNull());
    await waitFor(() => expect(pickRow("Saw")).toHaveAttribute("data-onno-selected", "true"));
    gone = true;
    act(() => { queryClient.setQueryData(changesKey("catalogs", "Items"), { seq: 2, ids: null }); });
    await waitFor(() => expect(screen.queryByText("Saw")).toBeNull());
    await waitFor(() => expect(status()).not.toHaveTextContent("Saw"));
    expect(document.querySelector("[data-onno-pick-row]")).toBeTruthy();
    expect(select()).toBeDisabled();

    // Asked again after another search, it is a new search: its first hit is taken.
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "sx" } });
    await waitFor(() => expect(document.querySelector("[data-onno-pick-row]")).toBeNull());
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "s" } });
    await waitFor(() => expect(status()).toHaveTextContent("Loose"));
  });

  it("takes the first hit again when the hits are sorted anew", async () => {
    let gone = false;
    const base = server();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      gone && String(input).includes("/api/list/catalogs/Items") ? json({ rows: [LOOSE], hasMore: false, nextCursor: null }) : base(input, init)));
    open({ initialQuery: "s" });
    await waitFor(() => expect(select()).toBeEnabled());
    expect(status()).not.toHaveTextContent("Loose");
    gone = true;
    fireEvent.click(screen.getByRole("button", { name: /^Name/ }));
    await waitFor(() => expect(status()).toHaveTextContent("Loose"));
  });

  it("returns to the field's own value when the search is cleared", async () => {
    vi.stubGlobal("fetch", server());
    open({ value: "i-saw" });
    await waitFor(() => expect(status()).toHaveTextContent("Saw"));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "ham" } });
    await waitFor(() => expect(status()).toHaveTextContent("Hammer"));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "" } });
    await waitFor(() => expect(status()).toHaveTextContent("Saw"));
    expect(select()).toBeEnabled();
  });

  it("moves to the first offered hit when PickerOptions hide the field's own value", async () => {
    let answer: () => void = () => {};
    const gate = new Promise<void>((resolve) => { answer = resolve; });
    const base = server({ decorate: (ids) => ({ offered: ids.filter((id) => id !== "i-saw"), decorations: {} }) });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/decorate")) await gate;
      return base(input, init);
    }));
    open({ value: "i-saw", initialQuery: "s", optionContext: rental });
    await waitFor(() => expect(pickRow("Saw")).toHaveAttribute("data-onno-selected", "true"));
    answer();
    await waitFor(() => expect(select()).toBeEnabled());
    expect(status()).not.toHaveTextContent("Saw");
  });

  it("does not name the current value before its PickerOptions have answered", async () => {
    let answer: () => void = () => {};
    const gate = new Promise<void>((resolve) => { answer = resolve; });
    const base = server({ decorate: (ids) => ({ offered: ids.filter((id) => id !== "i-hammer"), decorations: {} }) });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/decorate")) await gate;
      return base(input, init);
    }));
    open({ value: "i-hammer", optionContext: rental });
    await waitFor(() => expect(pickRow("Hammer")).toHaveAttribute("data-onno-selected", "true"));
    expect(status()).not.toHaveTextContent("Hammer");
    answer();
    await waitFor(() => expect(screen.queryByText("Hammer")).toBeNull());
    expect(status()).not.toHaveTextContent("Hammer");
  });

  it("tints the one row that is selected, not also the one it opened on", async () => {
    const base = server();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes("focus=") ? json({ rows: ALL, hasMore: false, nextCursor: null, focus: "i-hammer" }) : base(input, init)));
    open({ value: "i-hammer" });
    await waitFor(() => expect(status()).toHaveTextContent("Selected: Hammer"));
    fireEvent.click(pickRow("Saw"));
    expect(document.querySelectorAll("[data-onno-focused], [data-onno-selected]")).toHaveLength(1);
    expect(pickRow("Saw")).toHaveAttribute("data-onno-selected", "true");
  });

  it("says why a highlighted record cannot be taken instead of calling it selected", async () => {
    vi.stubGlobal("fetch", server({ decorate: (ids) => ({ offered: ids, decorations: { "i-hammer": { disabled: true, reason: "Booked" } } }) }));
    open({ optionContext: rental });
    await waitFor(() => expect(pickRow("Hammer")).toHaveAttribute("title", "Booked"));
    fireEvent.click(pickRow("Hammer"));
    expect(status()).toHaveTextContent("Hammer · Booked");
    expect(status()).not.toHaveTextContent("Selected");
  });
});
