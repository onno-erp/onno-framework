import type { Meta, StoryObj } from "@storybook/react-vite";
import { Label, Textarea } from "@onno/ui";

/** Multi-line text: notes, descriptions, `"textarea"` field inputs. */
const meta = {
  title: "Controls/Textarea",
  component: Textarea,
  parameters: { onno: { model: false } },
  args: { placeholder: "Add a note for the warehouse…" },
  decorators: [(Story) => <div className="max-w-md"><Story /></div>],
} satisfies Meta<typeof Textarea>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithLabel: Story = {
  render: (args) => (
    <div className="grid gap-2">
      <Label htmlFor="note">Note</Label>
      <Textarea id="note" {...args} />
    </div>
  ),
};

export const LongText: Story = {
  args: {
    rows: 6,
    defaultValue:
      "Customer asked to split the shipment: the first three titles go out today from the main warehouse, " +
      "the remaining two once the supplier receipt is posted. Call before delivery — the office closes at 17:00 " +
      "on Fridays and the loading dock is around the back of the building.",
  },
};

export const Disabled: Story = { args: { disabled: true, defaultValue: "Locked after posting" } };

export const Invalid: Story = { args: { "aria-invalid": true } };
