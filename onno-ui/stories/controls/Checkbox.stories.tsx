import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Checkbox, Label } from "@onno/ui";

/** A boolean field and the list's row-selection control. Supports `"indeterminate"` for select-all. */
const meta = {
  title: "Controls/Checkbox",
  component: Checkbox,
  parameters: { onno: { model: false } },
  args: { "aria-label": "Posted" },
} satisfies Meta<typeof Checkbox>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Checked: Story = { args: { defaultChecked: true } };

export const Indeterminate: Story = { args: { checked: "indeterminate" } };

export const Disabled: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <Checkbox disabled aria-label="Disabled" />
      <Checkbox disabled defaultChecked aria-label="Disabled checked" />
    </div>
  ),
};

export const Invalid: Story = { args: { "aria-invalid": true } };

/** Select-all over a group, the way list headers use it. */
export const SelectAll: Story = {
  render: function SelectAllStory() {
    const books = ["Dune", "Neuromancer", "Hyperion"];
    const [picked, setPicked] = useState<string[]>(["Dune"]);
    const all = picked.length === books.length ? true : picked.length ? "indeterminate" : false;
    return (
      <div className="grid gap-2">
        <div className="flex items-center gap-2">
          <Checkbox id="all" checked={all} onCheckedChange={(v) => setPicked(v === true ? books : [])} />
          <Label htmlFor="all">All books</Label>
        </div>
        {books.map((b) => (
          <div key={b} className="flex items-center gap-2 pl-6">
            <Checkbox
              id={b}
              checked={picked.includes(b)}
              onCheckedChange={(v) => setPicked((p) => (v === true ? [...p, b] : p.filter((x) => x !== b)))}
            />
            <Label htmlFor={b}>{b}</Label>
          </div>
        ))}
      </div>
    );
  },
};
