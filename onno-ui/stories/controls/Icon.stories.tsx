import type { Meta, StoryObj } from "@storybook/react-vite";
import { Icon } from "@onno/ui";
import {
  Book, ChartColumn, ClipboardList, Inbox, Lock, Package, Settings, ShoppingCart, Truck, Users,
} from "@onno/ui/icons";

/**
 * Icons are imported Lucide components from `@onno/ui/icons` — never name strings (the
 * `onno/icon-component` lint rule enforces it). Use the component directly (`<Truck />`) or
 * `<Icon icon={Truck} />`. 14px in navigation, 20px on cards and dialogs.
 */
const meta = {
  title: "Controls/Icon",
  component: Icon,
  parameters: { onno: { model: false } },
  args: { icon: Truck, size: 20 },
  argTypes: { icon: { control: false } },
} satisfies Meta<typeof Icon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Gallery: Story = {
  render: () => (
    <div className="grid grid-cols-5 gap-4 text-xs text-muted-foreground">
      {[Book, ChartColumn, ClipboardList, Inbox, Lock, Package, Settings, ShoppingCart, Truck, Users].map((I) => (
        <div key={I.displayName} className="flex flex-col items-center gap-2 rounded-field border p-3">
          <Icon icon={I} size={20} className="text-foreground" />
          {I.displayName}
        </div>
      ))}
    </div>
  ),
};

export const Sizes: Story = {
  render: () => (
    <div className="flex items-end gap-4">
      <Icon icon={Package} size={14} />
      <Icon icon={Package} size={16} />
      <Icon icon={Package} size={20} />
      <Icon icon={Package} size={24} strokeWidth={1.5} />
    </div>
  ),
};
