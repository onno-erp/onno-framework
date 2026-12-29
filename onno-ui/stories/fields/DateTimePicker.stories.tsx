import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { DateTimePicker } from "@onno/ui";

/** A `LocalDateTime` field: date and wall-clock time, no zone. Value is "yyyy-MM-ddTHH:mm[:ss]". */
const meta = {
  title: "Fields/DateTimePicker",
  component: DateTimePicker,
  parameters: { onno: { model: false } },
  args: { value: "2026-11-30T14:30:00", onChange: () => {}, "aria-label": "Starts at" },
  decorators: [(Story) => <div className="max-w-sm"><Story /></div>],
} satisfies Meta<typeof DateTimePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {
  render: function DateTimeStory(args) {
    const [value, setValue] = useState(args.value);
    return (
      <div className="grid gap-2">
        <DateTimePicker {...args} value={value} onChange={setValue} />
        <code className="text-xs text-muted-foreground">value: {JSON.stringify(value)}</code>
      </div>
    );
  },
};

/** `zoneLabel` names the clock inside the field; `timeZone` is the one "Now" follows. */
export const Zone: Story = { args: { timeZone: "Europe/Berlin", zoneLabel: "Berlin" } };

export const Empty: Story = { args: { value: "" } };

export const Invalid: Story = { args: { isInvalid: true } };

export const Disabled: Story = { args: { isDisabled: true } };
