import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import {
  Button, ContextMenu, ContextMenuButton, ContextMenuCheckboxItem, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuShortcut,
  ContextMenuSub, ContextMenuTrigger, DropdownMenu,
} from "@onno/ui";
import { Copy, ExternalLink, MoreHorizontal, Pencil, Tag, Trash2 } from "@onno/ui/icons";

/**
 * onno's menus. `ContextMenu` opens on right-click, from the keyboard (Shift+F10) and from its own `ContextMenuButton`;
 * `DropdownMenu` hangs the same rows from any button. Arrow keys, Home, End and a first letter move; a choice closes the
 * menu, a checkbox row keeps it open.
 */
const meta = {
  title: "Controls/ContextMenu",
  component: ContextMenuContent,
  parameters: { onno: { model: false } },
} satisfies Meta<typeof ContextMenuContent>;

export default meta;
type Story = StoryObj<typeof meta>;

const TAGS = ["VIP", "Export", "Fragile"];

function Rows({ pick }: { pick: (label: string) => void }) {
  const [tags, setTags] = useState(["VIP"]);
  return <>
    <ContextMenuItem onSelect={() => pick("Open")}><ExternalLink /> Open <ContextMenuShortcut>⌘↵</ContextMenuShortcut></ContextMenuItem>
    <ContextMenuItem onSelect={() => pick("Duplicate")}><Copy /> Duplicate</ContextMenuItem>
    <ContextMenuItem disabled><Pencil /> Edit (already posted)</ContextMenuItem>
    <ContextMenuSub label="Tags" icon={<Tag />}>
      {TAGS.map(tag => <ContextMenuCheckboxItem key={tag} checked={tags.includes(tag)}
        onSelect={() => setTags(set => set.includes(tag) ? set.filter(other => other !== tag) : [...set, tag])}>{tag}</ContextMenuCheckboxItem>)}
    </ContextMenuSub>
    <ContextMenuSeparator />
    <ContextMenuItem variant="destructive" onSelect={() => pick("Delete")}><Trash2 /> Delete</ContextMenuItem>
  </>;
}

function RowMenu() {
  const [last, setLast] = useState("—");
  return (
    <div className="grid gap-3">
      <ContextMenu>
        <ContextMenuTrigger tabIndex={0} className="flex h-40 items-center justify-between rounded-panel border border-dashed px-4 text-sm text-muted-foreground">
          Right-click here (order O-00000000071)
          <ContextMenuButton><Button variant="ghost" size="toolbar" aria-label="Order options"><MoreHorizontal className="size-4" /></Button></ContextMenuButton>
        </ContextMenuTrigger>
        <ContextMenuContent><Rows pick={setLast} /></ContextMenuContent>
      </ContextMenu>
      <p className="text-xs text-muted-foreground">Last action: {last}</p>
    </div>
  );
}

export const RightClick: Story = { render: () => <RowMenu /> };

/** The same rows from a toolbar button. */
export const Dropdown: Story = {
  render: () => <DropdownMenu label="Order options" align="start" trigger={<Button variant="outline">Order options</Button>}><Rows pick={() => {}} /></DropdownMenu>,
};

/** Driven by `open` and `position`, for a surface that keeps its own state; opened at a fixed point for visual review. */
export const Open: Story = {
  render: () => <div className="h-80"><ContextMenuContent open position={{ x: 40, y: 40 }}><Rows pick={() => {}} /></ContextMenuContent></div>,
};
