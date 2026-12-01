import type { Meta, StoryObj } from "@storybook/react-vite";
import { Badge } from "@onno/ui";

/**
 * A compact status or count chip. Pass `color` (an `@EnumLabel(color = …)` hex) to paint it as the
 * same status pill entity lists show — the text colour is derived for contrast.
 */
const meta = {
  title: "Controls/Badge",
  component: Badge,
  parameters: { onno: { model: false } },
  args: { children: "Posted" },
  argTypes: {
    variant: { control: "select", options: ["default", "secondary", "destructive", "outline", "success", "warning"] },
    color: { control: "color" },
  },
} satisfies Meta<typeof Badge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-2">
      {(["default", "secondary", "outline", "success", "warning", "destructive"] as const).map((variant) => (
        <Badge key={variant} {...args} variant={variant}>{variant}</Badge>
      ))}
    </div>
  ),
};

/** Enum status pills, coloured like the spreadsheet cells they replace. */
export const EnumColors: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      <Badge color="#F4C7C3">New</Badge>
      <Badge color="#FCE8B2">Confirmed</Badge>
      <Badge color="#B7E1CD">Shipped</Badge>
      <Badge color="#0B8043">Completed</Badge>
      <Badge color="#3C78D8">Invoiced</Badge>
      <Badge color="#5B2C6F">Archived</Badge>
      <Badge color="#000000">Black</Badge>
      <Badge color="#FFFFFF">White</Badge>
    </div>
  ),
};

export const LongText: Story = {
  args: { children: "Awaiting supplier confirmation before shipping" },
};
