import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button, Input, Label, Popover, PopoverContent, PopoverTrigger } from "@onno/ui";
import { SlidersHorizontal } from "@onno/ui/icons";

/**
 * An anchored transient panel (Radix). Portals into the open dialog when inside one. For an action
 * surface that must also work as a phone sheet use `ResponsiveActionPanel` instead.
 */
const meta = {
  title: "Controls/Popover",
  component: Popover,
  parameters: { onno: { model: false } },
} satisfies Meta<typeof Popover>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="toolbar"><SlidersHorizontal /> Filters</Button>
      </PopoverTrigger>
      <PopoverContent className="grid w-72 gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="min">Minimum total</Label>
          <Input id="min" type="number" placeholder="0" />
        </div>
        <Button size="sm">Apply</Button>
      </PopoverContent>
    </Popover>
  ),
};

/** Rendered open, for visual review. */
export const Open: Story = {
  render: () => (
    <div className="h-48">
      <Popover defaultOpen>
        <PopoverTrigger asChild>
          <Button variant="outline">Anchor</Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 text-sm">
          Popover content sits on `bg-popover` with the overlay shadow.
        </PopoverContent>
      </Popover>
    </div>
  ),
};
