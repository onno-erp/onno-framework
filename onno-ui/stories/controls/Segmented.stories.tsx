import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Segmented } from "@onno/ui";
import { CalendarDays, List, Map as MapIcon, Table } from "@onno/ui/icons";

/**
 * The one segmented control: mutually exclusive options, exactly one active. Every view/mode
 * switcher (table/map, month/week, All/Unread) is this component — never a lookalike.
 */
const meta = {
  title: "Controls/Segmented",
  component: Segmented,
  parameters: { onno: { model: false } },
} satisfies Meta<typeof Segmented>;

export default meta;
type Story = StoryObj<typeof meta>;

export const TextOptions: Story = {
  args: { value: "week", options: [], onChange: () => {} },
  render: function TextStory() {
    const [value, setValue] = useState("week");
    return (
      <Segmented
        value={value}
        onChange={setValue}
        options={[{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }]}
      />
    );
  },
};

export const WithIcons: Story = {
  args: { value: "table", options: [], onChange: () => {} },
  render: function IconStory() {
    const [value, setValue] = useState("table");
    return (
      <Segmented
        value={value}
        onChange={setValue}
        options={[
          { value: "table", label: "Table", icon: Table },
          { value: "calendar", label: "Calendar", icon: CalendarDays },
          { value: "map", label: "Map", icon: MapIcon },
        ]}
      />
    );
  },
};

/** Icon-only options need `ariaLabel`, which also becomes the tooltip. */
export const IconOnly: Story = {
  args: { value: "list", options: [], onChange: () => {} },
  render: function IconOnlyStory() {
    const [value, setValue] = useState("list");
    return (
      <Segmented
        value={value}
        onChange={setValue}
        options={[
          { value: "list", icon: List, ariaLabel: "List" },
          { value: "table", icon: Table, ariaLabel: "Table" },
          { value: "map", icon: MapIcon, ariaLabel: "Map" },
        ]}
      />
    );
  },
};

/** `size="sm"` for dense in-card control rows (chart controls). */
export const Small: Story = {
  args: { value: "all", options: [], onChange: () => {} },
  render: function SmallStory() {
    const [value, setValue] = useState("all");
    return (
      <Segmented
        size="sm"
        value={value}
        onChange={setValue}
        options={[{ value: "all", label: "All 12" }, { value: "unread", label: "Unread 3" }]}
      />
    );
  },
};
