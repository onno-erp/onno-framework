import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button, Input, Label, ResponsiveActionPanel } from "@onno/ui";
import { Download, MoreHorizontal, Printer, Share2, SlidersHorizontal } from "@onno/ui/icons";

/**
 * One action surface for every viewport: anchored popover on desktop, modal on tablet, bottom
 * sheet on phone. `presentation="actions"` styles children as a menu of full-width rows;
 * `"controls"` hosts a small form with a Done button on touch layouts.
 */
const meta = {
  title: "Controls/ResponsiveActionPanel",
  component: ResponsiveActionPanel,
  parameters: { onno: { model: false } },
  args: { label: "More actions", trigger: <Button />, children: null },
} satisfies Meta<typeof ResponsiveActionPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Actions: Story = {
  render: () => (
    <div className="min-h-44">
      <ResponsiveActionPanel
        align="start"
        label="More actions"
        presentation="actions"
        trigger={<Button variant="ghost" size="toolbar" aria-label="More actions"><MoreHorizontal /></Button>}
      >
        <Button variant="ghost"><Printer /> Print invoice</Button>
        <Button variant="ghost"><Download /> Export CSV</Button>
        <Button variant="ghost"><Share2 /> Copy link</Button>
      </ResponsiveActionPanel>
    </div>
  ),
};

export const Controls: Story = {
  render: () => (
    <ResponsiveActionPanel
      label="Filters"
      align="start"
      trigger={<Button variant="outline" size="toolbar"><SlidersHorizontal /> Filters</Button>}
    >
      <div className="grid w-64 gap-2 p-2">
        <Label htmlFor="from">Total from</Label>
        <Input id="from" type="number" placeholder="0" />
      </div>
    </ResponsiveActionPanel>
  ),
};

/** On a phone viewport the same panel opens as a bottom sheet. */
export const Mobile: Story = {
  ...Actions,
  globals: { viewport: { value: "mobile2", isRotated: false } },
};
