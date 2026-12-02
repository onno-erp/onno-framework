import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Label, Switch } from "@onno/ui";

/** A settings-style on/off toggle (`role="switch"`): boolean fields hinted as a switch, settings. */
const meta = {
  title: "Controls/Switch",
  component: Switch,
  parameters: { onno: { model: false } },
} satisfies Meta<typeof Switch>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {
  render: function SwitchStory(args) {
    const [on, setOn] = useState(args.checked ?? false);
    return (
      <div className="flex items-center gap-3">
        <Switch {...args} id="notify" checked={on} onCheckedChange={setOn} />
        <Label htmlFor="notify">Email me when an order ships</Label>
      </div>
    );
  },
};

export const States: Story = {
  render: () => (
    <div className="grid gap-3">
      {[
        { label: "Off", checked: false },
        { label: "On", checked: true },
        { label: "Disabled off", checked: false, disabled: true },
        { label: "Disabled on", checked: true, disabled: true },
      ].map((s) => (
        <div key={s.label} className="flex items-center gap-3">
          <Switch id={s.label} checked={s.checked} disabled={s.disabled} />
          <Label htmlFor={s.label}>{s.label}</Label>
        </div>
      ))}
    </div>
  ),
};
