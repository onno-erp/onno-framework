import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { ColorPicker } from "@onno/ui";

/** A hex colour field (`"color"` input): swatch + hex text with a picker popover. */
const meta = {
  title: "Fields/ColorPicker",
  component: ColorPicker,
  parameters: { onno: { model: false } },
  args: { value: "#0B8043", onChange: () => {}, "aria-label": "Status colour" },
  decorators: [(Story) => <div className="max-w-xs"><Story /></div>],
} satisfies Meta<typeof ColorPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {
  render: function ColorStory(args) {
    const [value, setValue] = useState(args.value ?? "");
    const [committed, setCommitted] = useState(value);
    return (
      <div className="grid gap-2">
        <ColorPicker {...args} value={value} onChange={setValue} onCommit={setCommitted} />
        <code className="text-xs text-muted-foreground">value: {value} · committed: {committed}</code>
      </div>
    );
  },
};

/** Swatch-only trigger for dense rows; the hex field moves into the popover. */
export const Compact: Story = { ...Playground, args: { compact: true } };

export const Empty: Story = { ...Playground, args: { value: "", placeholder: "No colour" } };

export const Invalid: Story = { ...Playground, args: { value: "#12", invalid: true } };

export const Disabled: Story = { args: { disabled: true } };
