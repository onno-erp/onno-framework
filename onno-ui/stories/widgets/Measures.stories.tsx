import type { Meta, StoryObj } from "@storybook/react-vite";
import { Row, Stat, avg, count, max, min, sum } from "@onno/ui";

/**
 * The typed data questions every widget takes: `count`, `sum`, `avg`, `min` and `max` over an
 * entity's records (a register's: its movements, signed), narrowed by a typed `where`. Define them
 * once in the app (`lib/measures.ts`) and hand the same measure to stats, gauges and charts.
 *
 *   const revenue = sum("Orders", "total", { posted: true });
 */
const meta = {
  title: "Widgets/Measures",
  parameters: { layout: "padded" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllAggregations: Story = {
  render: () => (
    <div className="flex flex-col gap-2">
      <Row>
        <Stat title={'count("Orders")'} measure={count("Orders")} trend={false} />
        <Stat title={'count("Orders", { open: true })'} measure={count("Orders", { open: true })} trend={false} />
        <Stat title={'sum("Orders", "total", { posted: true })'} measure={sum("Orders", "total", { posted: true })} currency="USD" trend={false} />
      </Row>
      <Row>
        <Stat title={'avg("Orders", "total")'} measure={avg("Orders", "total")} currency="USD" trend={false} />
        <Stat title={'min("Orders", "total")'} measure={min("Orders", "total")} currency="USD" trend={false} />
        <Stat title={'max("Orders", "total")'} measure={max("Orders", "total")} currency="USD" trend={false} />
      </Row>
      <Row>
        <Stat title={'sum("Book Sales", "revenue")'} measure={sum("Book Sales", "revenue")} currency="USD" trend={false} />
        <Stat title={'sum("Book Stock", "quantity")'} measure={sum("Book Stock", "quantity")} unit="pcs" trend={false} />
        <Stat title={'avg("Books", "price")'} measure={avg("Books", "price")} currency="USD" trend={false} />
      </Row>
    </div>
  ),
};
