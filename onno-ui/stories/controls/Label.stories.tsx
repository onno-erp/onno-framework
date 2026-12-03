import type { Meta, StoryObj } from "@storybook/react-vite";
import { Checkbox, Input, Label } from "@onno/ui";

/** A field caption. `htmlFor` ties it to its control; it dims when a `peer` control is disabled. */
const meta = {
  title: "Controls/Label",
  component: Label,
  parameters: { onno: { model: false } },
  args: { children: "Warehouse" },
} satisfies Meta<typeof Label>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const ForInput: Story = {
  render: () => (
    <div className="grid max-w-sm gap-2">
      <Label htmlFor="warehouse">Warehouse</Label>
      <Input id="warehouse" placeholder="Main" />
    </div>
  ),
};

export const ForDisabledPeer: Story = {
  render: () => (
    <div className="flex items-center gap-2">
      <Checkbox id="posted" disabled />
      <Label htmlFor="posted">Posted (disabled peer)</Label>
    </div>
  ),
};
