import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "@onno/ui";
import { Plus, Trash2, Download } from "@onno/ui/icons";

const meta = {
  title: "Controls/Button",
  component: Button,
  parameters: { onno: { model: false } },
  args: { children: "Save" },
  argTypes: {
    variant: { control: "select", options: ["default", "destructive", "outline", "subtle", "secondary", "ghost", "link"] },
    size: { control: "select", options: ["default", "sm", "toolbar", "lg", "icon"] },
    outlineStyle: { control: "select", options: ["auto", "solid", "dashed", "dotted", "none"] },
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-2">
      {(["default", "secondary", "outline", "subtle", "ghost", "link", "destructive"] as const).map((variant) => (
        <Button key={variant} {...args} variant={variant}>{variant}</Button>
      ))}
    </div>
  ),
};

export const Sizes: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-2">
      <Button {...args} size="lg">Large</Button>
      <Button {...args} size="default">Default</Button>
      <Button {...args} size="sm">Small</Button>
      <Button {...args} size="toolbar" variant="outline"><Download /> Toolbar</Button>
      <Button {...args} size="icon" variant="ghost" tooltip="Add"><Plus /></Button>
    </div>
  ),
};

/**
 * `tooltip` says what the button does, on hover and keyboard focus. It also shows on a disabled
 * button (to say why), and names an icon-only button for screen readers. `tooltip={false}` opts
 * out where the label says everything; `onno/button-tooltip` warns on a Button with neither.
 */
export const Tooltips: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-2 pt-10">
      <Button {...args} tooltip="Post the order and write its stock movements">Post</Button>
      <Button {...args} variant="outline" disabled tooltip="Fill in the customer first">Save</Button>
      <Button {...args} size="icon" variant="ghost" tooltip="Add a row"><Plus /></Button>
      <Button {...args} variant="outline" tooltip={false}>Cancel</Button>
    </div>
  ),
};

export const WithIcon: Story = {
  args: { children: <><Plus /> New order</> },
};

export const Destructive: Story = {
  args: { variant: "destructive", children: <><Trash2 /> Delete</> },
};

export const Disabled: Story = {
  args: { disabled: true },
};
