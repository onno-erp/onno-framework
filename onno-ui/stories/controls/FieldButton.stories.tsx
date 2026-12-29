import { useState } from "react";
import { ExternalLink } from "lucide-react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ClearButton, FieldButton, Input } from "@onno/ui";

/** The icon buttons inside a field's right edge. `ClearButton` is the "×"; show it only while there is a value. */
const meta = {
  title: "Controls/FieldButton",
  component: FieldButton,
  parameters: { onno: { model: false } },
  args: { label: "Open record" },
  decorators: [(Story) => <div className="max-w-sm"><Story /></div>],
} satisfies Meta<typeof FieldButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const InAField: Story = {
  render: function InAField(args) {
    const [value, setValue] = useState("ISBN 978-0-441-17271-9");
    return (
      <div className="relative">
        <Input aria-label="Code" value={value} onChange={(event) => setValue(event.target.value)} className="pr-16" />
        <span className="absolute inset-y-0 right-2 flex items-center">
          <FieldButton {...args}><ExternalLink aria-hidden="true" /></FieldButton>
          {value ? <ClearButton onClick={() => setValue("")} /> : null}
        </span>
      </div>
    );
  },
};
