import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button, DefaultView, Page, PageHeader, Row, Section, Stat, count } from "@onno/ui";
import { Plus } from "@onno/ui/icons";

/**
 * The layout blocks pages are built from. `Page` is the content gutter with an optional header;
 * `Row` lays columns side by side on desktop (stacked on phones) — `widths={[2, 1]}` is two thirds
 * and one third; `PageHeader` is the header alone; `DefaultView` renders the framework's own screen
 * for a route inside a page.
 */
const meta = {
  title: "Widgets/Page blocks",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const Placeholder = ({ label }: { label: string }) => (
  <div className="grid h-24 place-items-center rounded-panel border border-dashed border-border text-sm text-muted-foreground">{label}</div>
);

export const PageWithHeader: Story = {
  render: () => (
    <Page title="Sales" subtitle="Orders and revenue" actions={<Button size="sm"><Plus /> New order</Button>}>
      <Row>
        <Placeholder label="Column" />
        <Placeholder label="Column" />
        <Placeholder label="Column" />
      </Row>
    </Page>
  ),
};

export const RowWidths: Story = {
  render: () => (
    <Page title="Row widths">
      <Row widths={[2, 1]}>
        <Placeholder label="2 shares" />
        <Placeholder label="1 share" />
      </Row>
      <Row widths={[{ px: 240 }, 1]}>
        <Placeholder label="240px" />
        <Placeholder label="rest" />
      </Row>
    </Page>
  ),
};

export const HeaderOnly: Story = {
  render: () => (
    <div className="p-4">
      <PageHeader title="Inventory" subtitle="Stock on hand and receipts" actions={<Button size="sm" variant="outline">Export</Button>} />
    </div>
  ),
};

/** A page that adds KPIs above the framework's default Orders screen. */
export const WithDefaultView: Story = {
  render: () => (
    <Page title="Orders" subtitle="The default list, with numbers on top">
      <Row>
        <Stat title="Orders" measure={count("Orders")} trend={false} />
        <Stat title="Open" measure={count("Orders", { open: true })} trend={false} />
      </Row>
      <DefaultView path="/documents/orders" />
    </Page>
  ),
};

/** `Section` is a card on a page; `variant="plain"` is a title over a hairline inside another surface. */
export const SectionVariants: Story = {
  render: () => (
    <Page title="Sections">
      <Row>
        <Section title="Card" description="The default on a page">Reorder 12 titles before Friday.</Section>
        <Section title="Plain" variant="plain">Reorder 12 titles before Friday.</Section>
      </Row>
    </Page>
  ),
};
