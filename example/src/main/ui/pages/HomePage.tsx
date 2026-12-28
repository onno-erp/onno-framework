import { useState, type ReactNode } from "react";
import {
  Card, Page, PageHeader, RouteLink, Segmented, Stat, TimeRange, formatDate, formatMoney, formatRecordNumber,
  links, useAggregate, useHasRole, useRecords,
} from "@onno/ui";
import { ArrowUpRight, ChevronRight } from "@onno/ui/icons";
import { BookCover } from "../components/BookCover";
import { NewOrderButton } from "../components/NewOrderButton";
import { phase } from "../lib/appearance";
import { allOrders, openOrders, revenue, unitsSold } from "../lib/measures";
import { DashboardPage } from "./DashboardPage";

/** The time picker scopes the stats. The activity feed always follows the latest orders. */
export function HomePage() {
  const admin = useHasRole("ADMIN");
  const actions = (
    <>
      <div className="books-period">
        <TimeRange title="Sales period" presets={["7d", "30d", "90d", "1y", "all"]} default="30d" />
      </div>
      <NewOrderButton />
    </>
  );
  return (
    <Page className={phase ? "books-home phase-overview mx-auto max-w-[1480px] gap-6" : "books-home"}>
      {phase ? (
        <div className="books-heading flex flex-wrap items-center gap-3">
          <h1 className="mr-auto text-3xl font-semibold tracking-[-0.045em]">Store overview</h1>
          {actions}
        </div>
      ) : (
        <PageHeader title="Store overview" subtitle="Sales and orders at Onno Books" actions={actions} />
      )}
      <section aria-label="Sales summary" className="books-stats grid gap-3">
        <Stat title="Posted revenue" measure={revenue} currency="USD" colors={phase ? ["#D5FF45"] : undefined} />
        <Stat title="Total orders" measure={allOrders} colors={phase ? ["var(--books-graph)"] : undefined} />
        <Stat title="Open orders" measure={openOrders} colors={phase ? ["#8C83E5"] : undefined} />
        {!phase && <Stat title="Books sold" measure={unitsSold} />}
      </section>
      {admin ? <DashboardPage /> : (
        <div className={phase ? "books-activity grid items-start gap-5" : "books-activity grid gap-3"}>
          <RecentOrders />
          <Bestsellers />
        </div>
      )}
    </Page>
  );
}

function ActivityPanel({ title, action, children }: { title: string; action: ReactNode; children: ReactNode }) {
  const header = (
    <div className={phase ? "mb-3 flex h-8 items-center justify-between" : "flex min-h-14 items-center justify-between gap-2 px-4 py-3"}>
      <h2 className={phase ? "text-base font-semibold tracking-tight" : "text-sm font-medium"}>{title}</h2>
      {action}
    </div>
  );
  return phase ? (
    <section className="min-w-0">{header}<Card className="overflow-hidden">{children}</Card></section>
  ) : (
    <Card className="min-w-0 overflow-hidden">{header}{children}</Card>
  );
}

function RecentOrders() {
  const [filter, setFilter] = useState<"all" | "open">("all");
  const { data, isError } = useRecords("Orders", {
    where: filter === "open" ? { open: true } : undefined,
    sort: "-date",
    limit: 7,
  });
  return (
    <ActivityPanel title="Recent orders" action={
      <Segmented value={filter} onChange={setFilter} options={[
        { value: "all", label: "All" }, { value: "open", label: "Open" },
      ]} />
    }>
        <div className="order-line bg-muted/50 text-xs font-medium text-muted-foreground" aria-hidden>
          <span>Customer</span><span className="order-number">Order</span>
          <span className="order-date">Date</span><span>Status</span><span className="text-right">Total</span>
        </div>
        {isError || !data?.length ? (
          <p role="status" className="p-6 text-muted-foreground">
            {isError ? "Could not load orders." : !data ? "Loading orders…" : filter === "open" ? "No open orders." : "No orders yet."}
          </p>
        ) : data.map((order) => {
          const customer = order.customerDisplay || "Unknown customer";
          const number = formatRecordNumber(order.number);
          return (
            <RouteLink key={order.id} to={links.record("Orders", order.id)}
              aria-label={`Order ${number}, ${customer}, ${formatDate(order.date)}, ${order.statusDisplay || "No status"}, ${formatMoney(order.total, "USD")}`}
              className="order-line border-t text-[13px] transition-colors hover:bg-muted/60 focus-visible:bg-muted">
              <span className="flex min-w-0 items-center gap-2.5 font-medium">
                <span aria-hidden className="customer-initials">{customer.split(" ").slice(0, 2).map((part) => part[0])}</span>
                <span className="truncate">{customer}</span>
              </span>
              <span className="order-number text-muted-foreground">{number}</span>
              <span className="order-date text-muted-foreground">{formatDate(order.date)}</span>
              <span className="order-status" style={{ backgroundColor: order.statusColor && `${order.statusColor}16` }}>
                <span className="size-1.5 rounded-full" style={{ backgroundColor: order.statusColor }} />
                {order.statusDisplay || "No status"}
              </span>
              <span className="text-right font-medium tabular-nums">{formatMoney(order.total, "USD")}</span>
            </RouteLink>
          );
        })}
        <RouteLink className="flex h-11 items-center justify-center gap-1 border-t text-[13px] font-medium hover:bg-muted"
          to={links.list("Orders", filter === "open" ? { where: { open: true } } : undefined)}>
          {filter === "open" ? "View open orders" : "View all orders"} <ChevronRight size={14} />
        </RouteLink>
    </ActivityPanel>
  );
}

function Bestsellers() {
  const { data, isError, entity } = useAggregate(unitsSold, "book");
  if (!entity) return null;
  const titles = data?.buckets.slice().sort((a, b) => b.value - a.value).slice(0, 6);
  return (
    <ActivityPanel title="Bestsellers" action={<span className="text-xs text-muted-foreground">All time</span>}>
        {isError || !titles?.length || data?.truncated ? (
          <p role="status" className="p-6 text-muted-foreground">
            {isError || data?.truncated ? "Ranking unavailable. See the sales report." : !data ? "Loading sales…" : "No book sales yet."}
          </p>
        ) : titles.map(({ key, label, value }) => (
          <RouteLink key={String(key)} to={links.record("Books", String(key))}
            className="flex items-center gap-3 border-b px-4 py-3 last:border-0 hover:bg-muted/60">
            <BookCover title={label || "Untitled"} small />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-[13px] font-medium leading-tight">{label}</span>
              <span className="mt-1 block text-xs text-muted-foreground">{value} {value === 1 ? "copy" : "copies"} sold</span>
            </span>
            <ArrowUpRight size={15} className="shrink-0 text-muted-foreground" />
          </RouteLink>
        ))}
    </ActivityPanel>
  );
}
