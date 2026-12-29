import type { Meta, StoryObj } from "@storybook/react-vite";
import { api, Button, redo, toast, toastUndoable, undo, UndoEntry } from "@onno/ui";
import { Truck } from "@onno/ui/icons";

/**
 * Transient notifications, rendered by the shell's Toaster. Use `toast.success/info/warning/error`
 * for command results; errors from the API layer are toasted for you (don't double-report them).
 */
const meta = {
  title: "Controls/Toast",
  parameters: { onno: { model: false } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Kinds: Story = {
  render: () => (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => toast("Order saved")}>Default</Button>
      <Button variant="outline" onClick={() => toast.success("Posted", { description: "3 stock movements written." })}>Success</Button>
      <Button variant="outline" onClick={() => toast.info("Nothing to post")}>Info</Button>
      <Button variant="outline" onClick={() => toast.warning("Low stock", { description: "Dune is below its reorder point." })}>Warning</Button>
      <Button variant="outline" onClick={() => toast.error("Posting failed", { description: "Book Stock would go negative." })}>Error</Button>
      <Button variant="outline" onClick={() => {
        const id = toast.loading("Importing 42 rows…");
        setTimeout(() => toast.success("Imported 42 rows", { id }), 1500);
      }}>Loading → success</Button>
      <Button variant="ghost" onClick={() => toast.dismiss()}>Dismiss all</Button>
    </div>
  ),
};

/**
 * `defineApp({ toasts })` places and sizes every toast of the app. A phone already gets the compact
 * size across its width; `mobile` changes only what should differ there.
 */
export const AtTheTopCompact: Story = {
  parameters: { onno: { model: false, app: { toasts: { position: "top-center", density: "compact", duration: 4000 } } } },
  render: () => (
    <Button onClick={() => {
      toast.success("Posted", { description: "3 stock movements written." });
      toast("Order deleted", { action: { label: "Undo", onClick: () => toast.success("Restored") } });
    }}>Show two</Button>
  ),
};

export const OwnIcon: Story = {
  render: () => (
    <div className="flex gap-2">
      <Button variant="outline" onClick={() => toast("Delivery on its way", { icon: <Truck /> })}>Own icon</Button>
      <Button variant="outline" onClick={() => toast("Copied", { icon: false })}>No icon</Button>
    </div>
  ),
};

export const WithActions: Story = {
  render: () => (
    <Button
      onClick={() =>
        toast("Order deleted", {
          duration: Number.POSITIVE_INFINITY,
          action: { label: "Undo", onClick: () => toast.success("Restored") },
          cancel: { label: "Dismiss" },
        })
      }
    >
      Delete with undo
    </Button>
  ),
};

/**
 * A record change that can be taken back. Pass one `UndoEntry` to every write of the action, then
 * `toastUndoable`. The button does the same as ⌘Z (`undo`) and ⇧⌘Z (`redo`).
 */
export const Undoable: Story = {
  render: () => (
    <div className="flex gap-2">
      <Button
        onClick={async () => {
          const entry = new UndoEntry();
          await api.deleteCatalogItem("Books", "1", { undo: entry });
          toastUndoable("Book deleted", entry);
        }}
      >
        Delete book
      </Button>
      <Button variant="outline" onClick={() => void undo()}>Undo</Button>
      <Button variant="outline" onClick={() => void redo()}>Redo</Button>
    </div>
  ),
};

export const LongText: Story = {
  render: () => (
    <Button
      onClick={() =>
        toast.error("Could not post SR-00000000012", {
          description:
            "Book Stock would go negative for 4 books at the Main warehouse: Dune (−2), Neuromancer (−1), Hyperion (−5), " +
            "The Left Hand of Darkness (−1). Post the pending supplier receipts first or reduce the quantities.",
        })
      }
    >
      Long error
    </Button>
  ),
};
