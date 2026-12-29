import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import {
  applyListOptions, DefaultView, EntityListView, ListCell, OptionsFacet, useDefaultView,
  type ListDescriptor, type ListRendererProps,
} from "@onno/ui";

/**
 * `EntityListView` is the list island itself, over a `ListDescriptor` the caller supplies — for a
 * component that composes a list over its own feed or scoped constraints. `EntityList` builds that
 * descriptor from the model; `applyListOptions` applies list options (an entity's `list`
 * customization) to one. `ListCell` draws one cell exactly as the table does, for custom renderers.
 */
const meta = {
  title: "Lists/EntityListView",
  component: EntityListView,
  parameters: { layout: "fullscreen" },
  decorators: [(Story) => <div className="flex h-[640px] flex-col p-4"><Story /></div>],
} satisfies Meta<typeof EntityListView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The server's list descriptor for a route (what an entity list page is handed as `list`). */
function WithListDescriptor({ route, children }: { route: string; children: (list: ListDescriptor) => ReactNode }) {
  const { view, error } = useDefaultView(route);
  if (error) return <p className="text-sm text-destructive">The list view failed ({error}).</p>;
  if (!view || !("list" in view)) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return <>{children(view.list as unknown as ListDescriptor)}</>;
}

const args = { list: undefined as never };

/** The descriptor as the server sends it. */
export const FromDescriptor: Story = {
  args,
  render: () => <WithListDescriptor route="/catalogs/customers">{(list) => <EntityListView list={list} />}</WithListDescriptor>,
};

/** List options applied to a descriptor — columns, sort, grouping — with `applyListOptions`. */
export const WithListOptions: Story = {
  args,
  render: () => (
    <WithListDescriptor route="/documents/orders">
      {(list) => (
        <EntityListView
          list={applyListOptions(list, {
            columns: ["number", "date", "customer", "total"],
            sort: "-total",
            groupable: ["status", "customer"],
            title: "Biggest orders first",
          })}
        />
      )}
    </WithListDescriptor>
  ),
};

/** A compact toolbar: no title or count, search only. */
export const ToolbarOptions: Story = {
  args,
  render: () => (
    <WithListDescriptor route="/catalogs/books">
      {(list) => <EntityListView list={list} toolbarOptions={{ title: false, count: false, viewSwitcher: false }} />}
    </WithListDescriptor>
  ),
};

function Cards({ rows, list, open, loadMore, hasMore, loadingMore }: ListRendererProps) {
  const [first, ...rest] = list.columns;
  return (
    <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3 overflow-y-auto p-3">
      {rows.map((row) => (
        <button
          key={String(row.id)}
          type="button"
          onClick={() => open(row)}
          className="space-y-1 rounded-panel border bg-card p-3 text-left text-sm hover:bg-muted"
        >
          <div className="font-medium">{first ? <ListCell row={row} col={first} /> : null}</div>
          {rest.slice(0, 3).map((col) => (
            <div key={col.columnName} className="flex justify-between gap-2 text-xs text-muted-foreground">
              <span>{col.label}</span>
              <span className="truncate text-foreground"><ListCell row={row} col={col} /></span>
            </div>
          ))}
        </button>
      ))}
      {hasMore ? (
        <button type="button" disabled={loadingMore} onClick={loadMore} className="rounded-panel border p-3 text-sm text-muted-foreground">
          {loadingMore ? "Loading…" : "Load more"}
        </button>
      ) : null}
    </div>
  );
}

/**
 * A custom view: the toolbar and keyset feed stay the framework's, the cards are the app's. It is
 * offered as a Table ⇄ Cards toggle through the `custom` list option.
 */
export const CustomRenderer: Story = {
  args,
  render: () => (
    <WithListDescriptor route="/catalogs/books">
      {(list) => <EntityListView list={applyListOptions(list, { custom: { component: Cards, label: "Cards", defaultView: true } })} />}
    </WithListDescriptor>
  ),
};

/** A register's report surface (balance and movements): not exported on its own — `DefaultView` draws it. */
export const Register: Story = {
  args,
  render: () => <DefaultView path="/registers/book_stock" />,
};

/** An information register's read-only list. */
export const InformationRegister: Story = {
  args,
  render: () => <DefaultView path="/information-registers/book_prices" />,
};

function FacetDemo({ multi }: { multi: boolean }) {
  const [selected, setSelected] = useState<string[]>(multi ? ["new"] : []);
  return (
    <div className="flex items-center gap-3">
      <OptionsFacet
        label="Status"
        multi={multi}
        selected={selected}
        onChange={setSelected}
        options={[
          { value: "new", label: "New", color: "#F4C7C3" },
          { value: "confirmed", label: "Confirmed", color: "#FCE8B2" },
          { value: "shipped", label: "Shipped", color: "#B7E1CD" },
          { value: "completed", label: "Completed", color: "#0B8043" },
          { value: "cancelled", label: "Cancelled" },
        ]}
      />
      <span className="text-xs text-muted-foreground">selected: {selected.join(", ") || "none"}</span>
    </div>
  );
}

/** `OptionsFacet`: the toolbar's choice filter, for a component's own filter row. */
export const OptionsFacetMulti: Story = { args, render: () => <FacetDemo multi /> };

export const OptionsFacetSingle: Story = { args, render: () => <FacetDemo multi={false} /> };

/** A choice filter with nothing to choose says so; one that failed to load offers a retry. */
export const OptionsFacetWithoutChoices: Story = {
  args,
  render: () => (
    <div className="flex items-center gap-3">
      <OptionsFacet label="Nothing to choose" multi options={[]} selected={[]} onChange={() => {}} />
      <OptionsFacet label="Loading" multi options={[]} selected={[]} onChange={() => {}} state="loading" />
      <OptionsFacet label="Failed" multi options={[]} selected={[]} onChange={() => {}} state="failed" onRetry={() => {}} />
    </div>
  ),
};
