import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button, Input, Segmented, WorkspaceToolbar } from "@onno/ui";
import { Download, Filter, Plus, RefreshCw } from "@onno/ui/icons";

/**
 * Layout only: arranges a surface's authorized controls into start / center / end regions, a
 * secondary row and an overflow ("More") menu. Callers own the controls and their state; ids not
 * listed in `layout` are hidden. `fit` condenses labels, then applies `narrowLayout`, when narrow.
 */
const meta = {
  title: "Controls/WorkspaceToolbar",
  component: WorkspaceToolbar,
  parameters: { onno: { model: false } },
  args: { items: [] },
} satisfies Meta<typeof WorkspaceToolbar>;

export default meta;
type Story = StoryObj<typeof meta>;

const items = [
  { id: "search", content: <Input className="h-8 w-56" placeholder="Search orders…" aria-label="Search" /> },
  { id: "view", content: <Segmented value="table" onChange={() => {}} options={[{ value: "table", label: "Table" }, { value: "calendar", label: "Calendar" }]} /> },
  { id: "filter", content: <Button variant="outline" size="toolbar"><Filter /> <span data-toolbar-label>Filters</span></Button> },
  { id: "refresh", content: <Button variant="ghost" size="toolbar" aria-label="Refresh"><RefreshCw /></Button> },
  { id: "export", content: <Button variant="ghost"><Download /> Export CSV</Button> },
  { id: "new", content: <Button size="toolbar"><Plus /> <span data-toolbar-label>New</span></Button> },
];

export const Regions: Story = {
  args: {
    items,
    layout: { start: ["search", "filter"], center: ["view"], end: ["refresh", "new"], overflow: ["export"] },
  },
};

export const Balanced: Story = {
  args: {
    items,
    balanced: true,
    layout: { start: ["refresh"], center: ["view"], end: ["new"] },
  },
};

export const WithSecondaryRow: Story = {
  args: {
    items,
    layout: { start: ["search"], end: ["new"], secondary: ["view", "filter"], overflow: ["export", "refresh"] },
  },
};

/** Resize the canvas: labels condense first, then the narrow layout moves tools to overflow. */
export const Fit: Story = {
  args: {
    items,
    fit: true,
    layout: { start: ["search", "filter"], center: ["view"], end: ["refresh", "new"], overflow: ["export"] },
    narrowLayout: { start: ["search"], end: ["new"], overflow: ["filter", "view", "refresh", "export"] },
  },
  decorators: [(Story) => <div style={{ resize: "horizontal", overflow: "auto", width: 520 }} className="rounded-panel border p-2"><Story /></div>],
};
