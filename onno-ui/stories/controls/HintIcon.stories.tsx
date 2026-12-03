import type { Meta, StoryObj } from "@storybook/react-vite";
import { HintIcon, Label } from "@onno/ui";

/**
 * A muted "?" that shows help text on hover or focus — next to field labels, column headers and
 * widget titles. Renders nothing for blank text, so pass optional hints unconditionally.
 */
const meta = {
  title: "Controls/HintIcon",
  component: HintIcon,
  parameters: { onno: { model: false } },
  args: { text: "The price the customer pays before discounts and tax." },
} satisfies Meta<typeof HintIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const NextToLabel: Story = {
  render: (args) => (
    <div className="flex items-center gap-1.5">
      <Label>List price</Label>
      <HintIcon {...args} />
    </div>
  ),
};

export const Sizes: Story = {
  render: (args) => (
    <div className="flex items-center gap-3">
      <HintIcon {...args} size={12} />
      <HintIcon {...args} size={14} />
      <HintIcon {...args} size={20} />
      <HintIcon {...args} color="hsl(var(--primary))" />
    </div>
  ),
};

/** Blank text renders nothing. */
export const Empty: Story = { args: { text: "" } };
