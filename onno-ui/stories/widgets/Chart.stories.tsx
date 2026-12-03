import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { Chart, TimeRange, count, sum } from "@onno/ui";
import { mockApi } from "../../.storybook/msw";

const revenue = sum("Orders", "total", { posted: true });
const orders = count("Orders");

/**
 * A server-aggregated chart over the page's time range: one measure (`measure` + `by`), a measure
 * split into series (`splitBy`), or several measures on one or two axes (`series`). Pie and donut
 * take a single series grouped by a field. With `data` it plots rows the page already has.
 */
const meta = {
  title: "Widgets/Chart",
  component: Chart,
  decorators: [(Story) => <div style={{ maxWidth: 820 }}><Story /></div>],
} satisfies Meta<typeof Chart>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The default: bars of a count per day. */
export const Bar: Story = { args: { title: "Orders per day", measure: orders } };

export const Line: Story = {
  args: { title: "Revenue per day", type: "line", measure: revenue, by: { date: "day" }, currency: "USD", points: true },
};

export const Area: Story = {
  args: { title: "Revenue per day", type: "area", measure: revenue, by: { date: "day" }, currency: "USD" },
};

/** Grouped by an enumeration: each slice in the enum value's colour. */
export const Pie: Story = { args: { title: "Orders by status", type: "pie", measure: orders, by: "status" } };

export const Donut: Story = { args: { title: "Orders by status", type: "donut", measure: orders, by: "status", donutHole: 55 } };

/** Grouped by a reference: one bar per customer. */
export const ByReference: Story = {
  args: { title: "Revenue by customer", measure: revenue, by: "customer", currency: "USD", dataLabels: "auto" },
};

/** Weekly buckets that stay weekly whatever range the page picks. */
export const FixedWeeklyBuckets: Story = {
  args: { title: "Orders per week", measure: orders, by: { date: "week" }, bucketMode: "fixed" },
};

/** One measure split into a series per status, stacked. */
export const SplitStacked: Story = {
  args: { title: "Orders by status per week", measure: orders, by: { date: "week" }, splitBy: "status", stacked: true },
};

/** Two measures on two axes, with a threshold line — the example app's "Orders & revenue". */
export const TwoAxes: Story = {
  args: {
    title: "Orders & revenue",
    hint: "Weekly posted revenue (left) against order count (right).",
    by: { date: "week" },
    bucketMode: "fixed",
    series: [
      { measure: revenue, type: "area", label: "Revenue", color: "primary", currency: "USD" },
      { measure: count("Orders", { posted: true }), type: "bar", label: "Orders", color: "warning", axis: "right" },
    ],
    axes: { left: { min: 0, label: "Revenue" }, right: { min: 0, label: "Orders" } },
    thresholds: [{ value: 5000, label: "Weekly target", color: "success", style: "dashed" }],
    legend: "top",
    curve: "linear",
  },
};

/** A register resource over time — a register's date field is `period`, not `date`. */
export const RegisterTurnover: Story = {
  args: { title: "Units sold per week", measure: sum("Book Sales", "quantity"), by: { period: "week" }, bucketMode: "fixed", type: "area", unit: "pcs" },
};

/** Viewer controls in the header: switch type and scale. */
export const WithControls: Story = {
  args: { title: "Orders per day", measure: orders, controls: ["all"] },
};

/** Rows the page already has (`data`), bucketed by date, not following the range. */
export const StaticData: Story = {
  args: {
    title: "Visitors",
    type: "line",
    timeRange: false,
    x: "day",
    value: "visits",
    data: [
      { day: "2026-11-01", visits: 120 }, { day: "2026-11-02", visits: 160 }, { day: "2026-11-03", visits: 140 },
      { day: "2026-11-04", visits: 210 }, { day: "2026-11-05", visits: 190 }, { day: "2026-11-06", visits: 260 },
    ],
  },
};

/** A shared `TimeRange` above drives the chart's window and bucket size. */
export const FollowsTimeRange: Story = {
  render: (args) => (
    <div className="flex flex-col gap-2">
      <TimeRange presets={["7d", "30d", "90d", "1y", "all"]} default="90d" id="storybook-chart" />
      <Chart {...args} />
    </div>
  ),
  args: { title: "Revenue", type: "area", measure: revenue, currency: "USD" },
};

export const Empty: Story = {
  args: { title: "Orders per day", measure: orders },
  beforeEach: mockApi(http.get("/api/list/:kind/:name/aggregate", () => HttpResponse.json({ buckets: [], truncated: false }))),
};

export const Failing: Story = {
  args: { title: "Orders per day", measure: orders },
  beforeEach: mockApi(http.get("/api/list/:kind/:name/aggregate", () => HttpResponse.json({ error: "boom" }, { status: 500 }))),
};
