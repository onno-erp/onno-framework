import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { DatePicker, Label } from "@onno/ui";

/** A `LocalDate` field: segmented keyboard entry, a pasted date, or a calendar popover. Value is "yyyy-MM-dd". */
const meta = {
  title: "Fields/DatePicker",
  component: DatePicker,
  parameters: { onno: { model: false } },
  args: { value: "2026-11-30", onChange: () => {}, "aria-label": "Order date" },
  decorators: [(Story) => <div className="max-w-xs"><Story /></div>],
} satisfies Meta<typeof DatePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {
  render: function DateStory(args) {
    const [value, setValue] = useState(args.value);
    return (
      <div className="grid gap-2">
        <Label id="date-label">Order date</Label>
        <DatePicker {...args} aria-label={undefined} aria-labelledby="date-label" value={value} onChange={setValue} />
        <code className="text-xs text-muted-foreground">value: {JSON.stringify(value)}</code>
      </div>
    );
  },
};

export const Empty: Story = { args: { value: "" } };

/** A required date has no clear button. */
export const Required: Story = { args: { isRequired: true } };

export const Invalid: Story = { args: { isInvalid: true } };

export const Disabled: Story = { args: { isDisabled: true } };

export const ReadOnly: Story = { args: { isReadOnly: true } };
