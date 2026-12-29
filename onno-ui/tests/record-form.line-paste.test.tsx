import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const { updateDocument } = vi.hoisted(() => ({ updateDocument: vi.fn().mockResolvedValue({ id: "one" }) }));
vi.mock("@/lib/api", () => ({
  api: { updateDocument, validateRecord: vi.fn().mockResolvedValue({ fieldErrors: {}, formErrors: [] }) },
  ApiError: class ApiError extends Error {},
}));
vi.mock("@/components/maps/map-editor", () => ({ MapEditor: () => null }));
vi.mock("@/components/actions/record-actions", () => ({ RecordActions: () => null }));

import { RecordForm } from "@/components/entities/record-form";

const attribute = (fieldName: string, extra = {}) => ({
  fieldName, columnName: fieldName, displayName: fieldName, javaType: "String", length: 200, scale: 0, required: false, visibleInForm: true, order: 0, ...extra,
}) as never;
afterEach(cleanup);

it("saves no hidden reference that a pasted value no longer allows", async () => {
  const book = attribute("book", { visibleInForm: false, isRef: true, refTarget: "Books", refKind: "catalog", javaType: "Ref", refFilterBy: { supplier: "supplier" } });
  render(<RecordForm form={{
    kind: "documents", name: "orders", id: "one",
    meta: { name: "Orders", attributes: [], tabularSections: [{ name: "items", tableName: "items", attributes: [attribute("supplier"), attribute("note"), book] }] },
    initial: { id: "one", items: [{ supplier: "Old", note: "", book: "b1" }, { supplier: "Same", note: "", book: "b2" }] },
  }} />);
  const cell = within(screen.getByRole("group", { name: "Row 1: supplier" })).getByRole("textbox");
  fireEvent.paste(cell, { clipboardData: { getData: () => "New\tfirst\nSame\tsecond" } });
  fireEvent.click(screen.getByRole("button", { name: "Write" }));
  await waitFor(() => expect(updateDocument).toHaveBeenCalled());
  expect(updateDocument.mock.lastCall!.find((arg) => arg?.items).items).toEqual([
    { supplier: "New", note: "first", book: null }, { supplier: "Same", note: "second", book: "b2" },
  ]);
});
