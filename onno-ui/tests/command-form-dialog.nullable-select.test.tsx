import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { CommandFormDialog } from "@/components/actions/command-form-dialog";

afterEach(cleanup);

describe("CommandFormDialog nullable selects (#270)", () => {
  it("keeps a clear option for an optional select after a value is chosen", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const onSubmit = vi.fn();
    render(
      <CommandFormDialog
        title="Run"
        fields={[
          {
            key: "status",
            label: "Status",
            type: "select",
            options: ["Planned", "Done"],
            value: "Planned",
          },
        ]}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );

    const select = screen.getByRole("combobox");
    const dialogRoot = screen.getByRole("dialog").parentElement;
    fireEvent.keyDown(select, { key: "ArrowDown" });
    const noSelection = await screen.findByRole("option", { name: "No selection" });
    // Nested overlays must portal into the modal subtree. Portalling to document.body makes React
    // Aria's focus trap immediately dismiss the menu in the real browser.
    expect(dialogRoot?.contains(noSelection)).toBe(true);
    fireEvent.click(noSelection);
    fireEvent.click(screen.getByRole("button", { name: "Run" }));

    expect(onSubmit).toHaveBeenCalledWith({ status: "" });
  });

  it("does not offer clearing for a required select with a value", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    render(
      <CommandFormDialog
        title="Run"
        fields={[
          {
            key: "status",
            label: "Status",
            type: "select",
            options: ["Planned", "Done"],
            value: "Planned",
            required: true,
          },
        ]}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />
    );

    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    expect(screen.queryByRole("option", { name: "No selection" })).toBeNull();
    expect(await screen.findAllByRole("option")).toHaveLength(2);
  });

  it("replaces the selected status when another option is chosen with the keyboard", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    render(
      <CommandFormDialog
        title="Run"
        fields={[{ key: "status", label: "Status", type: "select", options: ["Planned", "Done"], value: "Planned", required: true }]}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const select = screen.getByRole("combobox");
    fireEvent.keyDown(select, { key: "ArrowDown" });
    expect(await screen.findByRole("option", { name: "Planned" })).toHaveAttribute("data-state", "checked");
    fireEvent.keyDown(screen.getByRole("option", { name: "Done" }), { key: "Enter" });
    expect(select).toHaveTextContent("Done");

    fireEvent.keyDown(select, { key: "ArrowDown" });
    expect(await screen.findByRole("option", { name: "Done" })).toHaveAttribute("data-state", "checked");
    expect(screen.getByRole("option", { name: "Planned" })).toHaveAttribute("data-state", "unchecked");
  });
});
