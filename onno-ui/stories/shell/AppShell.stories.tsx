import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import {
  Button, DefaultNavigation, EntityList, Navigation, NavigationLink, NavigationSection, Page, Section, useRecords,
  type AppDefinition, type NavigationProps, type UiExtension,
} from "@onno/ui";
import { Activity, Book, BookOpen, ChartColumn, ClipboardList, Package, Plus, Printer, ShoppingCart, Users } from "@onno/ui/icons";
import { AppShell } from "../../src/views/app-shell";

/**
 * The whole default shell an app without UI code gets: navigation from the model, workspace tabs,
 * and the framework's default screen for every entity — here over the recorded bookstore model.
 */
const meta = {
  title: "Shell/App shell",
  component: AppShell,
  parameters: { layout: "fullscreen" },
  decorators: [(Story) => <div style={{ height: "100vh" }}><Story /></div>],
} satisfies Meta<typeof AppShell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Home: Story = {};

export const OrdersList: Story = { parameters: { onno: { route: "/documents/orders" } } };

export const BooksCatalog: Story = { parameters: { onno: { route: "/catalogs/books" } } };

export const StockBalance: Story = { parameters: { onno: { route: "/registers/book_stock" } } };

export const Mobile: Story = {
  parameters: { onno: { route: "/documents/orders" }, viewport: { defaultViewport: "mobile2" } },
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

/** Starts the shell on the first recorded record of an entity (stories never hard-code ids). */
function ShellOnFirstRecord({ entity }: { entity: string }) {
  const records = useRecords(entity, { limit: 1 });
  const navigate = useNavigate();
  const id = records.data?.[0]?.id;
  const route = records.entity?.route;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!id || !route) return;
    navigate(`${route}/${String(id)}`, { replace: true });
    setReady(true);
  }, [id, route, navigate]);
  return ready ? <AppShell /> : null;
}

/** A record open in the workspace (the first order of the recording), with the default form. */
export const OrderRecord: Story = {
  parameters: { onno: { route: "/documents/orders" } },
  render: () => <ShellOnFirstRecord entity="Orders" />,
};

/** A new record's form. */
export const NewOrder: Story = { parameters: { onno: { route: "/documents/orders/new" } } };

const Ops = () => (
  <Page title="Sales Ops" subtitle="An app page registered with defineApp({ pages })">
    <EntityList entity="Orders" columns={["number", "date", "customer", "status", "total"]} />
  </Page>
);

/** The shell under an app declaration: pages, the sidebar's sections and entity customizations. */
const bookstore: AppDefinition = {
  pages: [{ path: "/ops", component: Ops, label: "Sales Ops", icon: Activity }],
  entities: {
    Orders: {
      icon: ClipboardList,
      list: {
        columns: ["number", "date", "customer", "status", "total", "assignedTo"],
        sort: "-date",
        selectionCheckboxes: true,
        groupable: ["status", "assignedTo", { date: "month" }],
        aggregates: [{ sum: "total", label: "Total", format: { money: "USD" } }],
        filters: [{ field: "status", label: "Status" }, { field: "assignedTo", label: "Assignee", optionsFrom: "Employees" }],
      },
      fields: {
        customer: { width: "half" }, status: { width: "half" }, assignedTo: { width: "half" },
        date: { format: { date: "medium" } }, total: { hideInForm: true, format: { money: "USD" } },
        note: { input: "textarea" },
      },
      comments: true,
    },
    Books: { icon: BookOpen, fields: { description: { label: "Title" }, price: { format: { money: "USD" } } } },
  },
  navigation: [
    {
      title: "Sales",
      icon: ShoppingCart,
      items: ["Orders", "Customers", { title: "Reports", icon: ChartColumn, items: ["Book Sales", "/ops"] }],
    },
    { title: "Catalog", icon: Book, items: ["Books", "Categories", "Book Prices"] },
    { title: "Inventory", icon: Package, items: ["Stock Receipts", "Book Stock"] },
    { title: "People", icon: Users, items: ["Schedule Events", { entity: "Employees", roles: ["ADMIN"] }] },
  ],
};

export const AppDeclaration: Story = { parameters: { onno: { app: bookstore, route: "/documents/orders" } } };

/** Same routes, permissions and orders as AppDeclaration, with the opt-in Phase flavor. */
export const Phase: Story = {
  parameters: { onno: { app: { ...bookstore, flavor: "phase" }, route: "/documents/orders" } },
};

export const AppPage: Story = { parameters: { onno: { app: bookstore, route: "/ops" } } };

function AppNavigation({ navigation, header, footer }: NavigationProps) {
  return (
    <Navigation>
      {header}
      <NavigationSection title="Shortcuts">
        <NavigationLink entity="Orders" />
        <NavigationLink path="/ops" />
      </NavigationSection>
      <DefaultNavigation sections={navigation} />
      {footer}
    </Navigation>
  );
}

/** A replaced navigation layout (`navigationComponent`), composed from the navigation blocks. */
export const CustomNavigationComponent: Story = {
  parameters: { onno: { app: { ...bookstore, navigationComponent: AppNavigation }, route: "/documents/orders" } },
};

/** Contributions carry no layout classes: each outlet arranges them. */
const contributions: UiExtension[] = [
  { id: "books.sync", slot: "shell.navigation.footer", component: () => <Section title="Marketplace sync"><p className="text-xs">Last run 4 minutes ago</p></Section> },
  { id: "books.new-order", slot: "shell.navigation.actions", component: () => <Button size="sm" variant="outline" tooltip="Start a new order"><Plus /> New order</Button> },
  { id: "books.label", slot: "entity.form.actions", component: () => <Button size="sm" variant="ghost" tooltip="Print a shipping label"><Printer /> Label</Button> },
  { id: "books.delivery", slot: "entity.form.aside", order: 1, component: () => <Section title="Delivery">Arrives on Thursday, 14:00 to 18:00.</Section> },
  { id: "books.customer", slot: "entity.form.aside", order: 2, component: () => <Section title="Customer">Third order this year.</Section> },
];

/** The shell and record outlets filled by `defineApp({ extensions })`. */
export const Extensions: Story = {
  parameters: { onno: { app: { ...bookstore, extensions: contributions }, route: "/documents/orders" } },
  render: () => <ShellOnFirstRecord entity="Orders" />,
};
