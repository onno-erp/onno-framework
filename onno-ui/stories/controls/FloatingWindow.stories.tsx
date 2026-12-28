import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import { Button, FloatingWindow, Textarea, windows, useOpenWindows } from "@onno/ui";
import { NotebookPen } from "@onno/ui/icons";

/**
 * Non-modal windows that stay open across pages (docked composers, floating panels): declarative
 * `<FloatingWindow>` or imperative `windows.open(id, options)`. Floating, docked, minimised and
 * maximised; `persist` remembers placement in this browser. The shell mounts the window layer.
 */
const meta = {
  title: "Controls/FloatingWindow",
  component: FloatingWindow,
  parameters: { onno: { model: false }, layout: "fullscreen" },
  args: { title: "Notes" },
  decorators: [(Story) => <div style={{ height: "100vh" }} className="p-6"><Story /></div>],
} satisfies Meta<typeof FloatingWindow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Declarative: Story = {
  render: function DeclarativeStory(args) {
    const [open, setOpen] = useState(true);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Open notes</Button>
        <FloatingWindow {...args} icon={<NotebookPen className="size-4" />} open={open} onOpenChange={setOpen} width={420} height={320}>
          <div className="p-3"><Textarea rows={8} placeholder="Call notes…" /></div>
        </FloatingWindow>
      </>
    );
  },
};

export const Docked: Story = {
  args: { title: "New message", initialState: "docked" },
  render: function DockedStory(args) {
    const [open, setOpen] = useState(true);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Compose</Button>
        <FloatingWindow {...args} open={open} onOpenChange={setOpen} width={380} height={360}>
          <div className="p-3 text-sm text-muted-foreground">A composer docked to the corner.</div>
        </FloatingWindow>
      </>
    );
  },
};

/** Pinned above its own bar with `anchorRef`; `fillHeight` makes it a side panel. The bar restores it. */
export const Anchored: Story = {
  args: { title: "Assistant" },
  render: function AnchoredStory(args) {
    const bar = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(true);
    const [fillHeight, setFillHeight] = useState(false);
    return (
      <>
        <Button variant="outline" onClick={() => setFillHeight(!fillHeight)}>{fillHeight ? "Float" : "Fill the height"}</Button>
        <div ref={bar} className="fixed inset-x-2 bottom-2 flex justify-end rounded-panel border border-border bg-card p-1">
          <Button size="sm" onClick={() => setOpen(true)}>Assistant</Button>
        </div>
        <FloatingWindow {...args} open={open} onOpenChange={setOpen} onMinimize={() => setOpen(false)}
          minimizeLabel="Hide" closeLabel="Close chat" anchorRef={bar} fillHeight={fillHeight} width={360} height={380}>
          <p className="text-sm text-muted-foreground">Stays above the bar.</p>
        </FloatingWindow>
      </>
    );
  },
};

/** `windows.open` from a handler; `useOpenWindows` lists what is open. */
export const Imperative: Story = {
  render: function ImperativeStory() {
    const open = useOpenWindows();
    const [n, setN] = useState(1);
    return (
      <div className="grid gap-3">
        <div className="flex gap-2">
          <Button
            onClick={() => {
              windows.open(`panel-${n}`, {
                title: `Panel ${n}`,
                width: 320,
                height: 220,
                content: (w) => (
                  <div className="grid gap-2 p-3 text-sm">
                    <span>Window {w.id} is {w.state}.</span>
                    <Button size="sm" variant="outline" onClick={w.close}>Close</Button>
                  </div>
                ),
              });
              setN(n + 1);
            }}
          >
            Open a window
          </Button>
          <Button variant="outline" onClick={() => open.forEach((w) => windows.close(w.id))}>Close all</Button>
        </div>
        <p className="text-sm text-muted-foreground">Open: {open.map((w) => `${w.id} (${w.state})`).join(", ") || "none"}</p>
      </div>
    );
  },
};
