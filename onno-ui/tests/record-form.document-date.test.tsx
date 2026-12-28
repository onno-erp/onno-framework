import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { createDocument, updateDocument, validateRecord } = vi.hoisted(() => ({
  createDocument: vi.fn(), updateDocument: vi.fn(), validateRecord: vi.fn(),
}));
vi.mock("@/lib/api", () => ({
  api: { createDocument, updateDocument, validateRecord },
  ApiError: class ApiError extends Error {},
}));
vi.mock("@/components/fields/date-time-picker", () => ({
  DateTimePicker: ({ value, onChange, "aria-label": label }: { value?: string; onChange: (v: string) => void; "aria-label": string }) =>
    <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />,
}));
vi.mock("@/components/actions/record-actions", () => ({ RecordActions: () => null }));

import { RecordForm, type FormDescriptor } from "@/components/entities/record-form";

const form = (id: string | null, over: Partial<FormDescriptor> = {}): FormDescriptor => ({
  kind: "documents", name: "flights", id,
  meta: {
    name: "Flights", autoNumber: true, attributes: [],
    systemColumns: [{ fieldName: "date", columnName: "_date", displayName: "Departure" }],
  },
  initial: id ? { id, number: "CH-200", date: "2026-03-03T07:30:00" } : null,
  ...over,
} as FormDescriptor);
const write = () => fireEvent.click(screen.getByRole("button", { name: /^(Write|Create)$/ }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a document's date", () => {
  it("is edited in the standard form, and sent only when set", async () => {
    validateRecord.mockResolvedValue({ fieldErrors: {}, formErrors: [] });
    createDocument.mockResolvedValue({ id: "f1" });
    render(<RecordForm form={form(null)} />);
    write();
    await waitFor(() => expect(createDocument).toHaveBeenCalledTimes(1));
    expect(createDocument.mock.calls[0][1]).not.toHaveProperty("date");
    cleanup();

    render(<RecordForm form={form(null)} />);
    fireEvent.change(screen.getByLabelText("Departure"), { target: { value: "2026-04-01T10:00" } });
    write();
    await waitFor(() => expect(createDocument).toHaveBeenCalledTimes(2));
    expect(createDocument.mock.calls[1][1]).toMatchObject({ date: "2026-04-01T10:00" });
  });

  it("shows the stored date and leaves an unchanged one out of the update", async () => {
    validateRecord.mockResolvedValue({ fieldErrors: {}, formErrors: [] });
    updateDocument.mockResolvedValue({ id: "f1", date: "2026-03-03T07:30:00" });
    render(<RecordForm form={form("f1")} />);
    expect(screen.getByLabelText("Departure")).toHaveValue("2026-03-03T07:30:00");
    write();
    await waitFor(() => expect(updateDocument).toHaveBeenCalled());
    expect(updateDocument.mock.calls[0][2]).not.toHaveProperty("date");
  });
});
