import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/lib/api", () => ({
  api: { createCatalogItem: vi.fn(), validateRecord: vi.fn().mockResolvedValue({ fieldErrors: {}, formErrors: [] }) },
  ApiError: class ApiError extends Error {},
}));
vi.mock("@/components/fields/ref-select", () => ({ RefSelect: () => null }));
vi.mock("@/components/fields/date-picker", () => ({ DatePicker: () => null }));
vi.mock("@/components/maps/map-editor", () => ({ MapEditor: () => null }));
vi.mock("@/components/fields/image-picker", () => ({ ImagePicker: () => null, GalleryPicker: () => null }));
vi.mock("@/components/fields/file-picker", () => ({ FilePicker: () => null }));
vi.mock("@/components/actions/record-actions", () => ({ RecordActions: () => null }));

import { api } from "@/lib/api";
import { DirtyFormsProvider, useDirtyForms, type DirtyForms } from "@/lib/dirty-forms";
import { RecordForm, type FormDescriptor } from "@/components/entities/record-form";

afterEach(cleanup);

describe("RecordForm Cancel (#349)", () => {
  it("closes an existing-record form after discarding its draft", () => {
    const form: FormDescriptor = {
      kind: "catalogs",
      name: "products",
      id: "p-1",
      meta: { name: "Products", attributes: [] },
      initial: { _id: "p-1", description: "Tea" },
    };
    const close = vi.fn();
    window.addEventListener("onno:close", close);

    try {
      render(<RecordForm form={form} />);
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(close).toHaveBeenCalledTimes(1);
      expect((close.mock.calls[0][0] as CustomEvent).detail).toBe("/catalogs/products/p-1");
    } finally {
      window.removeEventListener("onno:close", close);
    }
  });
});

describe("RecordForm left while it saves", () => {
  it("leaves the form that took its place alone", async () => {
    const form: FormDescriptor = {
      kind: "catalogs", name: "products", id: null, meta: { name: "Products", attributes: [] }, initial: { description: "Tea" },
    };
    let stored!: (record: { id: string }) => void;
    vi.mocked(api.createCatalogItem).mockReturnValue(new Promise(resolve => { stored = resolve; }) as never);
    const opened = vi.fn();
    const closed = vi.fn();
    window.addEventListener("onno:open", opened);
    window.addEventListener("onno:close", closed);
    let dirty!: DirtyForms;
    const Probe = () => { dirty = useDirtyForms(); return null; };
    const page = (key: string) => <DirtyFormsProvider><Probe /><RecordForm key={key} form={form} /></DirtyFormsProvider>;
    try {
      const { rerender } = render(page("a"));
      fireEvent.click(screen.getByRole("button", { name: /Save|Write|Create/ }));
      await waitFor(() => expect(api.createCatalogItem).toHaveBeenCalled());
      rerender(page("b"));
      dirty.mark("/catalogs/products/new");
      await act(async () => stored({ id: "p-1" }));
      expect(dirty.isDirty("/catalogs/products/new")).toBe(true);
      expect(opened).not.toHaveBeenCalled();
      expect(closed).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("onno:open", opened);
      window.removeEventListener("onno:close", closed);
    }
  });
});
