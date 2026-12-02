import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { Row, Stat, TimeRange, count, sum } from "@onno/ui";
import { mockApi } from "../../.storybook/msw";

/**
 * A KPI tile: the headline figure of a measure over the page's time range, its change against the
 * previous equal-length period and a sparkline. Use it for the few numbers a page is about; put
 * several in a `Row`. With `value` (and optionally `previous`, `points`) it shows a figure the page
 * already has, without a request.
 */
const meta = {
  title: "Widgets/Stat",
  component: Stat,
  decorators: [(Story) => <div style={{ maxWidth: 360 }}><Story /></div>],
} satisfies Meta<typeof Stat>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A count with its trend and sparkline (the defaults). */
export const Count: Story = {
  args: { title: "Orders", measure: count("Orders") },
};

/** A money total: `sum` of a numeric field over posted documents, formatted as a currency. */
export const Money: Story = {
  args: { title: "Revenue (posted)", measure: sum("Orders", "total", { posted: true }), currency: "USD", hint: "Sum of order totals across posted orders." },
};

/** A headline only, with a badge comparing to the preceding period. */
export const CompareBadge: Story = {
  args: { title: "Open orders", measure: count("Orders", { open: true }), compare: true, trend: false },
};

/** `ratioTo` turns the headline into a percentage of another measure. */
export const Ratio: Story = {
  args: { title: "Share posted", measure: count("Orders", { posted: true }), ratioTo: count("Orders"), unit: "%", format: "decimal" },
};

/** A register measure: movements summed signed (receipts add, expenses subtract). */
export const RegisterResource: Story = {
  args: { title: "Units sold", measure: sum("Book Sales", "quantity"), unit: "pcs", colors: ["chart-3"] },
};

/** A figure the page already computed — no request, no shared time range. */
export const StaticValue: Story = {
  args: { title: "Conversion", value: 42.5, previous: 38.1, points: [31, 35, 33, 38, 41, 40, 42.5], unit: "%", format: "decimal" },
};

/** Line instead of area, a custom accent, prefix unit. */
export const LineAccent: Story = {
  args: { title: "Average order", measure: sum("Orders", "total"), type: "line", colors: ["success"], unit: "$", unitPosition: "prefix", format: "decimal" },
};

/** The stats on a page follow one shared `TimeRange`. */
export const WithTimeRange: Story = {
  decorators: [(Story) => <div style={{ maxWidth: 1000 }}><Story /></div>],
  render: () => (
    <div className="flex flex-col gap-2">
      <TimeRange presets={["7d", "30d", "90d", "all"]} default="30d" id="storybook-stat" />
      <Row>
        <Stat title="Orders" measure={count("Orders")} />
        <Stat title="Open" measure={count("Orders", { open: true })} />
        <Stat title="Revenue" measure={sum("Orders", "total", { posted: true })} currency="USD" />
      </Row>
    </div>
  ),
};

/** No matching rows: the tile shows its empty headline. */
export const Empty: Story = {
  args: { title: "Orders", measure: count("Orders") },
  beforeEach: mockApi(http.get("/api/list/:kind/:name/aggregate", () => HttpResponse.json({ buckets: [], truncated: false }))),
};

/** The aggregate request fails: the tile contains the failure. */
export const Failing: Story = {
  args: { title: "Orders", measure: count("Orders") },
  beforeEach: mockApi(http.get("/api/list/:kind/:name/aggregate", () => HttpResponse.json({ error: "boom" }, { status: 500 }))),
};
