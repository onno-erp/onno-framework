import type { Meta, StoryObj } from "@storybook/react-vite";
import { Chart, Row, Stat, TimeRange, count, sum } from "@onno/ui";

/**
 * The page's shared time picker. Every `Stat`, `Sparkline`, `Gauge` and `Chart` on the page
 * windows by the range it selects, and charts pick their bucket from it (drag across a chart to
 * zoom). Tune `presets` and `default` per page; the viewer's choice is saved per `id` (default: the
 * route). Put one per page, above the widgets it drives.
 */
const meta = {
  title: "Widgets/TimeRange",
  component: TimeRange,
  args: { id: "storybook-time-range" },
} satisfies Meta<typeof TimeRange>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const CustomPresets: Story = {
  args: { presets: ["15m", "1h", "24h", "7d", "30d", "all"], default: "24h" },
};

/** Change the range: the stats and the chart below refetch for the new window. */
export const DrivingWidgets: Story = {
  args: { presets: ["7d", "30d", "90d", "1y", "all"], default: "30d" },
  render: (args) => (
    <div className="flex flex-col gap-2">
      <TimeRange {...args} />
      <Row>
        <Stat title="Orders" measure={count("Orders")} />
        <Stat title="Revenue" measure={sum("Orders", "total", { posted: true })} currency="USD" />
      </Row>
      <Chart title="Revenue" type="area" measure={sum("Orders", "total", { posted: true })} currency="USD" />
    </div>
  ),
};
