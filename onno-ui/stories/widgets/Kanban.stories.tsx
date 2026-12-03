import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { Kanban } from "@onno/ui";
import { mockApi } from "../../.storybook/msw";

/**
 * A board of an entity's records in columns by an enumeration, a reference or a document's
 * `posted`. Dragging a card between columns saves the new value as an ordinary record update. Use
 * it for work that moves through stages.
 */
const meta = {
  title: "Widgets/Kanban",
  component: Kanban,
  parameters: { layout: "fullscreen" },
  decorators: [(Story) => <div className="p-4"><Story /></div>],
  args: {
    title: "Orders by status",
    entity: "Orders",
    by: "status",
    primary: (o) => `${o.number}`,
    secondary: (o) => o.customerDisplay as string,
    amount: (o) => Number(o.total),
    currency: "USD",
  },
} satisfies Meta<typeof Kanban>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ByStatus: Story = {};

/** Columns per reference value: who each order is assigned to. */
export const ByAssignee: Story = {
  args: { title: "Orders by assignee", by: "assignedTo", caption: (o) => o.statusDisplay as string },
};

/** Draft vs posted. */
export const ByPosted: Story = { args: { title: "Draft and posted", by: "posted", where: { open: true } } };

export const Empty: Story = {
  beforeEach: mockApi(http.get("/api/list/documents/orders", () => HttpResponse.json({ rows: [], nextCursor: null, hasMore: false }))),
};
