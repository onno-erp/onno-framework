import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SearchInput } from "@/components/ui/search-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const clear = () => document.querySelector("[data-field-clear]");

describe("a control that cannot be edited cannot be cleared", () => {
  it("disabled or read-only search", () => {
    const { rerender } = render(<SearchInput value="Dune" onValueChange={vi.fn()} />);
    expect(clear()).not.toBeNull();
    rerender(<SearchInput value="Dune" disabled onValueChange={vi.fn()} />);
    expect(clear()).toBeNull();
    rerender(<SearchInput value="Dune" readOnly onValueChange={vi.fn()} />);
    expect(clear()).toBeNull();
  });

  it("a select disabled at its root", () => {
    const select = (disabled: boolean) => (
      <Select value="a" disabled={disabled}>
        <SelectTrigger aria-label="Status" onClear={vi.fn()}><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="a">New</SelectItem></SelectContent>
      </Select>
    );
    const { rerender } = render(select(false));
    expect(clear()).not.toBeNull();
    rerender(select(true));
    expect((screen.getByRole("combobox") as HTMLButtonElement).disabled).toBe(true);
    expect(clear()).toBeNull();
  });
});
