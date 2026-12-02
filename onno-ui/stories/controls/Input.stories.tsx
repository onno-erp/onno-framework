import type { Meta, StoryObj } from "@storybook/react-vite";
import { Input, Label } from "@onno/ui";

/** The single-line text field every form and filter uses. Pair it with `Label htmlFor`. */
const meta = {
  title: "Controls/Input",
  component: Input,
  parameters: { onno: { model: false } },
  args: { placeholder: "Search books…" },
  decorators: [(Story) => <div className="max-w-sm"><Story /></div>],
} satisfies Meta<typeof Input>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithLabel: Story = {
  render: (args) => (
    <div className="grid gap-2">
      <Label htmlFor="customer-name">Customer name</Label>
      <Input id="customer-name" {...args} placeholder="Ada Lovelace" />
    </div>
  ),
};

export const Filled: Story = { args: { defaultValue: "The Pragmatic Programmer" } };

export const Disabled: Story = { args: { disabled: true, defaultValue: "Read only value" } };

export const Invalid: Story = {
  args: { "aria-invalid": true, defaultValue: "not-an-email" },
};

export const Types: Story = {
  render: () => (
    <div className="grid gap-3">
      <Input type="email" placeholder="email@example.com" aria-label="Email" />
      <Input type="number" placeholder="0.00" aria-label="Amount" />
      <Input type="password" placeholder="Password" aria-label="Password" />
      <Input type="file" aria-label="File" />
    </div>
  ),
};
