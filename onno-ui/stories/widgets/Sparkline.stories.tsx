import type { Meta, StoryObj } from "@storybook/react-vite";
import { Sparkline, count, sum } from "@onno/ui";

/**
 * A compact trend: a measure's series over the page's time range with its latest value. Use it
 * where a full `Chart` is too much — a side rail, a dense row of indicators.
 */
const meta = {
  title: "Widgets/Sparkline",
  component: Sparkline,
  decorators: [(Story) => <div style={{ maxWidth: 360 }}><Story /></div>],
} satisfies Meta<typeof Sparkline>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Orders: Story = { args: { title: "Orders per day", measure: count("Orders") } };

export const WeeklyRevenue: Story = {
  args: { title: "Revenue per week", measure: sum("Orders", "total", { posted: true }), by: { date: "week" }, currency: "USD" },
};

export const Line: Story = {
  args: { title: "Units sold", measure: sum("Book Sales", "quantity"), type: "line", colors: ["chart-4"] },
};

/** Points the page already has. */
export const StaticPoints: Story = {
  args: { title: "Signups", points: [3, 5, 4, 8, 6, 9, 12, 10], value: 10 },
};
