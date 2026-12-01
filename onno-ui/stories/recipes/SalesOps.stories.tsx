import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Card, CardContent, CardHeader, CardTitle, Chart, EntityList, Page, Row, Stat, TimeRange, count, sum, useRecords } from "@onno/ui";

/**
 * A work list beside its numbers — the example's `pages/SalesOpsPage.tsx`. `EntityList` is
 * controlled like an input (`selection` + `onSelectionChange`), so the right rail can total what
 * the user selects with an ordinary typed data hook.
 */
const meta = {
  title: "Recipes/Sales ops",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function SelectedOrders({ ids }: { ids: string[] }) {
  const { data } = useRecords("Orders", { limit: 500 });
  const picked = (data ?? []).filter((o) => ids.includes(String(o.id)));
  const total = picked.reduce((acc, o) => acc + Number(o.total ?? 0), 0);
  return (
    <Card>
      <CardHeader><CardTitle>Selection</CardTitle></CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        {ids.length ? `${ids.length} orders · $${total.toFixed(2)}` : "Select orders in the list to total them."}
      </CardContent>
    </Card>
  );
}

function SalesOpsPage() {
  const [selection, setSelection] = useState<string[]>([]);
  return (
    <Page title="Sales ops" subtitle="The Orders list beside its numbers">
      <Row widths={[2, 1]}>
        <EntityList entity="Orders" selection={selection} onSelectionChange={setSelection} />
        <>
          <SelectedOrders ids={selection} />
          <TimeRange title="Time range" presets={["7d", "30d", "90d", "1y", "all"]} default="all" id="recipe-sales-ops" />
          <Stat title="Open orders" measure={count("Orders", { open: true })} trend={false} />
          <Stat title="Posted revenue" measure={sum("Orders", "total", { posted: true })} currency="USD" trend={false} />
          <Chart title="Orders by status" type="pie" measure={count("Orders")} by="status" />
        </>
      </Row>
    </Page>
  );
}

export const Default: Story = { render: () => <SalesOpsPage /> };
