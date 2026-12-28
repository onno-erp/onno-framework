import { Chart, formatRecordNumber, RecentRecords, Row } from "@onno/ui";
import { OrdersBoard } from "../components/OrdersBoard";
import { OrderActivity } from "../components/OrderActivity";
import { allOrders, postedOrders, revenue } from "../lib/measures";

/** Admin breakdown below the shared store overview. Charts follow its time picker. */
export function DashboardPage() {
  return (
    <>
      <Row>
        <Chart title="Orders by status" type="pie" measure={allOrders} by="status" hint="Where orders sit in the lifecycle." />
        <Chart title="Revenue by day" type="area" measure={revenue} by={{ date: "day" }} currency="USD" colors={["var(--books-graph)"]} hint="Posted-order revenue over time." />
      </Row>

      <Chart
        title="Orders & revenue"
        hint="Weekly posted revenue (left axis) against order count (right axis)."
        by={{ date: "week" }}
        bucketMode="fixed"
        series={[
          { measure: revenue, type: "area", label: "Revenue", color: "primary", currency: "USD" },
          { measure: postedOrders, type: "bar", label: "Orders", color: "warning", axis: "right" },
        ]}
        axes={{ left: { min: 0, label: "Revenue" }, right: { min: 0, label: "Orders" } }}
        thresholds={[{ value: 5000, label: "Weekly target", color: "success", style: "dashed" }]}
        legend="top"
        curve="linear"
      />

      <RecentRecords
        title="Recent orders"
        entity="Orders"
        limit={10}
        primary={(o) => `${formatRecordNumber(o.number)} · ${o.customerDisplay ?? ""}`}
        secondary={(o) => o.statusDisplay}
        amount={(o) => o.total}
        currency="USD"
      />

      <OrderActivity limit={10} />

      <OrdersBoard open />
    </>
  );
}
