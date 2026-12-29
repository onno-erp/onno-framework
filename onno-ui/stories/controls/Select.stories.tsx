import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@onno/ui";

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

const statusOptions = statuses.map(({ value, label }) => (
  <SelectItem key={value} value={value}>{label}</SelectItem>
));

function StatusSelect({ defaultOpen }: { defaultOpen?: boolean }) {
  const [value, setValue] = useState("CONFIRMED");
  return (
    <div className="grid gap-2">
      <Label htmlFor="status">Status</Label>
      <Select defaultOpen={defaultOpen} value={value} onValueChange={setValue}>
        <SelectTrigger id="status"><SelectValue placeholder="Select status" /></SelectTrigger>
        <SelectContent>{statusOptions}</SelectContent>
      </Select>
    </div>
  );
}

export const Default: Story = {
  render: () => <StatusSelect />,
};

export const Placeholder: Story = {
  render: () => (
    <Select>
      <SelectTrigger aria-label="Status"><SelectValue placeholder="Select status" /></SelectTrigger>
      <SelectContent>{statusOptions}</SelectContent>
    </Select>
  ),
};

export const Disabled: Story = {
  render: () => (
    <Select disabled defaultValue="SHIPPED">
      <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
      <SelectContent>{statusOptions}</SelectContent>
    </Select>
  ),
};

export const Open: Story = {
  render: () => (
    <div className="h-72">
      <StatusSelect defaultOpen />
    </div>
  ),
};

/** An optional choice: `onClear` puts the clear button beside the chevron (null while it is empty). */
export const Clearable: Story = {
  render: function ClearableStory() {
    const [value, setValue] = useState("CONFIRMED");
    return (
      <Select value={value} onValueChange={setValue}>
        <SelectTrigger aria-label="Status" onClear={value ? () => setValue("") : null}>
          <SelectValue placeholder="No status" />
        </SelectTrigger>
        <SelectContent>{statusOptions}</SelectContent>
      </Select>
    );
  },
};
