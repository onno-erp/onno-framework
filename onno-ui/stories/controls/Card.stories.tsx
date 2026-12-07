import type { Meta, StoryObj } from "@storybook/react-vite";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@onno/ui";

/**
 * An island: `rounded-panel` + border + card background, no shadow. Page sections and widgets sit
 * on cards; never add a shadow to one (shadows are for transient overlays only).
 */
const meta = {
  title: "Controls/Card",
  component: Card,
  parameters: { onno: { model: false } },
  decorators: [(Story) => <div className="max-w-md"><Story /></div>],
} satisfies Meta<typeof Card>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <Card>
      <CardHeader>
        <CardTitle>Low stock</CardTitle>
        <CardDescription>Books below their reorder point in the main warehouse.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-2 text-sm">
          <li className="flex justify-between">Dune <Badge variant="warning">2 left</Badge></li>
          <li className="flex justify-between">Neuromancer <Badge variant="destructive">0 left</Badge></li>
        </ul>
      </CardContent>
    </Card>
  ),
};

export const ContentOnly: Story = {
  render: () => (
    <Card>
      <CardContent className="p-4 text-sm">A plain island with only content.</CardContent>
    </Card>
  ),
};

export const WithActions: Story = {
  render: () => (
    <Card>
      <CardHeader>
        <CardTitle>Supplier receipt pending</CardTitle>
        <CardDescription>SR-00000000012 from Penguin Random House has not been posted.</CardDescription>
      </CardHeader>
      <CardContent className="flex gap-2">
        <Button size="sm">Post</Button>
        <Button size="sm" variant="outline">Open</Button>
      </CardContent>
    </Card>
  ),
};
