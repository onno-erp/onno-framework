import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { http, HttpResponse } from "msw";
import { Label, RefSelect, type RefSelectProps } from "@onno/ui";
import { mockApi } from "../../.storybook/msw";

/**
 * The one reference picker (`Ref<T>` fields): a typeahead over the target catalog or document,
 * searched server-side, with "+ New", "Show all…" (the full list dialog), open and clear buttons.
 * `where` narrows the offered records (a cascading field). The muted line under each name comes from
 * `secondaryField`, else the target's `reference.secondary` customization, else its list columns.
 */
const meta = {
  title: "Fields/RefSelect",
  component: RefSelect,
  args: { targetName: "Customers", refKind: "catalog", onChange: () => {} },
  decorators: [(Story) => <div className="max-w-sm"><Story /></div>],
} satisfies Meta<typeof RefSelect>;

export default meta;
type Story = StoryObj<typeof meta>;

function Controlled(props: RefSelectProps & { label: string }) {
  const { label, ...rest } = props;
  const [value, setValue] = useState<string | null>(props.value ?? null);
  return (
    <div className="grid gap-2">
      <Label htmlFor="ref">{label}</Label>
      <RefSelect {...rest} id="ref" value={value} onChange={setValue} />
      <code className="text-xs text-muted-foreground">value: {JSON.stringify(value)}</code>
    </div>
  );
}

export const Customer: Story = {
  render: (args) => <Controlled {...args} label="Customer" clearable openButton />,
};

export const Book: Story = {
  args: { targetName: "Books", secondaryField: "author" },
  render: (args) => <Controlled {...args} label="Book" clearable />,
};

/** Several fields tell records of one name apart; empty ones are skipped. */
export const SeveralDetails: Story = {
  args: { secondaryField: ["city", "email"] },
  render: (args) => <Controlled {...args} label="Customer" clearable />,
};

/** A document target. */
export const Order: Story = {
  args: { targetName: "Orders", refKind: "document" },
  render: (args) => <Controlled {...args} label="Order" />,
};

/** Without "+ New" and "Show all…", as in an action dialog. */
export const Minimal: Story = {
  args: { allowCreate: false, showAll: false },
  render: (args) => <Controlled {...args} label="Customer" />,
};

export const Disabled: Story = {
  args: { disabled: true, valueLabel: "Ada Lovelace", value: "00000000-0000-0000-0000-000000000000" },
  render: (args) => <Controlled {...args} label="Customer" />,
};

/** A target with no matching records. */
export const NoOptions: Story = {
  beforeEach: mockApi(http.post("/api/ref-options/search", () => HttpResponse.json([]))),
  render: (args) => <Controlled {...args} label="Customer" placeholder="Nobody to pick" />,
};

/** The search failed: the options say so and offer another try. */
export const Failed: Story = {
  beforeEach: mockApi(http.post("/api/ref-options/search", () => HttpResponse.json({ status: 500 }, { status: 500 }))),
  render: (args) => <Controlled {...args} label="Customer" />,
};
