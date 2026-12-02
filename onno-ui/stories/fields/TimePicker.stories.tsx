import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { TimePicker } from "@onno/ui";

/** A 24-hour `LocalTime` field; emits "HH:mm", or "" when cleared. */
const meta = {
  title: "Fields/TimePicker",
  component: TimePicker,
  parameters: { onno: { model: false } },
  args: { value: "09:30", onChange: () => {}, "aria-label": "Opens at" },
  decorators: [(Story) => <div className="max-w-[10rem]"><Story /></div>],
} satisfies Meta<typeof TimePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {
  render: function TimeStory(args) {
    const [value, setValue] = useState(args.value);
    return (
      <div className="grid gap-2">
        <TimePicker {...args} value={value} onChange={setValue} />
        <code className="text-xs text-muted-foreground">value: {JSON.stringify(value)}</code>
      </div>
    );
  },
};

export const Empty: Story = { args: { value: "" } };

export const Invalid: Story = { args: { isInvalid: true } };

export const Disabled: Story = { args: { isDisabled: true } };
