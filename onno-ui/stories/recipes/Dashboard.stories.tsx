import type { Meta, StoryObj } from "@storybook/react-vite";
import { Chart, EntityList, Page, RecentRecords, Row, Stat, TimeRange, count, sum } from "@onno/ui";

/**
 * A home dashboard composed only from public `@onno/ui` exports — the shape of the bookstore
 * example's `pages/DashboardPage.tsx`. Measures are defined once and shared; one `TimeRange` drives
 * every stat and chart; the working list sits below the numbers.
 *
 *   defineApp({ pages: [{ path: "/", component: DashboardPage }] });
 */
const meta = {
  title: "Recipes/Dashboard",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

// lib/measures.ts in an app
const openOrders = count("Orders", { open: true });
const allOrders = count("Orders");
const postedOrders = count("Orders", { posted: true });
const revenue = sum("Orders", "total", { posted: true });

function DashboardPage() {
  return (
    <Page title="Dashboard" subtitle="Onno Books — orders and stock at a glance">
      <TimeRange title="Time range" presets={["24h", "7d", "30d", "90d", "1y", "all"]} default="all" id="recipe-dashboard" />
      <Row>
        <Stat title="Open orders" measure={openOrders} compare trend={false} hint="Orders not yet completed or cancelled." />
        <Stat title="Total orders" measure={allOrders} compare trend={false} />
        <Stat title="Revenue (posted)" measure={revenue} currency="USD" compare trend={false} />
      </Row>
      <Row>
        <Chart title="Orders by status" type="pie" measure={allOrders} by="status" />
        <Chart title="Revenue by day" type="area" measure={revenue} by={{ date: "day" }} currency="USD" />
      </Row>
      <Chart
        title="Orders & revenue"
        by={{ date: "week" }}
        bucketMode="fixed"
        series={[
          { measure: revenue, type: "area", label: "Revenue", color: "primary", currency: "USD" },
          { measure: postedOrders, type: "bar", label: "Orders", color: "warning", axis: "right" },
        ]}
        axes={{ left: { min: 0, label: "Revenue" }, right: { min: 0, label: "Orders" } }}
        legend="top"
      />
      <Row widths={[1, 2]}>
        <RecentRecords
          title="Recent orders"
          entity="Orders"
          limit={8}
          primary={(o) => `${o.number} · ${o.customerDisplay ?? ""}`}
          secondary={(o) => o.statusDisplay as string}
          amount={(o) => Number(o.total)}
          currency="USD"
        />
        <EntityList entity="Orders" where={{ open: true }} defaultGroupBy="status" />
      </Row>
    </Page>
  );
}

export const Default: Story = { render: () => <DashboardPage /> };
