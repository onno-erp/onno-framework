import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/components/ui/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));

import { RecordForm, type FormDescriptor } from "@/components/entities/record-form";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useUndoShortcuts } from "@/lib/undo";
import { UndoEntry, undoHistory } from "@/lib/undo-history";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const change = (steps: string, what = "updated") =>
  ({ "@undo": { steps, records: [{ change: what, kind: "documents", name: "orders", id: "1", title: "SO-0007" }] } });

/** Every body posted to /api/undo, and what the server answers. */
let sent: string[][];
let answer: () => Response;
let version = 0;

beforeEach(() => {
  sent = [];
  answer = () => json(change(`back ${sent.length}`));
  Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/undo") {
      sent.push(JSON.parse(String(init?.body)).steps);
      return answer();
    }
    if (url.endsWith("/validate")) return json({ valid: true, fieldErrors: {}, formErrors: [] });
    return json({ id: "1", ...change(`${init?.method} ${++version}`) });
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
  expect(await api.updateDocument("orders", "1", {})).toEqual({ id: "1" });
  await api.postDocument("orders", "1");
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
  const undo = new UndoEntry();
  await api.updateDocument("orders", "1", {}, { undo });
  await api.postDocument("orders", "1", { undo });
  press("z");
  await waitFor(() => expect(sent).toEqual([["POST 2", "PUT 1"]]));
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
