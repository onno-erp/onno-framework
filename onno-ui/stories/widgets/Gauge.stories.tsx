import type { Meta, StoryObj } from "@storybook/react-vite";
import { Gauge, count, sum } from "@onno/ui";

/**
 * Progress towards a target: a measure against a fixed number or against another measure. Use it
 * for goals and capacity (revenue vs target, posted vs all).
 */
const meta = {
  title: "Widgets/Gauge",
  component: Gauge,
  decorators: [(Story) => <div style={{ maxWidth: 360 }}><Story /></div>],
} satisfies Meta<typeof Gauge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FixedTarget: Story = {
  args: { title: "Revenue vs target", measure: sum("Orders", "total", { posted: true }), target: 5000, currency: "USD" },
};

/** The target is itself a measure: the share of orders that are posted. */
export const MeasureTarget: Story = {
  args: { title: "Posted orders", measure: count("Orders", { posted: true }), target: count("Orders") },
};

export const Accent: Story = {
  args: { title: "Open orders (cap 50)", measure: count("Orders", { open: true }), target: 50, colors: ["warning"] },
};
