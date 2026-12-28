import type { Meta, StoryObj } from "@storybook/react-vite";
import { Setting } from "@onno/ui";

/**
 * An editor for one `@Constant` — a singleton business setting (company name, default currency).
 * Settings are administrators' business; put them on an admin-only page.
 */
const meta = {
  title: "Widgets/Setting",
  tags: ["!dev"],
  component: Setting,
  decorators: [(Story) => <div style={{ maxWidth: 480 }}><Story /></div>],
  args: { constant: "Store Name", title: "Store name", hint: "The trading name of the shop, shown across the app." },
} satisfies Meta<typeof Setting>;

export default meta;
type Story = StoryObj<typeof meta>;

export const StoreName: Story = {};

export const CustomLabel: Story = { args: { label: "Trading name" } };
