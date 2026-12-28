import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Badge, Button, EntityList, Page, type EntityListProps, type ListSelectionProps } from "@onno/ui";
import { ClipboardList, PackageCheck } from "@onno/ui/icons";

/** The bookstore's order statuses, by stored value (an enum's values are the constants' UUIDs). */
const OrderStatus = {
  NEW: "6d4529eb-8a54-349a-8306-ef0faae0c1d0",
  CONFIRMED: "1752583e-512b-31f2-8ed2-60aa6d5e0271",
  SHIPPED: "41087631-826b-3d36-8d20-9dc324379d65",
  COMPLETED: "8716f47e-afcd-3f53-959a-9cea71f9f060",
  CANCELLED: "4f1fcff6-a420-35bb-ad6d-bc6f8c9c9436",
} as const;

/**
 * `EntityList` is the full interactive list of a catalog or document — search, filters, sort,
 * group-by, selection, row actions, keyset scrolling and live refresh — defaulted from the model
 * and the app's customization of the entity. Pass props only for what differs on this page;
 * presentation shared by every list of the entity belongs in its `EntityCustomization`.
 */
// EntityList is generic over the entity; Storybook's controls want one concrete props type.
type ListProps = Omit<EntityListProps, "list" | "entity"> & { entity: string };
const List = (props: ListProps) => <EntityList {...(props as EntityListProps)} />;

const meta = {
  title: "Lists/EntityList",
  component: List,
  parameters: { layout: "fullscreen" },
  decorators: [(Story) => <div className="flex h-[680px] flex-col p-4"><Story /></div>],
} satisfies Meta<typeof List>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Only the entity: every default comes from the model. */
export const Default: Story = { args: { entity: "Books" } };

/** A document list. */
export const Documents: Story = { args: { entity: "Orders", fill: true } };

/** Chosen columns and labels, a fixed filter and a starting sort. */
export const ColumnsWhereSort: Story = {
  args: {
    entity: "Orders",
    title: "Open orders",
    columns: ["number", "date", "customer", "status", "total"],
    labels: { customer: "Buyer" },
    where: { status: { in: [OrderStatus.NEW, OrderStatus.CONFIRMED] } },
    defaultSort: "-date",
    fill: true,
  },
};

/** Grouped from the start (users can regroup from the toolbar). */
export const Grouped: Story = {
  args: { entity: "Orders", defaultGroupBy: "status", groupable: ["status", "assignedTo"], fill: true },
};

/** Grouped by a date field, with per-group subtotals and every group open. */
export const GroupedWithSubtotals: Story = {
  args: {
    entity: "Orders",
    groupable: ["status", { date: "month" }],
    defaultGroupBy: "status",
    aggregates: [{ sum: "total", label: "Total", format: { money: "USD" } }],
    groupsExpanded: true,
    fill: true,
  },
};

/** On a phone: two-line rows from the same columns, the commands under ⋯; touch and hold a row to choose several. */
export const Phone: Story = {
  args: { entity: "Orders", columns: ["number", "date", "customer", "status", "total"], groupable: ["status"], fill: true },
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

/** Toolbar filters: the control follows each field's type unless one is named. */
export const Filters: Story = {
  args: {
    entity: "Orders",
    filters: [
      { field: "status", label: "Status" },
      { field: "assignedTo", label: "Assignee", optionsFrom: "Employees" },
      { field: "date", label: "Order date" },
      { field: "total", label: "Total" },
      { field: "note", label: "Note", type: "contains" },
    ],
    fill: true,
  },
};

/** Field presentation on this list only: money and date formats, a cell the app draws. */
export const FieldOverrides: Story = {
  args: {
    entity: "Orders",
    columns: ["number", "date", "customer", "status", "total"],
    overrides: {
      date: { format: { date: "medium" } },
      total: { format: { money: "USD" } },
      number: { render: (value) => <span className="font-mono text-xs">{String(value ?? "")}</span> },
    },
    fill: true,
  },
};

/** Tinted rows from the record's values (`rowStyle`). */
export const RowStyle: Story = {
  args: {
    entity: "Orders",
    rowStyle: (row) => (row.status === OrderStatus.NEW ? "warning" : row.status === OrderStatus.CANCELLED ? "muted" : null),
    fill: true,
  },
};

function SelectionDemo() {
  const [selection, setSelection] = useState<string[]>([]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        Selected: <Badge variant="secondary">{selection.length}</Badge>{" "}
        {selection.length ? <Button size="toolbar" variant="ghost" onClick={() => setSelection([])}>Clear</Button> : null}
      </div>
      <EntityList entity="Orders" selectionCheckboxes selection={selection} onSelectionChange={setSelection} fill />
    </div>
  );
}

/** Controlled selection with visible checkboxes; the header box selects every matching record. */
export const ControlledSelection: Story = { args: { entity: "Orders" }, render: () => <SelectionDemo /> };

function ReceiveSelected({ ids, complete }: ListSelectionProps) {
  return (
    <Button size="toolbar" onClick={complete}>
      <PackageCheck /> Mark {ids.length} received
    </Button>
  );
}

/** An app component in the toolbar while rows are selected (`selectionToolbar`). */
export const SelectionToolbar: Story = {
  args: { entity: "Orders", selectionCheckboxes: true, selectionToolbar: ReceiveSelected, fill: true },
};

/** The same records as a week calendar (date-ranged entities). */
export const CalendarView: Story = {
  args: {
    entity: "Schedule Events",
    calendar: { start: "startsAt", end: "endsAt", title: "subject", mode: "week", defaultView: true },
    fill: true,
  },
};

/** One lane per organizer: a resource scheduler over the same feed. */
export const TimelineView: Story = {
  args: {
    entity: "Schedule Events",
    timeline: {
      start: "startsAt", end: "endsAt", lane: "organizer", laneEntity: "Employees",
      title: "subject", slotMinutes: 30, startHour: 7, endHour: 22, defaultView: true,
    },
    fill: true,
  },
};

/** A Table ⇄ Map toggle for records with coordinates. */
export const MapView: Story = {
  args: { entity: "Customers", map: { lat: "latitude", lng: "longitude", defaultView: true }, fill: true },
};

/** Inside a page, beside its header. */
export const InAPage: Story = {
  args: { entity: "Customers" },
  render: () => (
    <Page title="Customers" subtitle="Everyone who has ordered from the store" actions={<Button size="toolbar"><ClipboardList /> Export</Button>}>
      <EntityList entity="Customers" columns={["code", "description", "email", "city"]} />
    </Page>
  ),
};

/**
 * The app's customization of the entity (`defineApp({ entities })`) applies to every list of it;
 * this story declares one through `parameters.onno.app`, and the list takes no props but the entity.
 */
export const FromEntityCustomization: Story = {
  args: { entity: "Orders", fill: true },
  parameters: {
    onno: {
      app: {
        entities: {
          Orders: {
            list: {
              columns: ["number", "date", "customer", "status", "total", "assignedTo"],
              sort: "-date",
              selectionCheckboxes: true,
              groupable: ["status", "assignedTo", { date: "month" }],
              aggregates: [{ sum: "total", label: "Total", format: { money: "USD" } }],
              filters: [{ field: "status", label: "Status" }, { field: "assignedTo", label: "Assignee", optionsFrom: "Employees" }],
            },
            fields: { total: { format: { money: "USD" } }, date: { format: { date: "medium" } } },
          },
        },
      },
    },
  },
};
