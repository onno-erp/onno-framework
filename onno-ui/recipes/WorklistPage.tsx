/**
 * Worklist: find rows and act on them. For an entity's own records use `<EntityList entity="…" />`,
 * which has search, filters, sorting, paging and bulk actions built in; this shape is for rows the
 * page computes or joins itself. Pass the query to `rows` and loading, error and retry are handled.
 */
import { useMemo, useState } from "react";
import { Badge, Button, DataTable, EmptyState, FilterBar, Meter, Page, Section, Segmented, filterDates, filterList, type DataColumn, type FilterValues } from "@onno/ui";
import { Plus, SearchX } from "@onno/ui/icons";

type Booking = { id: string; machine: string; customer: string; from: string; day: string; units: number; ready: number; status: keyof typeof STATUS };

const STATUS = {
  confirmed: { label: "Confirmed", tone: "success" },
  waiting: { label: "Awaiting deposit", tone: "warning" },
  overdue: { label: "Overdue", tone: "danger" },
  returned: { label: "Returned", tone: "neutral" },
} as const;

const bookings: Booking[] = [
  { id: "R-1042", machine: "Excavator EX-204", customer: "Northside Build", from: "2026-05-12", day: "Monday, 12 May", units: 4, ready: 4, status: "confirmed" },
  { id: "R-1043", machine: "Boom lift BL-07", customer: "Harbour Works", from: "2026-05-12", day: "Monday, 12 May", units: 6, ready: 2, status: "waiting" },
  { id: "R-1039", machine: "Generator GN-31", customer: "Lakeview Events", from: "2026-05-12", day: "Monday, 12 May", units: 2, ready: 1, status: "overdue" },
  { id: "R-1047", machine: "Scissor lift SL-15", customer: "Ridge & Sons", from: "2026-05-13", day: "Tuesday, 13 May", units: 3, ready: 3, status: "confirmed" },
  { id: "R-1048", machine: "Excavator EX-198", customer: "Northside Build", from: "2026-05-13", day: "Tuesday, 13 May", units: 1, ready: 0, status: "waiting" },
];

const columns: DataColumn<Booking>[] = [
  { key: "machine", header: "Machine", cell: (b) => <><span className="block text-base font-medium text-foreground">{b.machine}</span><span className="block text-xs text-muted-foreground">{b.id}</span></> },
  { key: "customer", header: "Customer", cell: (b) => b.customer },
  { key: "ready", header: "Ready", width: 180, cell: (b) => (
    <span className="flex items-center gap-3"><Meter label={`${b.ready} of ${b.units} ready`} total={b.units} segments={[{ label: "Ready", value: b.ready, tone: "success" }]} /><span className="shrink-0 tabular-nums text-muted-foreground">{b.ready}/{b.units}</span></span>
  ) },
  { key: "status", header: "Status", phone: "status", width: 160, cell: (b) => <Badge tone={STATUS[b.status].tone}>{STATUS[b.status].label}</Badge> },
];

export function WorklistPage() {
  const [filters, setFilters] = useState<FilterValues<"status" | "customer" | "dates">>({});
  const [scope, setScope] = useState<"active" | "archive">("active");
  const rows = useMemo(() => {
    const statuses = filterList(filters.status);
    const { from, to } = filterDates(filters.dates);
    const text = (filters.search ?? "").toLowerCase();
    return bookings.filter((b) => (scope === "archive") === (b.status === "returned")
      && (!statuses.length || statuses.includes(b.status))
      && (!filters.customer || b.customer === filters.customer)
      && (!from || b.from >= from) && (!to || b.from <= to)
      && `${b.id} ${b.machine} ${b.customer}`.toLowerCase().includes(text));
  }, [filters, scope]);

  return (
    <Page title="Bookings" subtitle="Every machine going out, by day" actions={<Button size="sm" tooltip="Reserve a machine for a customer"><Plus />New booking</Button>}>
      <FilterBar search="Machine, customer or number" value={filters} onChange={setFilters}
        filters={[
          { key: "dates", label: "Pickup", type: "dates" },
          { key: "status", label: "Status", multi: true, options: Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label })) },
          { key: "customer", label: "Customer", options: [...new Set(bookings.map((b) => b.customer))].map((c) => ({ value: c, label: c })) },
        ]}
        actions={<Segmented value={scope} onChange={setScope} options={[{ value: "active", label: "Active" }, { value: "archive", label: "Archive" }]} />} />
      <Section flush>
        <DataTable columns={columns} rows={rows} rowKey={(b) => b.id} groupBy={(b) => b.day} rowTo={(b) => `/bookings/${b.id}`}
          empty={<EmptyState icon={SearchX} title="No bookings match" description="Change or clear the filters." action={<Button size="sm" variant="outline" tooltip={false} onClick={() => setFilters({})}>Clear filters</Button>} />} />
      </Section>
    </Page>
  );
}
