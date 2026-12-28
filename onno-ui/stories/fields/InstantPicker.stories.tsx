import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { InstantPicker } from "@onno/ui";

/**
 * An `Instant` field: the value is an absolute UTC moment ("2026-01-16T01:00:00Z"), edited as wall
 * time in the display zone (`onno.ui.time-zone`, else the browser's) — or an explicit `timeZone`.
 */
const meta = {
  title: "Fields/InstantPicker",
  component: InstantPicker,
  parameters: { onno: { model: false } },
  args: { value: "2026-11-30T13:00:00Z", onChange: () => {}, "aria-label": "Delivered at" },
  decorators: [(Story) => <div className="max-w-md"><Story /></div>],
} satisfies Meta<typeof InstantPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {
  render: function InstantStory(args) {
    const [value, setValue] = useState(args.value);
    return (
      <div className="grid gap-2">
        <InstantPicker {...args} value={value} onChange={setValue} />
        <code className="text-xs text-muted-foreground">stored (UTC): {JSON.stringify(value)}</code>
      </div>
    );
  },
};

/** The same moment edited in three zones. */
export const TimeZones: Story = {
  render: function ZonesStory(args) {
    const [value, setValue] = useState(args.value);
    return (
      <div className="grid gap-3">
        {["UTC", "Europe/Berlin", "America/New_York"].map((zone) => (
          <div key={zone} className="grid gap-1">
            <span className="text-xs text-muted-foreground">{zone}</span>
            <InstantPicker {...args} aria-label={`Delivered at (${zone})`} timeZone={zone} value={value} onChange={setValue} />
          </div>
        ))}
        <code className="text-xs text-muted-foreground">stored (UTC): {JSON.stringify(value)}</code>
      </div>
    );
  },
};

export const Empty: Story = { args: { value: "" } };

export const Invalid: Story = { args: { isInvalid: true } };
