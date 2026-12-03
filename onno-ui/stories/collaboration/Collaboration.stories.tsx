import type { Meta, StoryObj } from "@storybook/react-vite";
import { Card, CardContent, CardHeader, CardTitle, CommentBody, CommentComposer, EntityTagMenu, EntityTags, RecordHistory } from "@onno/ui";
import { WithFirstRecord } from "../records/record-host";

/**
 * Collaboration around a record. `RecordHistory` lists a `history = true` entity's change log;
 * `CommentComposer` posts to a record's thread (with `@` mentions and `#` record links);
 * `CommentBody` renders a stored comment's text with its links resolved; `EntityTags` and
 * `EntityTagMenu` show and edit the record's tags. Each is usually placed in an entity's
 * `recordPanels` or on a custom record page.
 */
const meta = {
  title: "Collaboration/Record collaboration",
  parameters: { layout: "padded" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const Panel = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Card className="max-w-2xl">
    <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
    <CardContent>{children}</CardContent>
  </Card>
);

/** A record's change history, newest first (entities with `history = true`) — a collapsed panel; click to expand. */
export const History: Story = {
  render: () => (
    <WithFirstRecord entity="Orders">
      {({ kind, name, id }) => <div className="max-w-2xl"><RecordHistory target={{ kind, name, id }} /></div>}
    </WithFirstRecord>
  ),
};

/** The comment composer on its own (the thread renders under a record with `comments: true`). */
export const Composer: Story = {
  render: () => (
    <WithFirstRecord entity="Orders">
      {({ kind, name, id }) => <Panel title="Comment"><CommentComposer target={{ kind, name, id }} /></Panel>}
    </WithFirstRecord>
  ),
};

/** The composer read-only (a viewer who may not comment). */
export const ComposerDisabled: Story = {
  render: () => (
    <WithFirstRecord entity="Orders">
      {({ kind, name, id }) => <Panel title="Comment"><CommentComposer target={{ kind, name, id }} disabled /></Panel>}
    </WithFirstRecord>
  ),
};

/** Stored comment text: plain text, links, and `@`/`#` tokens resolved to live record chips. */
export const Body: Story = {
  render: () => (
    <WithFirstRecord entity="Customers">
      {({ name, id }) => (
        <Panel title="Comment body">
          <CommentBody
            body={`Called #[the customer](catalogs/${name}/${id}) about the late delivery — they're fine with Friday.\nTracking: https://example.com/track/123`}
          />
        </Panel>
      )}
    </WithFirstRecord>
  ),
};

/** The record's tags as chips, editable in place. */
export const Tags: Story = {
  render: () => (
    <WithFirstRecord entity="Books">
      {({ kind, name, id }) => <Panel title="Tags"><EntityTags kind={kind} name={name} id={id} /></Panel>}
    </WithFirstRecord>
  ),
};

/** Tags read-only. */
export const TagsReadOnly: Story = {
  render: () => (
    <WithFirstRecord entity="Books">
      {({ kind, name, id }) => <Panel title="Tags"><EntityTags kind={kind} name={name} id={id} readOnly /></Panel>}
    </WithFirstRecord>
  ),
};

/** The compact tag menu for a header or toolbar. */
export const TagMenu: Story = {
  render: () => (
    <WithFirstRecord entity="Books">
      {({ kind, name, id }) => <div className="flex items-center gap-2"><span className="text-sm">Tag this book:</span><EntityTagMenu kind={kind} name={name} id={id} /></div>}
    </WithFirstRecord>
  ),
};
