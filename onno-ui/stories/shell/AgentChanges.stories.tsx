import type { Meta, StoryObj } from "@storybook/react-vite";
import { AgentChanges } from "../../src/components/shell/agent-changes";
import type { AgentChange } from "../../src/lib/api";

const saves: AgentChange[] = [
  { action: "SAVE", state: "PROPOSED", entity: "catalogs/books", title: "Emma", link: null, fields: [{ label: "Name", value: "Emma" }, { label: "Author", value: "Jane Austen" }, { label: "Price", value: "12.50" }] },
  { action: "SAVE", state: "PROPOSED", entity: "catalogs/books", title: "Persuasion", link: "onno://catalogs/books/1", fields: [{ label: "Price", value: "14", before: "11.90" }, { label: "Note", value: "", before: "Out of print" }] },
  { action: "SAVE", state: "PROPOSED", entity: "documents/orders", title: "", link: null, fields: [{ label: "Customer", value: "North Library" }, { label: "items", value: "Book: Emma, Quantity: 2\nBook: Persuasion, Quantity: 10" }] },
];
const order = (number: number, change: Partial<AgentChange>): AgentChange =>
  ({ action: "POST", state: "PROPOSED", entity: "documents/orders", title: `SO-${number}`, link: `onno://documents/orders/${number}`, fields: [], ...change });
const inState = (records: AgentChange[], state: AgentChange["state"]) => records.map(record => ({ ...record, state }));

/** What the assistant prepared or did, under its reply. The chat is about this wide. */
const meta = {
  title: "Shell/Agent changes",
  component: AgentChanges,
  args: {
    changes: { id: "1", applied: false, undoable: 0, records: saves }, replaced: false, disabled: false,
    view: { titleOf: entity => entity.endsWith("books") ? "Books" : "Orders", destination: link => ({ link }) },
    onApply: async () => "Emma: Price must be positive", onUndo: async () => undefined, onFollow: () => {},
  },
  decorators: [Story => <div style={{ width: 380 }}><Story /></div>],
} satisfies Meta<typeof AgentChanges>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Prepared: Story = {};
export const Saved: Story = { args: { changes: { id: "1", applied: true, undoable: 3, records: inState(saves, "DONE") } } };
export const Undone: Story = { args: { changes: { id: "1", applied: true, undoable: 0, records: inState(saves, "UNDONE") } } };
export const Replaced: Story = { args: { replaced: true } };
export const Actions: Story = {
  args: {
    changes: {
      id: "1", applied: false, undoable: 0, records: [
        order(1041, {}), order(1042, {}), order(1038, { action: "DELETE" }),
        order(1040, { action: "COMMAND", label: "Cancel order", fields: [{ label: "Reason", value: "Customer changed their mind" }] }),
      ],
    },
  },
};
export const PartlyDone: Story = {
  args: {
    changes: {
      id: "1", applied: false, undoable: 1, records: [
        order(1041, { state: "DONE" }), order(1042, { message: "Not enough stock: Emma, 2 available, 10 needed" }),
      ],
    },
  },
};
