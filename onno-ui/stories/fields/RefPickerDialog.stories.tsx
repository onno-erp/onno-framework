import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button, RefPickerDialog } from "@onno/ui";

/**
 * The "Show all…" picker a reference field opens: the target's full list in select mode, with the
 * field's `where` as a fixed constraint, a folder tree for hierarchical catalogs, and search across
 * every folder.
 */
const meta = {
  title: "Fields/RefPickerDialog",
  component: RefPickerDialog,
  parameters: { layout: "fullscreen" },
  args: {
    open: true,
    onClose: () => {},
    onPick: () => {},
    fieldLabel: "Customer",
    targetKind: "catalog",
    targetName: "Customers",
  },
} satisfies Meta<typeof RefPickerDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Customers: Story = {
  render: function PickerStory(args) {
    const [open, setOpen] = useState(true);
    const [picked, setPicked] = useState<string>("—");
    return (
      <div className="grid gap-2 p-6">
        <Button className="w-fit" onClick={() => setOpen(true)}>Show all: {args.fieldLabel}…</Button>
        <p className="text-sm text-muted-foreground">Picked: {picked}</p>
        <RefPickerDialog
          {...args}
          open={open}
          onClose={() => setOpen(false)}
          onPick={(id, row) => {
            setPicked(String(row.description ?? row.name ?? id));
            setOpen(false);
          }}
        />
      </div>
    );
  },
};

/** A hierarchical catalog shows its folder tree. */
export const Categories: Story = {
  ...Customers,
  args: { fieldLabel: "Category", targetName: "Categories" },
};

export const WithInitialQuery: Story = {
  ...Customers,
  args: { fieldLabel: "Book", targetName: "Books", initialQuery: "the" },
};
