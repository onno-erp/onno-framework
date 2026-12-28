import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Button, DefaultNavigation, Navigation, NavigationGroup, NavigationLink, NavigationSection, useModel,
  type AppDefinition, type NavSection,
} from "@onno/ui";
import { Activity, Book, ChartColumn, Package, Plus, ShoppingCart, Users } from "@onno/ui/icons";
import { useNavigation } from "../../src/lib/app-config";

/**
 * The navigation building blocks, for an app's own `navigationComponent`: `Navigation` is the
 * scrollable rail, `NavigationSection` a titled block (with optional `actions`), `NavigationGroup`
 * an expandable nested group, `NavigationLink` one entity or page link (gated by the model and the
 * page's roles), and `DefaultNavigation` draws the resolved tree the app declared.
 */
const meta = {
  title: "Shell/Navigation",
  component: Navigation,
  parameters: { layout: "fullscreen" },
  decorators: [(Story) => <div style={{ height: 620 }} className="flex"><Story /></div>],
} satisfies Meta<typeof Navigation>;

export default meta;
type Story = StoryObj<typeof meta>;

const Placeholder = () => <span className="text-xs text-muted-foreground">Ops dashboard</span>;

/** The app's pages a `NavigationLink path` may name — a link to an undeclared page renders nothing. */
const app: AppDefinition = {
  pages: [{ path: "/ops", component: Placeholder, label: "Sales Ops", icon: Activity }],
  navigation: [
    {
      title: "Sales",
      icon: ShoppingCart,
      actions: <Button size="icon" variant="ghost" className="size-7" aria-label="New order"><Plus /></Button>,
      items: [
        "Orders",
        "Customers",
        { title: "Reports", icon: ChartColumn, items: ["Book Sales", "/ops"] },
      ],
    },
    { title: "Catalog", icon: Book, items: ["Books", "Categories", "Book Prices"] },
    { title: "Inventory", icon: Package, items: ["Stock Receipts", "Book Stock"] },
    { title: "People", icon: Users, items: ["Schedule Events", { entity: "Employees", roles: ["ADMIN"] }] },
  ],
};

function Declared() {
  const sections = useNavigation(useModel()) as NavSection[] | null;
  return (
    <Navigation>
      {sections ? <DefaultNavigation sections={sections} /> : null}
    </Navigation>
  );
}

/** `DefaultNavigation` over the app's declared navigation (`defineApp({ navigation })`). */
export const Declared_: Story = {
  name: "Declared navigation",
  args: { children: null },
  parameters: { onno: { app } },
  render: () => <Declared />,
};

/** Without a declaration: labelled pages first, then entities grouped by bounded context. */
export const FromModel: Story = {
  args: { children: null },
  render: () => <Declared />,
};

/** A hand-composed rail: shortcuts, a nested group, then the declared tree. */
export const Composed: Story = {
  args: { children: null },
  parameters: { onno: { app } },
  render: () => <ComposedRail />,
};

function ComposedRail() {
  const sections = useNavigation(useModel()) as NavSection[] | null;
  return (
    <Navigation label="Main">
      <div className="px-2 py-1 text-sm font-medium">Onno Books</div>
      <NavigationSection
        title="Shortcuts"
        collapsible
        actions={<Button size="toolbar" variant="outline"><Plus /> New order</Button>}
      >
        <NavigationLink entity="Orders" />
        <NavigationLink entity="Books" label="Our catalogue" />
        <NavigationGroup title="Reports" icon={ChartColumn} defaultOpen>
          <NavigationLink path="/ops" label="Sales Ops" />
          <NavigationLink entity="Book Sales" />
          <NavigationGroup title="Stock" icon={Package}>
            <NavigationLink entity="Book Stock" />
          </NavigationGroup>
        </NavigationGroup>
      </NavigationSection>
      {sections ? <DefaultNavigation sections={sections} /> : null}
    </Navigation>
  );
}
