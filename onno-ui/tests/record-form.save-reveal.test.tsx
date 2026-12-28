import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { updateCatalogItem } = vi.hoisted(() => ({ updateCatalogItem: vi.fn() }));
vi.mock("@/lib/api", () => {
  class ApiError extends Error {
    constructor(public fieldErrors?: Record<string, string[]>, public formErrors?: string[]) { super("rejected"); }
  }
  return { api: { updateCatalogItem, validateRecord: vi.fn().mockResolvedValue({ fieldErrors: {}, formErrors: [] }) }, ApiError };
});
vi.mock("@/components/maps/map-editor", () => ({ MapEditor: () => null }));
vi.mock("@/components/actions/record-actions", () => ({ RecordActions: () => null }));

import { ApiError } from "@/lib/api";
import { ShellBackContext } from "@/lib/shell-back";
import { RecordForm, type FormDescriptor } from "@/components/entities/record-form";

const Rejected = ApiError as unknown as new (fields?: object, form?: string[]) => Error;
const attribute = (fieldName: string, required: boolean, order: number) => ({
  fieldName, columnName: fieldName, displayName: fieldName, javaType: "String", length: 200, scale: 0, required, visibleInForm: true, order,
}) as never;
const form = (initial: Record<string, unknown>): FormDescriptor => ({
  kind: "catalogs", name: "books", id: "one",
  meta: { name: "Books", attributes: [attribute("title", true, 0), attribute("author", true, 1)] },
  initial: { id: "one", ...initial },
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("takes the user to the first invalid field when a save is refused", () => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  render(<RecordForm form={form({ title: "Dune", author: "" })} />);
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  expect(updateCatalogItem).not.toHaveBeenCalled();
  expect(document.activeElement).toHaveAttribute("aria-invalid", "true");
  expect(scroll).toHaveBeenCalledWith({ block: "center" });
});

it("takes the user to a rule message that belongs to no field", async () => {
  updateCatalogItem.mockRejectedValue(new Rejected({}, ["Add at least one line"]));
  render(<RecordForm form={form({ title: "Dune", author: "Frank Herbert" })} />);
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  await waitFor(() => expect(document.activeElement).toHaveTextContent("Add at least one line"));
});

it("focuses the control of a field whose message alone is marked", async () => {
  updateCatalogItem.mockRejectedValue(new Rejected({ active: ["Must be active"] }));
  const base = form({ title: "Dune", author: "Frank Herbert", active: false });
  const active = { ...(attribute("active", false, 2) as object), javaType: "Boolean", hint: "On sale" } as never;
  render(<RecordForm form={{ ...base, meta: { ...base.meta, attributes: [...base.meta.attributes, active] } }} />);
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  await waitFor(() => expect(screen.getByRole("checkbox")).toHaveFocus());
});

it("marks and focuses a required enum left empty", () => {
  const base = form({ title: "Dune", author: "Frank Herbert", status: null });
  const status = { ...(attribute("status", true, 2) as object), javaType: "Status", isEnum: true, enumValues: [{ id: "n", name: "NEW" }] } as never;
  render(<RecordForm form={{ ...base, meta: { ...base.meta, attributes: [...base.meta.attributes, status] } }} />);
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  expect(screen.getByRole("combobox")).toHaveFocus();
  expect(screen.getByRole("combobox")).toHaveAttribute("aria-invalid", "true");
});

it("marks and focuses the line cell the server refused, until it is edited", async () => {
  updateCatalogItem.mockRejectedValue(new Rejected({ "links[1].url": ["Url is required"], "links[1].secretNote": ["Note is required"] }));
  const base = form({ title: "Dune", author: "Frank Herbert", links: [{ url: "a" }, { url: "b" }] });
  render(<RecordForm form={{ ...base, meta: { ...base.meta, tabularSections: [{ name: "links", attributes: [attribute("url", true, 0)] }] as never } }} />);
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  const cell = screen.getByDisplayValue("b");
  await waitFor(() => expect(cell).toHaveFocus());
  expect(cell).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByDisplayValue("a")).not.toHaveAttribute("aria-invalid", "true");
  // A message with no cell on this form is not lost.
  expect(screen.getByRole("alert")).toHaveTextContent("Note is required");
  fireEvent.change(cell, { target: { value: "c" } });
  expect(screen.queryByText("Url is required")).toBeNull();
});

it("drops a line cell's message when a header change empties the cell", async () => {
  updateCatalogItem.mockRejectedValue(new Rejected({ "links[0].url": ["Url is wrong"] }));
  const base = form({ title: "Dune", author: "Frank Herbert", links: [{ url: "a" }] });
  const url = { ...(attribute("url", true, 0) as object), refFilterBy: { title: "title" } };
  render(<RecordForm form={{ ...base, meta: { ...base.meta, tabularSections: [{ name: "links", attributes: [url] }] as never } }} />);
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  expect(await screen.findByText("Url is wrong")).toBeVisible();
  fireEvent.change(screen.getByDisplayValue("Dune"), { target: { value: "Dune Messiah" } });
  expect(screen.queryByDisplayValue("a")).toBeNull();
  expect(screen.queryByText("Url is wrong")).toBeNull();
});

it("marks the line the server means when a blank line above it was not sent", async () => {
  updateCatalogItem.mockRejectedValue(new Rejected({ "links[0].url": ["Url is wrong"] }));
  const base = form({ title: "Dune", author: "Frank Herbert", links: [{ url: "" }, { url: "b" }] });
  render(<RecordForm form={{ ...base, meta: { ...base.meta, tabularSections: [{ name: "links", attributes: [attribute("url", true, 0)] }] as never } }} />);
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  await waitFor(() => expect(screen.getByDisplayValue("b")).toHaveFocus());
  expect(screen.getByDisplayValue("b")).toHaveAttribute("aria-invalid", "true");
});

it("shows a message for a field the form leaves out, from the browser's check and the server's", async () => {
  const chosen = { fieldOrder: ["title"] };
  const { unmount } = render(<RecordForm form={{ ...form({ title: "Dune", author: "" }), ...chosen }} />);
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  expect(screen.getByRole("alert")).toHaveTextContent(/author/);
  unmount();

  updateCatalogItem.mockRejectedValue(new Rejected({ author: ["must not be blank"] }));
  render(<RecordForm form={{ ...form({ title: "Dune", author: "x" }), ...chosen }} />);
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("author: must not be blank"));
});

it("writes with the save shortcut from any field, on a Cyrillic layout too", async () => {
  updateCatalogItem.mockReset().mockRejectedValue(new Rejected({}, ["no"]));
  render(<RecordForm form={form({ title: "Dune", author: "Frank Herbert" })} />);
  fireEvent.keyDown(screen.getByDisplayValue("Dune"), { key: "ы", code: "KeyS", ctrlKey: true });
  await waitFor(() => expect(updateCatalogItem).toHaveBeenCalledTimes(1));
});

it("hides Cancel on a phone only where the shell shows its Back", () => {
  const { unmount } = render(<RecordForm form={form({ title: "Dune", author: "x" })} />);
  expect(screen.getByRole("button", { name: "Cancel" })).not.toHaveClass("hidden");
  unmount();
  render(<ShellBackContext.Provider value><RecordForm form={form({ title: "Dune", author: "x" })} /></ShellBackContext.Provider>);
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveClass("hidden");
});

it("focuses the visible upload control, not the hidden file input", async () => {
  updateCatalogItem.mockReset().mockRejectedValue(new Rejected({ cover: ["Cover is required"] }));
  const base = form({ title: "Dune", author: "Frank Herbert", cover: "" });
  const cover = { ...(attribute("cover", false, 2) as object), input: "image" } as never;
  render(<RecordForm form={{ ...base, meta: { ...base.meta, attributes: [...base.meta.attributes, cover] } }} />);
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  await waitFor(() => expect(document.activeElement).toHaveAttribute("role", "button"));
});

it("leaves the caret where the user went while the save was on its way", async () => {
  let refuse!: (error: Error) => void;
  updateCatalogItem.mockReset().mockReturnValue(new Promise((_, reject) => { refuse = reject; }));
  render(<><input aria-label="Other pane" /><RecordForm form={form({ title: "Dune", author: "Frank Herbert" })} /></>);
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  const other = screen.getByLabelText("Other pane");
  other.focus();
  refuse(new Rejected({ title: ["Title is taken"] }));
  await screen.findByText("Title is taken");
  expect(other).toHaveFocus();
});

it("keeps the save shortcut to the record's own fields", () => {
  updateCatalogItem.mockReset().mockResolvedValue({});
  render(<RecordForm form={form({ title: "Dune", author: "Frank Herbert" })} />);
  fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "s", ctrlKey: true });
  const field = screen.getByDisplayValue("Dune");
  field.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
  fireEvent.keyDown(field, { key: "s", ctrlKey: true });
  expect(updateCatalogItem).not.toHaveBeenCalled();
});

it("keeps a field's own layers under the sticky header", () => {
  const { container } = render(<RecordForm form={form({ title: "Dune", author: "x" })} />);
  expect(container.querySelector("[data-record-header]")!.nextElementSibling).toHaveClass("isolate");
});

it("does not blame another line when the refused one was removed while the save was on its way", async () => {
  let refuse!: (error: Error) => void;
  updateCatalogItem.mockReset().mockReturnValue(new Promise((_, reject) => { refuse = reject; }));
  const base = form({ title: "Dune", author: "Frank Herbert", links: [{ url: "a" }, { url: "b" }] });
  render(<RecordForm form={{ ...base, meta: { ...base.meta, tabularSections: [{ name: "links", attributes: [attribute("url", true, 0)] }] as never } }} />);
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  fireEvent.click(screen.getAllByRole("button", { name: /remove/i })[0]);
  expect(screen.queryByDisplayValue("a")).toBeNull();
  refuse(new Rejected({ "links[0].url": ["Url is wrong"] }));
  expect(await screen.findByRole("alert")).toHaveTextContent("links, url: Url is wrong");
  expect(screen.getByDisplayValue("b")).not.toHaveAttribute("aria-invalid", "true");
});
