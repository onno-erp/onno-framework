/**
 * Agenda: things people pick rather than compare (deliveries, visits, trips), in time order. Each is
 * a card led by the fact it is recognised by, in large type; the day is a marker beside its cards
 * instead of a grey table row. To compare many rows column by column use `WorklistPage`.
 */
import { useState } from "react";
import { Badge, Button, EmptyState, FilterBar, Meter, Page, RouteLink, Segmented, type FilterValues } from "@onno/ui";
import { ArrowRight, CalendarX, Plus } from "@onno/ui/icons";

const STATUS = {
  expected: { label: "Expected", tone: "neutral" },
  unloading: { label: "Unloading", tone: "info" },
  late: { label: "Running late", tone: "danger" },
} as const;

type Delivery = { id: string; time: string; until: string; from: string; to: string; carrier: string; pallets: number; unloaded: number; status: keyof typeof STATUS };

const days: { day: string; month: string; weekday: string; deliveries: Delivery[] }[] = [
  { day: "12", month: "May", weekday: "Today", deliveries: [
    { id: "D-3310", time: "08:15", until: "09:00", from: "Rotterdam", to: "Dock 2", carrier: "Van Dijk Logistics", pallets: 33, unloaded: 21, status: "unloading" },
    { id: "D-3312", time: "10:30", until: "11:15", from: "Antwerp", to: "Dock 4", carrier: "Meuse Freight", pallets: 26, unloaded: 0, status: "late" },
  ] },
  { day: "13", month: "May", weekday: "Tuesday", deliveries: [
    { id: "D-3318", time: "07:40", until: "08:20", from: "Hamburg", to: "Dock 1", carrier: "Nordfracht", pallets: 18, unloaded: 0, status: "expected" },
  ] },
];

function DeliveryCard({ delivery: d }: { delivery: Delivery }) {
  return (
    <li className="relative flex flex-col gap-4 rounded-panel border border-border bg-card p-5 transition-colors hover:border-primary/40 md:flex-row md:items-center md:gap-8">
      <div className="flex shrink-0 items-baseline gap-2 md:w-32 md:flex-col md:gap-0">
        <span className="text-2xl font-medium tabular-nums text-foreground">{d.time}</span>
        <span className="text-xs tabular-nums text-muted-foreground">until {d.until}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-medium text-foreground">
          {/* The link covers the card, so the whole card opens it and stays one tab stop. */}
          <RouteLink to={`/deliveries/${d.id}`} className="flex items-center gap-2 outline-none after:absolute after:inset-0 after:rounded-panel focus-visible:after:ring-2 focus-visible:after:ring-ring">
            {d.from}<ArrowRight className="size-4 text-muted-foreground" aria-label="to" />{d.to}
          </RouteLink>
          <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{d.id} · {d.carrier}</p>
      </div>
      <div className="flex flex-col gap-2 md:w-48">
        <p className="flex items-baseline gap-2"><span className="text-2xl font-medium tabular-nums text-foreground">{d.pallets - d.unloaded}</span><span className="text-xs text-muted-foreground">of {d.pallets} pallets to unload</span></p>
        <Meter label={`${d.unloaded} of ${d.pallets} pallets unloaded`} total={d.pallets} segments={[{ label: "Unloaded", value: d.unloaded, tone: "info" }]} />
      </div>
    </li>
  );
}

export function AgendaPage() {
  const [filters, setFilters] = useState<FilterValues<"status">>({});
  const [scope, setScope] = useState<"next" | "past">("next");
  const text = (filters.search ?? "").toLowerCase();
  const shown = scope === "past" ? [] : days
    .map((d) => ({ ...d, deliveries: d.deliveries.filter((x) => (!filters.status || x.status === filters.status) && `${x.id} ${x.from} ${x.carrier}`.toLowerCase().includes(text)) }))
    .filter((d) => d.deliveries.length);
  return (
    <Page title="Deliveries" actions={<Button size="sm" tooltip="Reserve a dock for a truck"><Plus />Book a dock</Button>}>
      <FilterBar search="Number, city or carrier" value={filters} onChange={setFilters}
        filters={[{ key: "status", label: "Status", options: Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label })) }]}
        actions={<Segmented value={scope} onChange={setScope} options={[{ value: "next", label: "Coming" }, { value: "past", label: "Past" }]} />} />
      {shown.length ? shown.map((d) => (
        <section key={d.day} aria-label={`${d.weekday}, ${d.day} ${d.month}`} className="flex flex-col gap-3 pt-3 md:flex-row md:gap-6">
          <h2 className="flex shrink-0 items-baseline gap-2 font-medium md:w-24 md:flex-col md:gap-0 md:pt-3">
            <span className="text-display tabular-nums text-foreground">{d.day}</span>
            <span className="text-sm text-foreground">{d.month}</span>
            <span className="text-xs font-normal text-muted-foreground">{d.weekday}</span>
          </h2>
          <ul className="flex min-w-0 flex-1 flex-col gap-3">{d.deliveries.map((x) => <DeliveryCard key={x.id} delivery={x} />)}</ul>
        </section>
      )) : <EmptyState icon={CalendarX} title="No deliveries here" description="Change the filters or look at the other period." />}
    </Page>
  );
}
