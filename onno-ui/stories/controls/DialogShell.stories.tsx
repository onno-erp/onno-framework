import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { ExternalLink, MessageCircle, Trash2 } from "@onno/ui/icons";
import { Button, DialogShell, Input, Label, Textarea } from "@onno/ui";

/**
 * The canonical accessible modal for action forms, confirmations and action feedback (React Aria:
 * focus trap and restore, Escape, backdrop). A success, warning or error `tone` puts its glyph
 * above the title, `icon` puts your own there, a plain form has none. `role="alertdialog"` for
 * destructive confirmations; the secondary action is a `ghost` button.
 */
const meta = {
  title: "Controls/DialogShell",
  component: DialogShell,
  parameters: { onno: { model: false }, layout: "fullscreen" },
  args: {
    title: "Cancel order O-00000000071?",
    description: "The order's reservations are released and the customer is notified.",
    tone: "warning",
    size: "md",
    open: true,
    onOpenChange: () => {},
  },
  argTypes: {
    tone: { control: "inline-radio", options: ["info", "success", "warning", "error"] },
    size: { control: "inline-radio", options: ["sm", "md", "lg", "xl"] },
  },
} satisfies Meta<typeof DialogShell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {
  render: function DialogStory(args) {
    const [open, setOpen] = useState(true);
    return (
      <div className="p-6">
        <Button onClick={() => setOpen(true)}>Open dialog</Button>
        <DialogShell
          {...args}
          open={open}
          onOpenChange={setOpen}
          footer={
            <>
              <Button variant="ghost" onClick={() => setOpen(false)}>Keep order</Button>
              <Button variant="destructive" onClick={() => setOpen(false)}>Cancel order</Button>
            </>
          }
        />
      </div>
    );
  },
};

/** An action form: inputs in the body, the action in the footer. */
export const Form: Story = {
  args: { title: "Return books", description: "Record a customer return against this order.", tone: "info", size: "md" },
  render: function FormStory(args) {
    const [open, setOpen] = useState(true);
    return (
      <div className="p-6">
        <Button onClick={() => setOpen(true)}>Open form</Button>
        <DialogShell
          {...args}
          open={open}
          onOpenChange={setOpen}
          footer={
            <>
              <Button variant="ghost" tooltip={false} onClick={() => setOpen(false)}>Cancel</Button>
              <Button onClick={() => setOpen(false)}>Record return</Button>
            </>
          }
        >
          <div className="grid gap-4">
            <div className="grid gap-2"><Label htmlFor="qty">Quantity</Label><Input id="qty" type="number" defaultValue={1} /></div>
            <div className="grid gap-2"><Label htmlFor="reason">Reason</Label><Textarea id="reason" placeholder="Damaged in transit" /></div>
          </div>
        </DialogShell>
      </div>
    );
  },
};

/** The dialog's own icon, and a primary action that has one too. */
export const WithIcon: Story = {
  args: {
    title: "Connect ChatGPT",
    description: "Chat with an assistant right here, on your own ChatGPT plan. It can look things up in this application: your messages and the records it reads are sent to ChatGPT.",
    tone: "info",
    size: "sm",
    icon: <MessageCircle aria-hidden />,
    footer: (
      <>
        <Button variant="ghost" tooltip={false}>Cancel</Button>
        <Button tooltip={false}><ExternalLink aria-hidden />Continue in browser</Button>
      </>
    ),
  },
};

/** A deletion: the action's own icon in the error tone, not the failure glyph. */
export const Delete: Story = {
  args: {
    title: "Delete document?",
    description: "The document will be marked as deleted.",
    tone: "error",
    size: "sm",
    role: "alertdialog",
    icon: <Trash2 aria-hidden />,
    footer: (
      <>
        <Button variant="ghost" tooltip={false}>Cancel</Button>
        <Button variant="destructive" tooltip={false}>Delete</Button>
      </>
    ),
  },
};

/** Every tone's header, as command feedback dialogs show them. */
export const Tones: Story = {
  render: function TonesStory() {
    const [tone, setTone] = useState<"info" | "success" | "warning" | "error" | null>(null);
    const text = {
      info: "Nothing to post: the document has no lines.",
      success: "Posted. 3 stock movements written.",
      warning: "Posted with warnings: 1 book is below its reorder point.",
      error: "Posting failed: Book Stock would go negative for Dune at Main.",
    };
    return (
      <div className="flex gap-2 p-6">
        {(["info", "success", "warning", "error"] as const).map((t) => (
          <Button key={t} variant="outline" onClick={() => setTone(t)}>{t}</Button>
        ))}
        {tone ? (
          <DialogShell open title={tone[0].toUpperCase() + tone.slice(1)} description={text[tone]} tone={tone} size="sm" onOpenChange={() => setTone(null)} />
        ) : null}
      </div>
    );
  },
};

export const Large: Story = {
  args: { size: "lg", title: "Import preview", description: "42 rows will be created, 3 updated.", tone: "info" },
  render: function LargeStory(args) {
    const [open, setOpen] = useState(true);
    return (
      <div className="p-6">
        <Button onClick={() => setOpen(true)}>Open</Button>
        <DialogShell {...args} open={open} onOpenChange={setOpen}>
          <div className="grid gap-2 text-sm">
            {Array.from({ length: 30 }, (_, i) => (
              <div key={i} className="flex justify-between border-b py-1"><span>Row {i + 1}</span><span className="text-muted-foreground">create</span></div>
            ))}
          </div>
        </DialogShell>
      </div>
    );
  },
};

export const NotDismissable: Story = {
  args: { dismissable: false, role: "alertdialog", tone: "error", title: "Session expired", description: "Sign in again to continue." },
};

/** `fill`: a work surface with its own scrolling, edge to edge between the title and the actions. */
export const Fill: Story = {
  args: {
    title: "Select: Customer", description: undefined, tone: "info", size: "xl", fill: true,
    children: (
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {Array.from({ length: 60 }, (_, i) => <li key={i} className="border-b border-border px-6 py-2 text-sm">Customer {i + 1}</li>)}
      </ul>
    ),
    footer: <Button tooltip={false}>Select</Button>,
  },
};
