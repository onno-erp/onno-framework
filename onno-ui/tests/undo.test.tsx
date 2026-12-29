import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/components/ui/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));

import { RecordForm, type FormDescriptor } from "@/components/entities/record-form";
import { RecordActions } from "@/components/actions/record-actions";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { setModel } from "@/lib/model-store";
import { listenForNavigation } from "@/lib/navigation";
import { queryClient, usePostDocument, useUnpostDocument } from "@/lib/query";
import { QuickCreateProvider, useQuickCreate, type QuickCreate } from "@/lib/quick-create";
import { toastUndoable, undo, useUndoShortcuts } from "@/lib/undo";
import { undoHistory, undoTogether, type UndoEntry } from "@/lib/undo-history";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const change = (steps: string, what = "updated") =>
  ({ "@undo": { steps, records: [{ change: what, kind: "documents", name: "orders", id: "1", title: "SO-0007" }] } });

/** Every body posted to /api/undo, and what the server answers. */
let sent: string[][];
let answer: () => Response | Promise<Response>;
/** Whether writes are answered without a way back. */
let plain = false;
/** Whether posting takes the record out of the caller's sight: its answer is then `@undo` alone. */
let hides = false;
let version = 0;

beforeEach(() => {
  sent = [];
  plain = false;
  hides = false;
  answer = () => json(change(`back ${sent.length}`));
  Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/undo") {
      sent.push(JSON.parse(String(init?.body)).steps);
      return answer();
    }
    if (url.endsWith("/validate")) return json({ valid: true, fieldErrors: {}, formErrors: [] });
    version++;
    const written = change(`${init?.method} ${version}`);
    if (/\/(un)?post$|\?repost=true$/.test(url)) {
      delete (written["@undo"] as { steps?: string }).steps;
      if (hides) return json({ "@undo": { records: [] } });
    }
    return json({ id: "1", ok: 1, failed: [], total: 1, ...(plain ? {} : written) });
  }));
  version = 0;
});

afterEach(() => {
  cleanup();
  undoHistory.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function Shortcuts() {
  useUndoShortcuts();
  return <><input aria-label="search" /><input type="checkbox" aria-label="tick" /></>;
}
const press = (key: string, options: KeyboardEventInit = {}, target: Element = document.body) =>
  fireEvent.keyDown(target, { key, metaKey: true, ...options });

it("takes changes back latest first, and does them again", async () => {
  render(<Shortcuts />);
  expect(await api.updateDocument("orders", "1", {})).toMatchObject({ id: "1" });
  await api.createDocument("orders", {});
  press("z");
  press("z");
  await waitFor(() => expect(sent).toEqual([["POST 2"], ["PUT 1"]]));
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2));
  expect(toast.success).toHaveBeenLastCalledWith("Undone", expect.objectContaining({ description: "SO-7" }));
  press("Z", { shiftKey: true });
  await waitFor(() => expect(sent[2]).toEqual(["back 2"]));
  press("y", { metaKey: false, ctrlKey: true });
  await waitFor(() => expect(sent[3]).toEqual(["back 1"]));
});

it("works on a Cyrillic layout and leaves text fields to the browser", async () => {
  render(<Shortcuts />);
  await api.deleteDocument("orders", "1");
  expect(press("z", {}, screen.getByLabelText("search"))).toBe(true);
  expect(press("я", { code: "KeyZ" }, screen.getByLabelText("tick"))).toBe(false);
  await waitFor(() => expect(sent).toEqual([["DELETE 1"]]));
});

it("takes several writes of one action back together", async () => {
  render(<Shortcuts />);
  await undoTogether(async (undo) => {
    await api.updateDocument("orders", "1", {}, { undo });
    await api.createDocument("orders", {}, { undo });
  });
  press("z");
  await waitFor(() => expect(sent).toEqual([["POST 2", "PUT 1"]]));
});

it("waits for an action that is still writing, and keeps what a failed one wrote", async () => {
  render(<Shortcuts />);
  let goOn = () => {};
  const paused = new Promise<void>((resolve) => { goOn = resolve; });
  const action = undoTogether(async (undo) => {
    await api.updateDocument("orders", "1", {}, { undo });
    await paused;
    await api.createDocument("orders", {}, { undo });
    throw new Error("the third write failed");
  });
  await waitFor(() => expect(version).toBe(1));
  press("z");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(sent).toEqual([]);
  goOn();
  await expect(action).rejects.toThrow("the third write failed");
  await waitFor(() => expect(sent).toEqual([["POST 2", "PUT 1"]]));
});

it("a batch of many requests is one action", async () => {
  render(<Shortcuts />);
  await api.batchDelete("documents", "orders", Array.from({ length: 1001 }, (_, i) => String(i)));
  press("z");
  await waitFor(() => expect(sent).toEqual([["POST 3", "POST 2", "POST 1"]]));
  expect(undoHistory.top()).toBeUndefined();
});

const held = () => {
  let release = () => {};
  const until = new Promise<void>((resolve) => { release = resolve; });
  return { until, release };
};
/** Lets the writes to these paths wait, or fail. */
const intercept = (path: string, before: () => Promise<void | Response>) => {
  const real = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const instead = url.endsWith(path) ? await before() : undefined;
    return instead ?? real(url, init);
  });
};

/** A definite no: nothing was written. */
const refuse = () => Promise.resolve(json({ code: "validation", detail: "Not today" }, 422));

it("keeps an action open until every write it started is answered", async () => {
  render(<Shortcuts />);
  const slow = held();
  intercept("/orders/slow", () => slow.until);
  intercept("/orders/bad", refuse);
  await expect(undoTogether((undo) => Promise.all(["1", "bad", "slow"].map((id) => api.deleteDocument("orders", id, { undo })))))
    .rejects.toThrow();
  press("z");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(sent).toEqual([]);
  slow.release();
  await waitFor(() => expect(sent).toEqual([["DELETE 2", "DELETE 1"]]));
});

it("waits for a single write too instead of taking back the one before", async () => {
  render(<Shortcuts />);
  await api.updateDocument("orders", "1", {});
  const slow = held();
  intercept("/orders/slow", () => slow.until);
  const write = api.deleteDocument("orders", "slow");
  press("z");
  slow.release();
  await write;
  await waitFor(() => expect(sent).toEqual([["DELETE 2"]]));
});

it("offers nothing of an action that goes on writing after it is over", async () => {
  render(<Shortcuts />);
  let entry!: UndoEntry;
  await undoTogether(async (undo) => { entry = undo; await api.updateDocument("orders", "1", {}, { undo }); });
  await api.updateDocument("orders", "2", {}, { undo: entry });
  press("z");
  await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("This change can't be undone", expect.anything()));
  expect(undoHistory.top()).toBeUndefined();
  // Also once the user has been told.
  await api.updateDocument("orders", "3", {}, { undo: entry });
  expect(undoHistory.top()?.blocked).toBe(true);
  expect(sent).toEqual([]);
});

it("keeps a batch of many requests in its action when another write fails first", async () => {
  render(<Shortcuts />);
  const slow = held();
  intercept("/orders/batch-delete", () => slow.until);
  intercept("/orders/bad", refuse);
  let batch!: Promise<unknown>;
  await expect(undoTogether((undo) => {
    batch = api.batchDelete("documents", "orders", Array.from({ length: 501 }, (_, i) => String(i)), { undo });
    return Promise.all([batch, api.deleteDocument("orders", "bad", { undo })]);
  })).rejects.toThrow();
  press("z");
  slow.release();
  await batch;
  await waitFor(() => expect(sent).toEqual([["POST 2", "POST 1"]]));
});

it("offers nothing of a closed action once it starts another write", async () => {
  render(<Shortcuts />);
  let entry!: UndoEntry;
  await undoTogether(async (undo) => { entry = undo; await api.updateDocument("orders", "1", {}, { undo }); });
  const slow = held();
  intercept("/orders/slow", () => slow.until);
  const late = api.deleteDocument("orders", "slow", { undo: entry });
  press("z");
  await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("This change can't be undone", expect.anything()));
  slow.release();
  await late;
  expect(sent).toEqual([]);
});

it.each([
  ["no answer", () => Promise.reject(new TypeError("offline"))],
  ["an unreadable one", () => Promise.resolve(new Response("<html>", { status: 200 }))],
  ["one from a proxy", () => Promise.resolve(new Response("", { status: 504 }))],
])("offers nothing of an action when a write got %s", async (_, lost) => {
  render(<Shortcuts />);
  intercept("/orders/2/post", lost);
  await undoTogether(async (undo) => {
    await api.updateDocument("orders", "1", {}, { undo });
    await expect(api.postDocument("orders", "2", { undo })).rejects.toThrow();
  });
  press("z");
  await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("This change can't be undone", expect.anything()));
  expect(sent).toEqual([]);
});

it("a delete answers with nothing", async () => {
  expect(await api.deleteDocument("orders", "1")).toBeUndefined();
  expect(await api.deleteCatalogItem("books", "1")).toBeUndefined();
});

it("does not offer what an action that was given up still writes", async () => {
  vi.useFakeTimers();
  try {
    const slow = held();
    intercept("/orders/slow", () => slow.until);
    const action = undoTogether((undo) => api.deleteDocument("orders", "slow", { undo }));
    await vi.advanceTimersByTimeAsync(60_000);
    await undo();
    expect(toast.warning).toHaveBeenLastCalledWith("This change can't be undone", expect.anything());
    slow.release();
    await action;
    expect(undoHistory.top()?.blocked).toBe(true);
    await undo();
    expect(sent).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("an undo the server never answers does not block the next session", async () => {
  await api.updateDocument("orders", "1", {});
  answer = () => new Promise(() => {});
  void undo();
  await waitFor(() => expect(sent).toHaveLength(1));
  undoHistory.clear();
  answer = () => json(change("back"));
  await api.updateDocument("orders", "2", {});
  await undo();
  expect(sent).toHaveLength(2);
});

it("offers nothing of an action with a write that cannot be taken back, and says so", async () => {
  render(<Shortcuts />);
  await api.updateDocument("orders", "0", {});
  await undoTogether(async (undo) => {
    await api.updateDocument("orders", "1", {}, { undo });
    await api.postDocument("orders", "1", { undo });
    toastUndoable("Posted", undo);
  });
  expect(toast.success).toHaveBeenLastCalledWith("Posted");
  press("z");
  await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("This change can't be undone",
    expect.objectContaining({ description: "SO-7" })));
  expect(sent).toEqual([]);
  press("z");
  await waitFor(() => expect(sent).toEqual([["PUT 1"]]));
});

it("offers nothing of an action that saved and reposted a posted document", async () => {
  await undoTogether(async (undo) => {
    await api.updateDocument("orders", "1", {}, { undo });
    await api.updateAndRepostDocument("orders", "2", {}, { undo });
    toastUndoable("Saved", undo);
  });
  expect(toast.success).toHaveBeenLastCalledWith("Saved");
  await undo();
  expect(toast.warning).toHaveBeenCalledWith("This change can't be undone", expect.anything());
  expect(sent).toEqual([]);
});

it("offers no undo for a posted document saved from its form", async () => {
  const initial = { ...form.initial, posted: true };
  render(<><Shortcuts /><RecordForm form={{ ...form, meta: { ...form.meta, postable: true }, initial }} /></>);
  fireEvent.change(screen.getByDisplayValue("old"), { target: { value: "new" } });
  fireEvent.click(screen.getByRole("button", { name: "Re-post" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Saved"));
  const writes = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PUT");
  expect(writes.map(([url]) => url)).toEqual(["/api/documents/orders/1?repost=true"]);
  await undo();
  expect(toast.warning).toHaveBeenCalledWith("This change can't be undone", expect.anything());
  expect(sent).toEqual([]);
});

it("takes an empty success for a write that nobody can vouch for", async () => {
  const normal = vi.mocked(fetch).getMockImplementation()!;
  for (const empty of [() => new Response(null, { status: 204 }), () => new Response("")]) {
    await undoTogether(async (undo) => {
      await api.updateDocument("orders", "1", {}, { undo });
      vi.mocked(fetch).mockImplementationOnce(async () => empty());
      expect(await api.deleteDocument("orders", "2", { undo })).toBeUndefined();
    });
    expect(undoHistory.top()?.blocked).toBe(true);
    await undo();
  }
  expect(sent).toEqual([]);
  // `{}` says that nothing was changed.
  vi.mocked(fetch).mockImplementation(async (url, init) => init?.method === "DELETE" ? json({}) : normal(url, init));
  await undoTogether(async (undo) => {
    await api.updateDocument("orders", "1", {}, { undo });
    await api.deleteDocument("orders", "2", { undo });
  });
  expect(undoHistory.top()?.blocked).toBe(false);
});

it.each([["Re-post", true], ["Post", false]])("%s that hides the record closes its form", async (action, posted) => {
  hides = true;
  const { paths, stop } = closed();
  render(<RecordForm form={{ ...form, meta: { ...form.meta, postable: true }, initial: { ...form.initial, posted } }} />);
  fireEvent.change(screen.getByDisplayValue("old"), { target: { value: "new" } });
  fireEvent.click(screen.getByRole("button", { name: action }));
  await waitFor(() => expect(paths).toEqual(["/documents/orders/1"]));
  expect(toast.success).toHaveBeenCalledExactlyOnceWith("Saved");
  // Until the shell has closed it, the form shows what was saved, not blank fields.
  expect(screen.getByDisplayValue("new")).toBeTruthy();
  expect(screen.getByDisplayValue("Dune")).toBeTruthy();
  stop();
});

it("a new document that posting hides is not opened", async () => {
  hides = true;
  const opened: string[] = [];
  const paths: string[] = [];
  const stop = listenForNavigation({ open: (path) => void opened.push(path), close: (path) => void paths.push(path) });
  const { id: _, ...initial } = form.initial as Record<string, unknown>;
  render(<RecordForm form={{ ...form, id: null, meta: { ...form.meta, postable: true }, initial }} />);
  fireEvent.click(screen.getByRole("button", { name: "Post" }));
  await waitFor(() => expect(paths).toEqual(["/documents/orders/new"]));
  expect(toast.success).toHaveBeenCalledExactlyOnceWith("Saved");
  expect(opened).toEqual([]);
  stop();
});

it.each(["on screen", "after leaving"])("a new document that posting hides is no longer awaited by a picker (%s)", async (where) => {
  hides = true;
  let quickCreate!: QuickCreate;
  function Picker() {
    quickCreate = useQuickCreate();
    return null;
  }
  const { id: _, ...initial } = form.initial as Record<string, unknown>;
  const ui = (open: boolean) => <QuickCreateProvider><Picker />
    {open ? <RecordForm form={{ ...form, id: null, meta: { ...form.meta, postable: true }, initial }} /> : null}</QuickCreateProvider>;
  const { rerender } = render(ui(true));
  const token = quickCreate.request("documents", "orders");
  fireEvent.click(screen.getByRole("button", { name: "Post" }));
  if (where === "after leaving") rerender(ui(false));
  await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Saved"));
  expect(quickCreate.claim("documents", "orders", token, true)).toBeNull();
  // A later create has nothing to do with that picker.
  expect(quickCreate.consume("documents", "orders", "2")).toBe(false);
});

it("the posting hooks resolve to nothing when the document is hidden", async () => {
  let post!: ReturnType<typeof usePostDocument>;
  let unpost!: ReturnType<typeof useUnpostDocument>;
  setModel({ entities: [{ kind: "documents", name: "orders", logicalName: "Orders", title: "Orders", context: "",
    route: "/documents/orders", canWrite: true }] } as never);
  function Hooks() {
    post = usePostDocument("Orders");
    unpost = useUnpostDocument("Orders");
    return null;
  }
  render(<QueryClientProvider client={queryClient}><Hooks /></QueryClientProvider>);
  await act(async () => { expect(await post.mutateAsync("1")).toMatchObject({ id: "1" }); });
  hides = true;
  await act(async () => { expect(await post.mutateAsync("1")).toBeUndefined(); });
  await act(async () => { expect(await unpost.mutateAsync("1")).toBeUndefined(); });
});

it.each(["post", "unpost"])("closes a record that the %s action hid, unless it has unsaved edits", async (action) => {
  const { paths, stop } = closed();
  render(<>
    <RecordActions items={[{ label: "Run", url: `onno://${action}/orders/1`, placement: "primary" }]} />
    <RecordForm form={form} />
  </>);
  const run = async (times: number) => {
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(times));
    await waitFor(() => expect(screen.getByRole("button", { name: "Run" })).toBeEnabled());
  };
  await run(1);
  expect(paths).toEqual([]);
  hides = true;
  fireEvent.change(screen.getByDisplayValue("old"), { target: { value: "new" } });
  await run(2);
  expect(paths).toEqual([]);
  stop();
});

it.each(["post", "unpost"])("closes a clean record that the %s action hid", async (action) => {
  hides = true;
  const { paths, stop } = closed();
  render(<RecordActions items={[{ label: "Run", url: `onno://${action}/orders/1`, placement: "primary" }]} />);
  fireEvent.click(screen.getByRole("button", { name: "Run" }));
  await waitFor(() => expect(paths).toEqual(["/documents/orders/1"]));
  stop();
});

it("an undo that cannot be redone offers no redo", async () => {
  render(<Shortcuts />);
  await api.updateDocument("orders", "1", {});
  answer = () => json({ "@undo": { records: change("", "updated")["@undo"].records } });
  press("z");
  await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith("Undone", expect.objectContaining({ action: undefined })));
  expect(undoHistory.top(true)).toBeUndefined();
});

it("keeps an action whose record is being saved by someone else", async () => {
  render(<Shortcuts />);
  await api.updateDocument("orders", "1", {});
  answer = () => json({ code: "undo_busy" }, 409);
  press("z");
  await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("Still being saved, try again in a moment", expect.anything()));
  expect(undoHistory.top()?.steps).toEqual(["PUT 1"]);
});

it("does not wait forever for an action, and gives up one that stalled", async () => {
  await api.updateDocument("orders", "1", {});
  vi.useFakeTimers();
  try {
    const stuck = undoHistory.open();
    await api.updateDocument("orders", "2", {}, { undo: stuck });
    const waiting = undo();
    await vi.advanceTimersByTimeAsync(10_000);
    await waiting;
    expect(toast.warning).toHaveBeenLastCalledWith("Still being saved, try again in a moment", expect.anything());
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    await undo();
    expect(toast.warning).toHaveBeenLastCalledWith("This change can't be undone", expect.anything());
    await undo();
    expect(sent).toEqual([["PUT 1"]]);
  } finally {
    vi.useRealTimers();
  }
});

it("signing out ends the wait for an action, and its late writes are nobody's", async () => {
  const slow = held();
  intercept("/orders/slow", () => slow.until);
  const action = undoTogether((undo) => api.deleteDocument("orders", "slow", { undo }));
  const waiting = undo();
  await new Promise((resolve) => setTimeout(resolve, 5));
  undoHistory.clear();
  await waiting;
  slow.release();
  await action;
  expect(undoHistory.top()).toBeUndefined();
  expect(toast.warning).not.toHaveBeenCalled();
});

it("a write that cannot be taken back also ends the redo", async () => {
  render(<Shortcuts />);
  await api.updateDocument("orders", "1", {});
  press("z");
  await waitFor(() => expect(undoHistory.top(true)).toBeDefined());
  plain = true;
  await api.updateDocument("orders", "1", {});
  expect(undoHistory.top(true)).toBeUndefined();
});

it("an undo that a new change overtook leaves nothing to redo", async () => {
  render(<Shortcuts />);
  await api.updateDocument("orders", "1", {});
  const slow = held();
  answer = async () => { await slow.until; return json(change("back")); };
  press("z");
  await waitFor(() => expect(sent).toHaveLength(1));
  await api.updateDocument("orders", "1", {});
  slow.release();
  await waitFor(() => expect(toast.success).toHaveBeenCalled());
  expect(undoHistory.top(true)).toBeUndefined();
  expect(undoHistory.top()?.steps).toEqual(["PUT 2"]);
  expect(toast.success).toHaveBeenLastCalledWith("Undone", expect.objectContaining({ action: undefined }));
});

it("a new change ends the redo, and an opted-out write is not recorded", async () => {
  render(<Shortcuts />);
  await api.updateDocument("orders", "1", {});
  press("z");
  await waitFor(() => expect(undoHistory.top(true)).toBeDefined());
  await api.updateDocument("orders", "1", {}, { undo: false });
  expect(undoHistory.top(true)).toBeDefined();
  await api.updateDocument("orders", "1", {});
  expect(undoHistory.top(true)).toBeUndefined();
});

it("drops what the server refuses and keeps what it never answered", async () => {
  render(<Shortcuts />);
  await api.updateDocument("orders", "1", {});
  answer = () => { throw new TypeError("offline"); };
  press("z");
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
  expect(undoHistory.top()).toBeDefined();
  answer = () => json({ code: "undo_stale", detail: "changed" }, 409);
  press("z");
  await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
  expect(undoHistory.top()).toBeUndefined();
});

it("forgets everything when the workspace closes", async () => {
  const { unmount } = render(<Shortcuts />);
  await api.updateDocument("orders", "1", {});
  unmount();
  expect(undoHistory.top()).toBeUndefined();
});

const attribute = (fieldName: string) => ({
  fieldName, columnName: fieldName, displayName: fieldName, javaType: "String", length: 200, scale: 0, required: false, visibleInForm: true, order: 0,
});
const form = {
  kind: "documents", name: "orders", id: "1",
  meta: { name: "Orders", attributes: [attribute("note"), attribute("city")],
    tabularSections: [{ name: "items", tableName: "items", attributes: [attribute("book")] }] },
  initial: { id: "1", note: "old", city: "Oslo", items: [{ id: "a", book: "Dune" }, { id: "b", book: "Emma" }] },
} as unknown as FormDescriptor;

it("undoes unsaved edits of an open form before older saved changes", async () => {
  await api.updateDocument("orders", "2", {});
  await new Promise((resolve) => setTimeout(resolve, 5));
  render(<><Shortcuts /><RecordForm form={form} /></>);
  fireEvent.change(screen.getByDisplayValue("old"), { target: { value: "new" } });
  fireEvent.click(screen.getByRole("button", { name: /remove.*1/i }));
  expect(screen.queryByDisplayValue("Dune")).toBeNull();

  press("z");
  await waitFor(() => expect(screen.getByDisplayValue("Dune")).toBeTruthy());
  expect(screen.queryByText("Undo remove")).toBeNull();
  expect(screen.getByDisplayValue("new")).toBeTruthy();
  press("z");
  await waitFor(() => expect(screen.getByDisplayValue("old")).toBeTruthy());
  expect(sent).toEqual([]);

  press("z", { shiftKey: true });
  await waitFor(() => expect(screen.getByDisplayValue("new")).toBeTruthy());
  press("z");
  await waitFor(() => expect(screen.getByDisplayValue("old")).toBeTruthy());
  press("z");
  await waitFor(() => expect(sent).toEqual([["PUT 1"]]));
});

const deleted = () => json(change("back", "deleted"));
const closed = () => {
  const paths: string[] = [];
  const stop = listenForNavigation({ open: () => {}, close: (path) => void paths.push(path) });
  return { paths, stop };
};

it("does not touch a record whose open form has unsaved edits", async () => {
  const { paths, stop } = closed();
  await api.createDocument("orders", {});
  render(<><Shortcuts /><RecordForm form={form} /></>);
  fireEvent.change(screen.getByDisplayValue("old"), { target: { value: "new" } });
  answer = deleted;
  // What the button on the toast does.
  await undo();
  expect(sent).toEqual([]);
  expect(toast.warning).toHaveBeenCalledWith("Save or discard the open edits of this record first", expect.anything());
  expect(undoHistory.top()?.steps).toEqual(["POST 1"]);
  expect(screen.getByDisplayValue("new")).toBeTruthy();

  press("z");
  await waitFor(() => expect(screen.getByDisplayValue("old")).toBeTruthy());
  await undo();
  expect(sent).toHaveLength(1);
  expect(paths).toEqual(["/documents/orders/1"]);
  stop();
});

it("knows an open form by any spelling of its entity", async () => {
  await api.updateDocument("orders", "1", {});
  render(<RecordForm form={{ ...form, name: "Orders" } as FormDescriptor} />);
  fireEvent.change(screen.getByDisplayValue("old"), { target: { value: "new" } });
  await undo();
  expect(sent).toEqual([]);
});

it("leaves a form open that was edited while its record was being taken back", async () => {
  const { paths, stop } = closed();
  await api.createDocument("orders", {});
  render(<RecordForm form={form} />);
  const slow = held();
  answer = async () => { await slow.until; return deleted(); };
  const undone = undo();
  await waitFor(() => expect(sent).toHaveLength(1));
  fireEvent.change(screen.getByDisplayValue("old"), { target: { value: "new" } });
  slow.release();
  await undone;
  expect(paths).toEqual([]);
  expect(screen.getByDisplayValue("new")).toBeTruthy();
  stop();
});

it("leaves the edits of a form in another workspace tab alone", async () => {
  await api.updateDocument("orders", "2", {});
  render(<><Shortcuts /><div data-testid="tab"><RecordForm form={{ ...form, id: "9" } as FormDescriptor} /></div></>);
  fireEvent.change(screen.getByDisplayValue("old"), { target: { value: "new" } });
  screen.getByTestId("tab").style.visibility = "hidden";
  press("z");
  await waitFor(() => expect(sent).toEqual([["PUT 1"]]));
  expect(screen.getByDisplayValue("new")).toBeTruthy();
});
