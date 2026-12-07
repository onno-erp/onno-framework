import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type MouseEvent } from "react";
import { ContextMenuContent, ContextMenuItem, ContextMenuSub } from "@onno/ui";
import { Copy, ExternalLink, Pencil, Tag, Trash2 } from "@onno/ui/icons";

/**
 * The right-click menu entity lists use for row actions. `ContextMenuContent` is controlled by
 * `open` + `position` (the pointer), so an app's own surface can raise it; `ContextMenuSub` is a
 * hover flyout; destructive items use `variant="destructive"`.
 */
const meta = {
  title: "Controls/ContextMenu",
  component: ContextMenuContent,
  parameters: { onno: { model: false } },
} satisfies Meta<typeof ContextMenuContent>;

export default meta;
type Story = StoryObj<typeof meta>;

function Menu({ initial }: { initial?: { x: number; y: number } }) {
  const [position, setPosition] = useState<{ x: number; y: number } | null>(initial ?? null);
  const [last, setLast] = useState<string>("—");
  const open = (e: MouseEvent) => {
    e.preventDefault();
    setPosition({ x: e.clientX, y: e.clientY });
  };
  const pick = (label: string) => () => {
    setLast(label);
    setPosition(null);
  };
  return (
    <div className="grid gap-3">
      <div
        onContextMenu={open}
        className="grid h-40 place-items-center rounded-panel border border-dashed text-sm text-muted-foreground"
      >
        Right-click here (order O-00000000071)
      </div>
      <p className="text-xs text-muted-foreground">Last action: {last}</p>
      <ContextMenuContent open={position != null} position={position} onOpenChange={(o) => !o && setPosition(null)}>
        <ContextMenuItem onSelect={pick("Open")}><ExternalLink /> Open</ContextMenuItem>
        <ContextMenuItem onSelect={pick("Edit")}><Pencil /> Edit</ContextMenuItem>
        <ContextMenuItem onSelect={pick("Duplicate")}><Copy /> Duplicate</ContextMenuItem>
        <ContextMenuSub label="Change status" icon={<Tag className="size-4" />}>
          <ContextMenuItem onSelect={pick("Status: Confirmed")}>Confirmed</ContextMenuItem>
          <ContextMenuItem onSelect={pick("Status: Shipped")}>Shipped</ContextMenuItem>
          <ContextMenuItem onSelect={pick("Status: Completed")}>Completed</ContextMenuItem>
        </ContextMenuSub>
        <ContextMenuItem disabled>Post (already posted)</ContextMenuItem>
        <ContextMenuItem variant="destructive" onSelect={pick("Delete")}><Trash2 /> Delete</ContextMenuItem>
      </ContextMenuContent>
    </div>
  );
}

export const RightClick: Story = { render: () => <Menu /> };

/** Opened at a fixed point, for visual review. */
export const Open: Story = { render: () => <div className="h-80"><Menu initial={{ x: 40, y: 40 }} /></div> };
