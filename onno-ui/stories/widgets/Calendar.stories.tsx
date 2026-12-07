import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { Calendar } from "@onno/ui";
import { mockApi } from "../../.storybook/msw";

/**
 * A month/week/day calendar of an entity's date-ranged records. Clicking an item opens its record;
 * with write access, dragging saves an ordinary record update (rules and access apply). For a
 * calendar view of a whole list, prefer the entity's `list.calendar` customization.
 */
const meta = {
  title: "Widgets/Calendar",
  component: Calendar,
  args: {
    title: "Team events",
    entity: "Schedule Events",
    start: "startsAt",
    end: "endsAt",
    allDay: false,
    itemTitle: (e) => e.subject as string,
    subtitle: (e) => e.number as string,
  },
} satisfies Meta<typeof Calendar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ScheduleEvents: Story = {};

export const ReadOnly: Story = { args: { readOnly: true, hint: "Drag is disabled." } };

/** Documents by their date, with an amount and a colour per record. */
export const OrdersByDate: Story = {
  args: {
    title: "Orders",
    entity: "Orders",
    start: "date",
    end: undefined,
    allDay: true,
    itemTitle: (o) => `${o.number} · ${o.customerDisplay ?? ""}`,
    subtitle: undefined,
    amount: (o) => Number(o.total),
    currency: "USD",
    color: (o) => (o.statusColor as string | undefined) ?? null,
  },
};

export const Empty: Story = {
  beforeEach: mockApi(http.get("/api/list/documents/schedule_events", () => HttpResponse.json({ rows: [], nextCursor: null, hasMore: false }))),
};
