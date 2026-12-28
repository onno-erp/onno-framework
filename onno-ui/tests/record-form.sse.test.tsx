import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { UiEvent } from "@/lib/types";

// Hoisted so the vi.mock factory (evaluated before module init) can close over it.
const { getCatalogItem } = vi.hoisted(() => ({ getCatalogItem: vi.fn() }));

vi.mock("@/lib/api", () => ({
  api: { getCatalogItem, validateRecord: async () => ({ fieldErrors: {}, formErrors: [] }) },
  ApiError: class ApiError extends Error {},
}));

// The form pulls in several heavy field editors it doesn't need for a plain string attribute — stub
// them so the test stays focused on the live-refresh logic (and doesn't drag in leaflet/react-aria).
vi.mock("@/components/fields/ref-select", () => ({ RefSelect: () => null }));
vi.mock("@/components/fields/date-picker", () => ({ DatePicker: () => null }));
vi.mock("@/components/maps/map-editor", () => ({ MapEditor: () => null }));
vi.mock("@/components/fields/image-picker", () => ({ ImagePicker: () => null, GalleryPicker: () => null }));
vi.mock("@/components/fields/file-picker", () => ({ FilePicker: () => null }));
vi.mock("@/components/actions/record-actions", () => ({ RecordActions: () => null }));

// The server's live stream, driven by the test.
let emit: (event: UiEvent) => void = () => {};
vi.mock("@/lib/ui-event-bus", () => ({
  subscribeUiEvents: (listener: (event: UiEvent) => void) => {
    emit = listener;
    return () => {};
  },
}));

import { RecordForm, type FormDescriptor } from "@/components/entities/record-form";
import { invalidateEntity, queryClient, startQueryInvalidation } from "@/lib/query";
import { setModel } from "@/lib/model-store";
import type { AppModel } from "@/lib/app-model";

// A minimal editable catalog form: one plain String attribute rendered as a text input.
function makeForm(overrides?: Partial<FormDescriptor>): FormDescriptor {
  return {
    kind: "catalogs",
    name: "rooms",
    id: "r1",
    meta: {
      name: "Rooms",
      attributes: [
        {
          fieldName: "label",
          columnName: "label",
          displayName: "Label",
          javaType: "String",
          length: 200,
          scale: 0,
          required: false,
          visibleInForm: true,
          order: 0,
        } as never,
      ],
    },
    initial: { _id: "r1", label: "Old value" },
    ...overrides,
  };
}

// The server reports a change to the open record; it reaches the form through the query cache.
function dataEvent() {
  act(() => emit({ type: "updated", entityType: "catalog", entityName: "Rooms", id: "r1" }));
}

let stopInvalidation: () => void = () => {};
beforeEach(() => {
  setModel({
    entities: [{ kind: "catalogs", name: "rooms", logicalName: "Rooms", title: "Rooms", context: "", route: "/catalogs/rooms", canWrite: true }],
    informationRegisters: [],
    constants: [],
  } as unknown as AppModel);
  stopInvalidation = startQueryInvalidation();
});

afterEach(() => {
  cleanup();
  stopInvalidation();
  queryClient.clear();
  getCatalogItem.mockReset();
  vi.useRealTimers();
});

describe("RecordForm live refresh (#244)", () => {
  it("refreshes a stale initial view mounted while the change is still pending", async () => {
    vi.useFakeTimers();
    getCatalogItem.mockResolvedValue({ _id: "r1", label: "Server value" });
    dataEvent();
    vi.advanceTimersByTime(15);
    render(<RecordForm form={makeForm()} />);
    await act(async () => vi.advanceTimersByTimeAsync(85));
    expect(screen.getByDisplayValue("Server value")).toBeTruthy();
    expect(getCatalogItem).toHaveBeenCalledTimes(1);
  });

  const changes = {
    update: () => emit({ type: "updated", entityType: "catalog", entityName: "Rooms", id: "r1" }),
    create: () => emit({ type: "created", entityType: "catalog", entityName: "Rooms", id: "r2" }),
    collectionCommand: () => invalidateEntity("catalogs/rooms"),
    recordCommand: () => invalidateEntity("catalogs/rooms", ["r1"]),
  };
  it.each([
    ["update", "collectionCommand"],
    ["create", "recordCommand"],
    ["update", "create"],
    ["create", "update"],
  ] as const)(
    "keeps the warning for a changed draft during a burst (%s then %s)", async (first, second) => {
      vi.useFakeTimers();
      render(<RecordForm form={makeForm()} />);
      fireEvent.change(screen.getByDisplayValue("Old value"), { target: { value: "My draft" } });
      act(changes[first]);
      vi.advanceTimersByTime(20);
      act(changes[second]);
      await act(async () => vi.advanceTimersByTimeAsync(100));
      expect(screen.getByText("This record changed elsewhere.")).toBeTruthy();
      expect(screen.getByDisplayValue("My draft")).toBeTruthy();
      expect(getCatalogItem).not.toHaveBeenCalled();
    },
  );

  it("refreshes a form opened with a differently cased route (#247)", async () => {
    getCatalogItem.mockResolvedValue({ _id: "r1", label: "Server value" });
    render(<RecordForm form={makeForm({ name: "ROOMS" })} />);
    dataEvent();
    expect(await screen.findByDisplayValue("Server value")).toBeTruthy();
    expect(getCatalogItem).toHaveBeenCalledTimes(1);
  });

  it("refetches and updates fields in place on an external change when there are no local edits", async () => {
    getCatalogItem.mockResolvedValue({ _id: "r1", label: "Server value" });
    render(<RecordForm form={makeForm()} />);

    const input = () => screen.getByDisplayValue("Old value") as HTMLInputElement;
    expect(input()).toBeTruthy();

    dataEvent();

    await waitFor(() => expect(getCatalogItem).toHaveBeenCalledWith("rooms", "r1"));
    await waitFor(() => expect(screen.getByDisplayValue("Server value")).toBeTruthy());
  });

  it("ignores a change to another record of the entity", async () => {
    getCatalogItem.mockResolvedValue({ _id: "r1", label: "Server value" });
    render(<RecordForm form={makeForm()} />);
    act(() => emit({ type: "updated", entityType: "catalog", entityName: "Rooms", id: "r2" }));
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(getCatalogItem).not.toHaveBeenCalled();
  });

  it("refreshes a clean form quietly when a command refreshes its entity", async () => {
    getCatalogItem.mockResolvedValue({ _id: "r1", label: "Server value" });
    render(<RecordForm form={makeForm()} />);
    act(() => invalidateEntity("catalogs/rooms"));
    await waitFor(() => expect(screen.getByDisplayValue("Server value")).toBeTruthy());
    expect(screen.queryByText("This record changed elsewhere.")).toBeNull();
  });

  it("keeps Undo until Reload replaces the draft, even when the server returns the original row", async () => {
    const form = makeForm();
    form.meta.tabularSections = [{ name: "lines", tableName: "lines", attributes: form.meta.attributes }];
    form.initial = { ...form.initial, lines: [{ label: "Original row" }] };
    getCatalogItem.mockResolvedValue(form.initial);
    render(<RecordForm form={form} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove row 1" }));
    dataEvent();
    const reload = await screen.findByText("Reload");
    expect(screen.getByRole("button", { name: "Undo remove" })).toBeEnabled();
    fireEvent.click(reload);
    expect(await screen.findByDisplayValue("Original row")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo remove" })).not.toBeInTheDocument();
  });

  it("does not clobber unsaved edits — shows a reload banner instead", async () => {
    getCatalogItem.mockResolvedValue({ _id: "r1", label: "Server value" });
    render(<RecordForm form={makeForm()} />);

    // Edit locally → the form is now dirty.
    const field = screen.getByDisplayValue("Old value") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "My draft" } });

    dataEvent();

    // Dirty → no silent refetch; a non-destructive banner appears offering a reload.
    await waitFor(() => expect(screen.getByText("This record changed elsewhere.")).toBeTruthy());
    expect(getCatalogItem).not.toHaveBeenCalled();
    expect((screen.getByDisplayValue("My draft") as HTMLInputElement).value).toBe("My draft");

    // Explicit Reload discards the draft and takes the stored record.
    fireEvent.click(screen.getByText("Reload"));
    await waitFor(() => expect(getCatalogItem).toHaveBeenCalledWith("rooms", "r1"));
    await waitFor(() => expect(screen.getByDisplayValue("Server value")).toBeTruthy());
    expect(screen.queryByText("This record changed elsewhere.")).toBeNull();
  });
});
