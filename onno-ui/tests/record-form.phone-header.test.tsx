import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MOBILE_QUERY } from "@/lib/viewport";

const mocks = vi.hoisted(() => ({ history: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/api", () => ({
  api: { listHistory: mocks.history, updateDocument: mocks.update, validateRecord: vi.fn().mockResolvedValue({ fieldErrors: {}, formErrors: [] }) },
  ApiError: class ApiError extends Error {},
}));
vi.mock("@/components/fields/ref-select", () => ({ RefSelect: () => null }));
vi.mock("@/components/fields/date-picker", () => ({ DatePicker: () => null }));
vi.mock("@/components/maps/map-editor", () => ({ MapEditor: () => null }));
vi.mock("@/components/fields/image-picker", () => ({ ImagePicker: () => null, GalleryPicker: () => null }));
vi.mock("@/components/fields/file-picker", () => ({ FilePicker: () => null }));

import { formTitle, RecordForm, type FormDescriptor } from "@/components/entities/record-form";

const screenIs = (phone: boolean) => vi.stubGlobal("matchMedia", (query: string) =>
  ({ matches: phone && query === MOBILE_QUERY, media: query, addEventListener() {}, removeEventListener() {} }));
const order = (extra: Partial<FormDescriptor> = {}): FormDescriptor => ({
  kind: "documents", name: "orders", id: "o-1", singular: "order", history: true, canPost: true,
  meta: { name: "Orders", attributes: [], postable: true } as never,
  initial: { id: "o-1", number: "O-000007", posted: true }, ...extra,
});

beforeEach(() => { mocks.history.mockResolvedValue({ rows: [], nextCursor: null, hasMore: false }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

it("keeps the title and Write in a phone's bar, and the rest in its menu", async () => {
  screenIs(true);
  render(<RecordForm form={order()} />);
  expect(screen.getByRole("heading", { name: "Order O-7" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Re-post" })).toBeNull();
  expect(screen.queryByRole("button", { name: "History" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  expect(await screen.findByRole("menuitem", { name: "Re-post" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("menuitem", { name: "History" }));
  expect(await screen.findByRole("dialog", { name: "History" })).toBeInTheDocument();
  await waitFor(() => expect(mocks.history).toHaveBeenCalledWith("documents", "orders", "o-1"));
});

it("keeps Post beside Write until the document is posted", () => {
  screenIs(true);
  render(<RecordForm form={order({ initial: { id: "o-1", number: "O-000007", posted: false } })} />);
  expect(screen.getByRole("button", { name: "Post" })).toBeInTheDocument();
});

it("moves Post into the menu where the labels leave the title no room", async () => {
  screenIs(true);
  const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(40);
  const bar = vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(328);
  render(<RecordForm form={order({ initial: { id: "o-1", number: "O-000007", posted: false } })} />);
  expect(screen.queryByRole("button", { name: "Post" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  expect(await screen.findByRole("menuitem", { name: "Post" })).toBeInTheDocument();
  width.mockRestore();
  bar.mockRestore();
});

it("shows what a Post from the menu is missing", async () => {
  screenIs(true);
  const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(40);
  const bar = vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(328);
  const meta = { name: "Orders", postable: true, attributes: [{ fieldName: "note", columnName: "note", displayName: "Note", javaType: "String", required: true }] };
  render(<RecordForm form={order({ meta: meta as never, initial: { id: "o-1", number: "O-000007", posted: false } })} />);
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  const post = await screen.findByRole("menuitem", { name: "Post" });
  post.focus();
  fireEvent.click(post);
  await waitFor(() => expect(document.activeElement).toHaveAttribute("aria-invalid", "true"));
  width.mockRestore();
  bar.mockRestore();
});

it("moves a prominent command into the menu, so Write stays on the screen", async () => {
  screenIs(true);
  render(<RecordForm form={order({ commands: [{ key: "ship", title: "Ship", target: "record" }] as never, commandPresentation: { ship: { placement: "primary" } } as never })} />);
  expect(screen.queryByRole("button", { name: "Ship" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  expect(await screen.findByRole("menuitem", { name: "Ship" })).toBeInTheDocument();
});

it("shows every action in a wide header", () => {
  screenIs(false);
  render(<RecordForm form={order()} />);
  expect(screen.getByRole("button", { name: "Re-post" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "History" })).toBeInTheDocument();
});

it("titles one record with the entity's singular, else with its title", () => {
  const t = (key: string, args?: Record<string, unknown>) => key === "form.newTitle" ? `New ${args?.name}` : `Duplicate ${args?.name}`;
  const unnamed = { singular: undefined };
  expect(formTitle(order({ id: null, initial: null }), t)).toBe("New order");
  expect(formTitle(order({ id: null, initial: null, ...unnamed }), t)).toBe("New Orders");
  expect(formTitle(order(), t)).toBe("Order O-7");
  expect(formTitle(order(unnamed), t)).toBe("Orders O-7");
});
