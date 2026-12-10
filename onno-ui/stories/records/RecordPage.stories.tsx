import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { DefaultView, RecordFields, RecordLines, RecordPage, Row, Card, CardContent, CardHeader, CardTitle } from "@onno/ui";
import { mockApi } from "../../.storybook/msw";
import { RecordFormHost, WithFirstRecord } from "./record-host";

/**
 * `RecordPage` is the record screen an app's `{ record: "Orders", component }` page renders: the
 * header (title, status, actions), validation feedback, the Save/Post footer and the dirty guard.
 * Its children replace the default body; pass none to keep the default layout. Compose the body
 * from `RecordFields`, `RecordLines` and ordinary React.
 */
const meta = {
  title: "Records/RecordPage",
  component: RecordPage,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof RecordPage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A document with lines, in its default layout (no children). */
export const DocumentDefault: Story = {
  args: { form: undefined as never },
  render: () => <RecordFormHost entity="Orders">{(form) => <RecordPage form={form} />}</RecordFormHost>,
};

/** Use the history button beside the record actions to review changes to this order. */
export const HistoryDrawer: Story = {
  ...DocumentDefault,
  beforeEach: mockApi(http.get("/api/history/documents/orders/:id", () => HttpResponse.json({
    rows: [{
      id: "order-status-change",
      event: "UPDATED",
      at: "2026-12-08T11:25:00Z",
      actor: "manager@onnobooks.local",
      changes: [{ field: "status", label: "Status", oldDisplay: "New", newDisplay: "Confirmed" }],
    }],
    nextCursor: null,
    hasMore: false,
  }))),
};

/** A catalog record in its default layout. */
export const CatalogDefault: Story = {
  args: { form: undefined as never },
  render: () => <RecordFormHost entity="Books">{(form) => <RecordPage form={form} />}</RecordFormHost>,
};

/** A New form: the same page with no id, seeded from the server's defaults. */
export const NewRecord: Story = {
  args: { form: undefined as never },
  render: () => <RecordFormHost entity="Orders" isNew>{(form) => <RecordPage form={form} />}</RecordFormHost>,
};

/**
 * A custom layout (the example app's stock receipt page): header fields and lines in a wide
 * column, an app-drawn panel beside them. Validation, saving and posting stay the framework's.
 */
export const CustomLayout: Story = {
  args: { form: undefined as never },
  render: () => (
    <RecordFormHost entity="Stock Receipts">
      {(form) => (
        <RecordPage form={form}>
          <Row widths={[2, 1]}>
            <div className="space-y-4">
              <RecordFields form={form} fields={["supplier"]} />
              <RecordLines form={form} section="lines" />
            </div>
            <Card>
              <CardHeader><CardTitle>Receiving notes</CardTitle></CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                Any React renders here — this panel reads <code>form.values</code>: {form.isNew ? "new receipt" : `receipt ${String(form.values.number ?? "")}`}.
              </CardContent>
            </Card>
          </Row>
        </RecordPage>
      )}
    </RecordFormHost>
  ),
};

/** Without history and comments, whatever the entity declares. */
export const WithoutHistory: Story = {
  args: { form: undefined as never },
  render: () => <RecordFormHost entity="Orders">{(form) => <RecordPage form={form} history={false} comments={false} />}</RecordFormHost>,
};

/** `DefaultView` renders any route exactly as the shell would — here a record, with the app's customizations. */
export const DefaultViewOfRecord: Story = {
  args: { form: undefined as never },
  render: () => <WithFirstRecord entity="Customers">{({ route, id }) => <DefaultView path={`${route}/${id}`} />}</WithFirstRecord>,
};
