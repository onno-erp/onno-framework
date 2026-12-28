/**
 * Workspace: one record someone works on. Its state and the next action are in the header, the work
 * itself is the wide column, reference facts are the narrow one. An entity form with a different
 * layout is `RecordPage` + `RecordFields`; this shape is for a record people act on more than edit.
 */
import { useState } from "react";
import { ActionDialog, Badge, Button, DataTable, DatePicker, Facts, Field, Figures, Item, ItemList, Meter, Notice, Page, Row, Section, SelectField, Steps, Textarea, formatMoney } from "@onno/ui";
import { CircleCheck, Clock, Truck } from "@onno/ui/icons";

const lines = [
  { id: "1", unit: "EX-204", site: "North yard", hours: 412, state: "Ready", tone: "success" },
  { id: "2", unit: "EX-198", site: "North yard", hours: 388, state: "Ready", tone: "success" },
  { id: "3", unit: "EX-211", site: "Workshop", hours: 1204, state: "In service", tone: "warning" },
] as const;

const REASONS = [{ value: "weather", label: "Weather" }, { value: "customer", label: "Customer asked" }, { value: "machine", label: "Machine not ready" }];

export function WorkspacePage() {
  const [moving, setMoving] = useState(false);
  const [date, setDate] = useState("2026-05-14");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  return (
    <Page title="Booking R-1042" subtitle="Northside Build, pickup Monday, 12 May at 09:30"
      status={<Badge tone="success">Confirmed</Badge>}
      actions={<>
        <Button size="sm" variant="outline" tooltip="Pick another pickup date; the customer is told" onClick={() => setMoving(true)}>Move date</Button>
        <Button size="sm" tooltip="Hand the machines over and start the rental"><Truck />Hand over</Button>
      </>}>
      <Notice tone="warning" title="One machine is still in service">EX-211 is due back from the workshop on Monday at 08:00.</Notice>
      <Section>
        <div className="flex flex-col gap-6">
          <Figures items={[
            { label: "Pickup", value: "09:30", note: "Monday, 12 May" },
            { label: "Machines ready", value: "2 of 3", note: "one in service", tone: "warning" },
            { label: "Rental", value: "14 days", note: "until 26 May" },
            { label: "To pay", value: formatMoney(3600, "USD"), note: "of $4,800" },
          ]} />
          <Steps label="Booking" current="confirmed" steps={[{ value: "requested", label: "Requested" }, { value: "confirmed", label: "Confirmed" }, { value: "out", label: "With the customer" }, { value: "returned", label: "Returned" }]} />
        </div>
      </Section>
      <Row widths={[2, 1]}>
        <>
          <Section title="Machines" description="2 of 3 ready" flush>
            <DataTable rows={lines} rowKey={(l) => l.id} columns={[
              { key: "unit", header: "Unit", cell: (l) => <span className="font-medium text-foreground">{l.unit}</span> },
              { key: "site", header: "Where", cell: (l) => l.site },
              { key: "hours", header: "Engine hours", align: "end", cell: (l) => l.hours.toLocaleString("en-US") },
              { key: "state", header: "State", phone: "status", cell: (l) => <Badge tone={l.tone}>{l.state}</Badge> },
            ]} />
          </Section>
          <Section title="History" flush>
            <ItemList>
              <Item icon={CircleCheck} tone="success" title="Deposit received" description="Ana Ortiz, today at 08:12" trailing="$1,200" />
              <Item icon={Clock} title="Booking created" description="Ben Clarke, 6 May at 16:40" />
            </ItemList>
          </Section>
        </>
        <>
          <Section title="Payment">
            <Meter legend format={(n) => formatMoney(n, "USD")} total={4800} segments={[{ label: "Paid", value: 1200, tone: "success" }, { label: "Invoiced", value: 1600, tone: "warning" }]} />
          </Section>
          <Section title="Details">
            <Facts columns={1} items={[
              { label: "Contact", value: "Marta Nilsen" }, { label: "Phone", value: "+1 555 0142" },
              { label: "Delivery", value: "Customer collects" }, { label: "Purchase order", value: null },
            ]} />
          </Section>
        </>
      </Row>
      <ActionDialog open={moving} onOpenChange={setMoving} title="Move the pickup" description="All three machines move together. Northside Build gets an email."
        confirmLabel="Move pickup" size="md" disabled={!date || !reason} onConfirm={() => "Pickup moved"}>
        <Field label="New date" required><DatePicker value={date} onChange={setDate} /></Field>
        <Field label="Reason" required><SelectField value={reason} onChange={setReason} options={REASONS} placeholder="Choose a reason" /></Field>
        <Field label="Note to the customer" hint="Included in the email."><Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} /></Field>
      </ActionDialog>
    </Page>
  );
}
