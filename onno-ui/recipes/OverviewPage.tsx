/**
 * Overview: what needs a decision first, then the figures, then what is coming up.
 * Replace the constants with `useRecords`, `useAggregate` or your own `useQuery`; figures over an
 * entity are `<Stat measure={count("Orders", { open: true })} />` and need no query at all.
 */
import { Badge, Button, EmptyState, Item, ItemList, Meter, Page, Row, Section, Stat, StatRow } from "@onno/ui";
import { CalendarClock, CircleCheck, Plus, TriangleAlert, Wrench } from "@onno/ui/icons";

const attention = [
  { id: "overdue", title: "4 rentals are overdue", detail: "Oldest is 3 days late: Boom lift BL-12", icon: TriangleAlert, tone: "danger", to: "/rentals?status=overdue" },
  { id: "service", title: "2 machines need service before Friday", detail: "Both are booked from Monday", icon: Wrench, tone: "warning", to: "/fleet?service=due" },
] as const;

const pickups = [
  { id: "1", title: "Excavator EX-204", detail: "Northside Build, 09:30", state: "Ready", tone: "success" },
  { id: "2", title: "Boom lift BL-07", detail: "Harbour Works, 11:00", state: "In service", tone: "warning" },
  { id: "3", title: "Generator GN-31", detail: "Lakeview Events, 14:15", state: "Ready", tone: "success" },
] as const;

const fleet = [
  { name: "Excavators", out: 14, reserved: 3, total: 20 },
  { name: "Boom lifts", out: 9, reserved: 2, total: 12 },
  { name: "Generators", out: 11, reserved: 6, total: 30 },
];

export function OverviewPage() {
  return (
    <Page title="Today" subtitle="Monday, 12 May" actions={<Button size="sm" tooltip="Start a rental for a customer"><Plus />New rental</Button>}>
      <StatRow>
        <Stat title="Out now" value={34} previous={31} points={[27, 29, 28, 31, 30, 33, 34]} />
        <Stat title="Due back" value={7} previous={8} points={[6, 9, 5, 8, 7, 8, 7]} />
        <Stat title="Revenue this week" value={18420} previous={16900} currency="USD" points={[2100, 2400, 1900, 3100, 2800, 3000, 3120]} />
        <Stat title="Idle machines" value={12} previous={15} points={[16, 15, 17, 15, 14, 13, 12]} />
      </StatRow>
      <Row widths={[3, 2]}>
        <>
          <Section title="Needs attention" flush>
            {attention.length ? (
              <ItemList>
                {attention.map((a) => <Item key={a.id} icon={a.icon} tone={a.tone} title={a.title} description={a.detail} to={a.to} />)}
              </ItemList>
            ) : <EmptyState icon={CircleCheck} title="All clear" description="Nothing is late or blocked." />}
          </Section>
          <Section title="Pickups today" flush>
            <ItemList>
              {pickups.map((p) => <Item key={p.id} icon={CalendarClock} title={p.title} description={p.detail} trailing={<Badge tone={p.tone}>{p.state}</Badge>} />)}
            </ItemList>
          </Section>
        </>
        <Section title="Fleet in use" description="Out and reserved, of all machines">
          <div className="flex flex-col gap-5">
            {fleet.map((f) => (
              <div key={f.name} className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-base text-foreground">{f.name}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{f.total - f.out - f.reserved} free of {f.total}</span>
                </div>
                <Meter total={f.total} segments={[{ label: "Out", value: f.out, tone: "info" }, { label: "Reserved", value: f.reserved, tone: "warning" }]} />
              </div>
            ))}
          </div>
        </Section>
      </Row>
    </Page>
  );
}
