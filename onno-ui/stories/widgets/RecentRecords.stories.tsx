import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { RecentRecords } from "@onno/ui";
import { mockApi } from "../../.storybook/msw";

/**
 * The latest records of an entity as a compact feed — newest first by its date field, each row
 * opening the record. Use it on dashboards for "what just happened".
 */
const meta = {
  title: "Widgets/RecentRecords",
  component: RecentRecords,
  decorators: [(Story) => <div style={{ maxWidth: 520 }}><Story /></div>],
  args: {
    title: "Recent orders",
    entity: "Orders",
    limit: 8,
    primary: (o) => `${o.number} · ${o.customerDisplay ?? ""}`,
    secondary: (o) => o.statusDisplay as string,
    amount: (o) => Number(o.total),
    currency: "USD",
  },
} satisfies Meta<typeof RecentRecords>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Orders: Story = {};

export const OpenOnly: Story = { args: { title: "Open orders", where: { open: true } } };

/** Catalog records have no date: the feed falls back to the list order. */
export const Customers: Story = {
  args: {
    title: "Customers",
    entity: "Customers",
    primary: (c) => c.description as string,
    secondary: (c) => c.city as string,
    amount: undefined,
    currency: undefined,
  },
};

export const Empty: Story = {
  beforeEach: mockApi(http.get("/api/list/documents/orders", () => HttpResponse.json({ rows: [], nextCursor: null, hasMore: false }))),
};
