import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";

const { createCatalogItem, updateCatalogItem, validateRecord, uploadMedia, listCatalogItems, listRecentRefOptions, getCatalogItem } = vi.hoisted(() => ({
  createCatalogItem: vi.fn(),
  updateCatalogItem: vi.fn(),
  validateRecord: vi.fn(),
  uploadMedia: vi.fn(),
  listCatalogItems: vi.fn(),
  listRecentRefOptions: vi.fn(),
  getCatalogItem: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    api: {
      createCatalogItem,
      updateCatalogItem,
      validateRecord,
      listCatalogItems,
      listRecentRefOptions,
      getCatalogItem,
    },
    uploadMedia,
    isSessionLapse: () => false,
    ApiError: actual.ApiError,
  };
});

vi.mock("@/lib/use-maplibre", () => ({
  useMapLibre: () => ({ containerRef: { current: null }, mapRef: { current: null } }),
}));

vi.mock("@/components/actions/record-actions", () => ({ RecordActions: () => null }));

import {
  RecordForm,
  useRecordForm,
  type FormDescriptor,
  type RecordFormState,
} from "@/components/entities/record-form";
import { ApiError } from "@/lib/api";

const attr = (fieldName: string, javaType: string, extra: Record<string, unknown> = {}) => ({
  fieldName,
  columnName: fieldName,
  displayName: fieldName,
  javaType,
  length: 255,
  required: false,
  isRef: false,
  isEnum: false,
  precision: 0,
  scale: 0,
  visibleInForm: true,
  ...extra,
}) as never;

afterEach(() => {
  cleanup();
  createCatalogItem.mockReset();
  updateCatalogItem.mockReset();
  validateRecord.mockReset();
  uploadMedia.mockReset();
  listCatalogItems.mockReset();
  listRecentRefOptions.mockReset();
  getCatalogItem.mockReset();
});

describe("RecordForm read-only controls and bindings", () => {
  function renderLockedSection() {
    validateRecord.mockResolvedValue({ fieldErrors: {}, formErrors: [] });
    const form: FormDescriptor = {
      kind: "catalogs", name: "Widgets", id: "w-1",
      meta: {
        name: "Widgets", attributes: [attr("title", "String")],
        tabularSections: [{ name: "lines", tableName: "lines", attributes: [
          attr("code", "String", { readOnly: true }),
          attr("price", "String", { readOnly: true }),
        ] }],
      },
      initial: { id: "w-1", title: "Before", lines: [{ id: "line-1", code: "A", price: "100" }] },
    };

    render(<RecordForm form={form} />);
  }

  it("keeps the header editable without offering unsavable rows in a locked section", async () => {
    updateCatalogItem.mockResolvedValue({ id: "w-1" });
    renderLockedSection();
    expect(screen.queryByRole("button", { name: "Add row" })).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("100")).toBeDisabled();
    fireEvent.change(screen.getByDisplayValue("Before"), { target: { value: "After" } });
    fireEvent.click(screen.getByRole("button", { name: "Write" }));
    await waitFor(() => expect(updateCatalogItem).toHaveBeenCalledWith(
      "Widgets", "w-1", expect.objectContaining({ title: "After", lines: [{ id: "line-1" }] }),
      expect.objectContaining({ silent: true }),
    ));
  });

  it("cannot undo a saved deletion and resubmit a protected row's old id", async () => {
    updateCatalogItem.mockResolvedValue({ id: "w-1", title: "Saved", lines: [] });
    renderLockedSection();
    fireEvent.click(screen.getByRole("button", { name: "Remove row 1" }));
    expect(screen.getByRole("button", { name: "Undo remove" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Write" }));
    const title = await screen.findByDisplayValue("Saved");
    expect(screen.queryByRole("button", { name: "Undo remove" })).not.toBeInTheDocument();

    fireEvent.change(title, { target: { value: "Next edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Write" }));
    await waitFor(() => expect(updateCatalogItem).toHaveBeenNthCalledWith(
      2, "Widgets", "w-1", expect.objectContaining({ title: "Next edit", lines: [] }), expect.objectContaining({ silent: true }),
    ));
  });

  it("can still undo a deletion with the original row id after a failed save", async () => {
    updateCatalogItem.mockRejectedValueOnce(Object.assign(new ApiError("Validation failed", 400), {
      fieldErrors: { title: ["Invalid title"] },
    })).mockResolvedValue({ id: "w-1", title: "Fixed", lines: [{ id: "line-1", code: "A", price: "100" }] });
    renderLockedSection();
    fireEvent.click(screen.getByRole("button", { name: "Remove row 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Write" }));
    expect(await screen.findByText("Invalid title")).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue("Before"), { target: { value: "Fixed" } });
    fireEvent.click(screen.getByRole("button", { name: "Undo remove" }));
    expect(screen.getByDisplayValue("100")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Write" }));
    await waitFor(() => expect(updateCatalogItem).toHaveBeenNthCalledWith(
      2, "Widgets", "w-1", expect.objectContaining({ title: "Fixed", lines: [{ id: "line-1" }] }), expect.objectContaining({ silent: true }),
    ));
  });

  it("preserves a matched row's untouched secret and sends new values only when entered", async () => {
    const initial = { id: "w-1", lines: [{ id: "line-1", price: "100", token: "__SECRET_SET__" }] };
    updateCatalogItem.mockResolvedValue(initial);
    validateRecord.mockResolvedValue({ fieldErrors: {}, formErrors: [] });
    render(<RecordForm form={{
      kind: "catalogs", name: "Widgets", id: "w-1", initial,
      meta: { name: "Widgets", attributes: [], tabularSections: [{ name: "lines", tableName: "lines", attributes: [
        attr("price", "String", { readOnly: true }), attr("token", "String", { secret: true }),
      ] }] },
    }} />);
    const password = () => screen.getByPlaceholderText(/leave blank to keep the current one/);
    expect(password()).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Write" }));
    await waitFor(() => expect(updateCatalogItem.mock.calls[0][2].lines).toEqual([
      { id: "line-1", token: "__SECRET_SET__" },
    ]));
    fireEvent.change(password(), { target: { value: "replacement" } });
    fireEvent.click(screen.getByRole("button", { name: "Write" }));
    await waitFor(() => expect(updateCatalogItem.mock.calls[1][2].lines).toEqual([
      { id: "line-1", token: "replacement" },
    ]));
  });

  it("disables complex controls (dates, time, switch, checkbox, enum, ref, map) and hides required markers", async () => {
    listCatalogItems.mockResolvedValue({ items: [] });
    listRecentRefOptions.mockResolvedValue([]);
    getCatalogItem.mockResolvedValue({ id: "owner-1", description: "Owner One" });
    validateRecord.mockResolvedValue({ fieldErrors: {}, formErrors: [] });
    createCatalogItem.mockResolvedValue({ id: "item-1" });

    const form: FormDescriptor = {
      kind: "catalogs",
      name: "Widgets",
      id: null,
      meta: {
        name: "Widgets",
        attributes: [
          attr("codeTag", "String", { readOnly: true, required: true }),
          attr("dueDate", "LocalDate", { readOnly: true }),
          attr("atTime", "LocalTime", { readOnly: true }),
          attr("active", "boolean", { readOnly: true }),
          attr("notify", "boolean", { readOnly: true, input: "switch" }),
          attr("status", "Status", {
            readOnly: true,
            isEnum: true,
            enumValues: [{ id: "e1", name: "NEW", label: "New" }],
          }),
          attr("owner", "Ref", { readOnly: true, isRef: true, refTarget: "Owners" }),
          attr("area", "String", { readOnly: true, input: "map" }),
          attr("title", "String", { required: true }),
        ],
        tabularSections: [
          {
            name: "lines",
            tableName: "lines",
            attributes: [
              attr("lockedCol", "String", { readOnly: true, required: true }),
              attr("note", "String"),
            ],
          },
        ],
      },
      initial: {
        codeTag: "",
        dueDate: "2026-05-09",
        atTime: "10:30",
        active: true,
        notify: false,
        status: "e1",
        owner: "owner-1",
        title: "Hello",
        lines: [{ lockedCol: "L1", note: "N1" }],
      },
    };

    render(<RecordForm form={form} />);

    // Required * must NOT be rendered for required+readOnly header or tabular fields, only for editable required ones.
    const codeTagLabel = screen.getByText("codeTag");
    expect(codeTagLabel.textContent).not.toContain("*");
    const titleLabel = screen.getByText("title");
    expect(titleLabel.textContent).toContain("*");
    const lockedColHeader = screen.getByRole("columnheader", { name: "lockedCol" });
    expect(lockedColHeader.textContent).not.toContain("*");

    // Native & Radix buttons/inputs disabled.
    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(await screen.findByRole("button", { name: "Point" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear" })).toBeDisabled();

    // RefSelect trigger disabled.
    expect(await screen.findByRole("button", { name: /Owner One/ })).toBeDisabled();

    // React Aria DatePicker & TimePicker spinbuttons explicitly marked disabled + calendar button disabled.
    const spinbuttons = screen.getAllByRole("spinbutton");
    expect(spinbuttons.length).toBeGreaterThan(0);
    for (const seg of spinbuttons) {
      expect(seg).toHaveAttribute("aria-disabled", "true");
    }
    expect(screen.getByRole("button", { name: /calendar/i })).toBeDisabled();

    // Enter in TabularSectionEditor skips readOnly column and adds/focuses editable column on new row.
    const noteInput = screen.getByDisplayValue("N1");
    fireEvent.keyDown(noteInput, { key: "Enter" });
    await waitFor(() => expect(screen.getAllByDisplayValue("")).toBeTruthy());

    // Saving skips required validation on readOnly+required codeTag and omits readOnly fields from payload.
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(createCatalogItem).toHaveBeenCalledWith(
        "Widgets",
        expect.objectContaining({ title: "Hello", lines: [{ note: "N1" }] }),
        expect.objectContaining({ silent: true })
      )
    );
    expect(createCatalogItem.mock.calls[0][1]).not.toHaveProperty("codeTag");
  });

  it("disables media pickers (image, gallery, file) on persisted read-only fields", () => {
    const form: FormDescriptor = {
      kind: "catalogs",
      name: "Widgets",
      id: "w-1",
      meta: {
        name: "Widgets",
        attributes: [
          attr("photo", "String", { readOnly: true, input: "image" }),
          attr("gallery", "String", { readOnly: true, input: "images" }),
          attr("attachment", "String", { readOnly: true, input: "file" }),
        ],
      },
      initial: { id: "w-1" },
    };

    const { container } = render(<RecordForm form={form} />);

    expect(screen.getByRole("button", { name: "Choose file" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();

    // ImagePicker dropzone marked aria-disabled and ignores click/drop uploads.
    const imageDrop = container.querySelector('[role="button"][aria-disabled="true"]');
    expect(imageDrop).not.toBeNull();
    fireEvent.drop(imageDrop!, {
      dataTransfer: { files: [new File(["x"], "x.png", { type: "image/png" })] },
    });
    expect(uploadMedia).not.toHaveBeenCalled();
  });

  it("exposes disabled and blocks mutations via useRecordForm().bindField", async () => {
    listCatalogItems.mockResolvedValue({ items: [] });
    listRecentRefOptions.mockResolvedValue([]);
    getCatalogItem.mockResolvedValue({ id: "ref-1", _description: "Ref One" });

    const states: RecordFormState[] = [];
    function CustomForm({ form }: { form: FormDescriptor }) {
      const state = useRecordForm(form);
      useEffect(() => {
        states.push(state);
      });
      const lockedRef = state.bindField("lockedRef");
      const editable = state.bindField("title");
      return (
        <div>
          <span data-testid="ref-disabled">{String(lockedRef.disabled)}</span>
          <span data-testid="ref-prop-disabled">{String(lockedRef.reference?.disabled)}</span>
          <span data-testid="title-disabled">{String(editable.disabled)}</span>
          <span data-testid="dirty">{String(state.dirty)}</span>
          <button type="button" onClick={() => lockedRef.onChange("ref-2")}>
            Try mutate locked
          </button>
          {lockedRef.renderDefault()}
          {editable.renderDefault()}
        </div>
      );
    }

    const form: FormDescriptor = {
      kind: "catalogs",
      name: "Widgets",
      id: "w-1",
      meta: {
        name: "Widgets",
        attributes: [
          attr("lockedRef", "Ref", { readOnly: true, isRef: true, refTarget: "Owners" }),
          attr("title", "String"),
        ],
      },
      initial: { id: "w-1", lockedRef: "ref-1", title: "Original" },
    };

    render(<CustomForm form={form} />);
    expect(screen.getByTestId("ref-disabled").textContent).toBe("true");
    expect(screen.getByTestId("ref-prop-disabled").textContent).toBe("true");
    expect(screen.getByTestId("title-disabled").textContent).toBe("false");
    expect(await screen.findByRole("button", { name: /Ref One|Select Owners/i })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Try mutate locked" }));
    expect(screen.getByTestId("dirty").textContent).toBe("false");
    expect(states.at(-1)?.values.lockedRef).toBe("ref-1");
  });
});
