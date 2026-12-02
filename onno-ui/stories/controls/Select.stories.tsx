import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Label, Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@onno/ui";

/**
 * A closed list of options (enum fields, small fixed choices). A popover on desktop, a sheet on
 * touch layouts. For references to catalog/document records use `RefSelect`.
 */
const meta = {
  title: "Controls/Select",
  component: Select,
  parameters: { onno: { model: false } },
  decorators: [(Story) => <div className="max-w-xs"><Story /></div>],
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

const statuses = [
  { value: "NEW", label: "New" },
  { value: "CONFIRMED", label: "Confirmed" },
  { value: "SHIPPED", label: "Shipped" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELLED", label: "Cancelled" },
];

export const Default: Story = {
  render: function SelectStory() {
    const [value, setValue] = useState<string>("CONFIRMED");
    return (
      <div className="grid gap-2">
        <Label htmlFor="status">Status</Label>
        <Select value={value} onValueChange={setValue}>
          <SelectTrigger id="status"><SelectValue placeholder="Select status" /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {statuses.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
    );
  },
};

export const Placeholder: Story = {
  render: () => (
    <Select>
      <SelectTrigger aria-label="Status"><SelectValue placeholder="Select status" /></SelectTrigger>
      <SelectContent>
        {statuses.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
      </SelectContent>
    </Select>
  ),
};

export const Disabled: Story = {
  render: () => (
    <Select disabled defaultValue="SHIPPED">
      <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
      <SelectContent>
        {statuses.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
      </SelectContent>
    </Select>
  ),
};

export const Open: Story = {
  render: () => (
    <div className="h-72">
      <Select defaultOpen defaultValue="NEW">
        <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
        <SelectContent>
          {statuses.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  ),
};
