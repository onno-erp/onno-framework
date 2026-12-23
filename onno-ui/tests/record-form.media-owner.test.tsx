import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
const pickers = vi.hoisted(() => ({ file: vi.fn((_props: unknown) => null), image: vi.fn((_props: unknown) => null), gallery: vi.fn((_props: unknown) => null) }));
vi.mock("@/components/fields/file-picker", () => ({ FilePicker: pickers.file }));
vi.mock("@/components/fields/image-picker", () => ({ ImagePicker: pickers.image, GalleryPicker: pickers.gallery }));
vi.mock("@/components/actions/record-actions", () => ({ RecordActions: () => null }));
import { RecordForm, type FormDescriptor } from "@/components/entities/record-form";
function form(kind: "catalogs" | "documents", id?: string): FormDescriptor {
  return { kind, name: "records", id: id ?? null, initial: id ? { id } : {},
    meta: { name: "Records", attributes: [{ fieldName: "attachment", columnName: "attachment",
      displayName: "Attachment", javaType: "String", input: "file", visibleInForm: true,
      length: 500, scale: 0, required: false, order: 0 } as never] } };
}
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });
it.each(["catalogs", "documents"] as const)("passes the persisted %s owner to the upload control", kind => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("[]")));
  render(<RecordForm form={form(kind, "record-1")} />);
  expect(pickers.file).toHaveBeenCalled();
  expect(pickers.file.mock.calls[0]?.[0]).toMatchObject({ owner: { kind, name: "Records", id: "record-1" } });
});
it("does not offer an unowned upload on a new record", () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("[]")));
  render(<RecordForm form={form("catalogs")} />);
  expect(screen.getByText("Save the record before uploading files.")).toBeInTheDocument();
  expect(pickers.file).not.toHaveBeenCalled();
});
