import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { TaskInbox } from "@onno/ui";
import { mockApi } from "../../.storybook/msw";

/**
 * The signed-in user's business-process tasks: claim, delegate, see history and complete with an
 * outcome. Tasks are durable (they survive restarts) and the inbox refreshes live.
 */
const meta = {
  title: "Widgets/TaskInbox",
  tags: ["!dev"],
  component: TaskInbox,
  args: { title: "My tasks", hint: "Tasks remain here across restarts until they are completed." },
} satisfies Meta<typeof TaskInbox>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Empty: Story = {
  beforeEach: mockApi(http.get("/api/tasks", () => HttpResponse.json({ rows: [], nextCursor: null, hasMore: false }))),
};
