/**
 * Onno Books — the app's UI.
 *
 * The server exposes the business model and a default screen for every entity; this declares only
 * what differs: how each entity presents (entities/, one file per entity), the app's own pages
 * (pages/) and the sidebar.
 */
import {
  Activity,
  Kanban as KanbanIcon,
  Users,
  Settings,
  Inbox,
  Plug,
  House,
  ShoppingCart,
  BookOpen,
  Package,
  Tags,
  ChartColumn,
  Lock,
} from "@onno/ui/icons";
import { defineApp, Kanban, Page } from "@onno/ui";
import { phase } from "./lib/appearance";
import "./books.css";
import { entities } from "./entities";
import { crmInboxAvailable } from "./lib/crm";
import { LoginPage } from "./pages/LoginPage";
import { HomePage } from "./pages/HomePage";
import { SalesOpsPage } from "./pages/SalesOpsPage";
import { SalesReportPage } from "./pages/SalesReportPage";
import { SettingsPage } from "./pages/SettingsPage";
import { PeriodClosePage } from "./pages/PeriodClosePage";
import { StockReceiptPage } from "./pages/StockReceiptPage";
import { SuppliersPage } from "./pages/SuppliersPage";
import {
  ConnectionsPage,
  ContactPage,
  ConversationPage,
  SupportPage,
  supportExtensions,
} from "./pages/SupportPage";
import { TeamPage } from "./pages/TeamPage";

function OrdersKanbanPage() {
  return (
    <Page title="Orders board">
      <Kanban title="Orders by status" entity="Orders" by="status" />
    </Page>
  );
}

defineApp({
  flavor: phase ? "phase" : "standard",
  login: LoginPage,
  entities: { ...entities, "Book Prices": {
    fields: { price: { format: { money: "USD" } } },
    list: {
      columns: ["book", "period", "price"], sort: "-period",
      filters: [
        { field: "book", label: "Book", optionsFrom: "Books" },
        { field: "period", label: "Date", type: "dateRange" },
      ],
    },
  } },
  // Contributions to the CRM chat's outlets (quote a message, open the contact's page).
  extensions: supportExtensions,
  pages: [
    // Entity screens whose layout differs from the default (presentation lives in entities/).
    { list: "Suppliers", component: SuppliersPage },
    { record: "Stock Receipts", component: StockReceiptPage },
    { path: "/", component: HomePage, label: "Overview", icon: House },
    {
      path: "/ops",
      component: SalesOpsPage,
      label: "Sales operations",
      icon: Activity,
    },
    { path: "/orders-board", component: OrdersKanbanPage, label: "Orders board", icon: KanbanIcon },
    { path: "/team", component: TeamPage, label: "Team", icon: Users },
    {
      path: "/settings",
      component: SettingsPage,
      label: "Settings",
      icon: Settings,
      permission: "settings.edit",
    },
    { path: "/period-close", component: PeriodClosePage, label: "Period close", icon: Lock, permission: "periodClose.manage", when: (model) => model.features.periodClose === true },
    // Optional modules: the page and its link exist only when the module does.
    {
      path: "/support",
      component: SupportPage,
      label: "Inbox",
      icon: Inbox,
      when: crmInboxAvailable,
    },
    {
      path: "/support/connections",
      component: ConnectionsPage,
      label: "Connections",
      icon: Plug,
      permission: "crm.administer",
      when: crmInboxAvailable,
    },
    {
      path: "/catalogs/crm_conversations/:id",
      component: ConversationPage,
      view: false,
      when: crmInboxAvailable,
    },
    {
      path: "/support/contacts/:id",
      component: ContactPage,
      view: false,
      when: crmInboxAvailable,
    },
    // Pages that replace an entity's default screen.

    { path: "/registers/book_sales", component: SalesReportPage, view: false },
  ],

  // The first four destinations double as the phone's tab bar. The shell filters the
  // same tree for both layouts, including the optional inbox and admin-only links.
  navigation: [
    { items: ["/"] },
    { title: "Sales", icon: ShoppingCart, items: ["Orders", "Customers", "/orders-board", "/support"] },
    {
      title: "Bookstore",
      icon: BookOpen,
      items: [
        "Books",
        { entity: "Book Stock", label: "Inventory", icon: Package },
        "Stock Receipts",
        "Suppliers",
        {
          title: "Catalog",
          icon: Tags,
          items: ["Categories", { entity: "Book Prices", label: "Price history" }],
        },
      ],
    },
    {
      title: "Reports",
      icon: ChartColumn,
      items: [{ entity: "Book Sales", label: "Book sales", icon: ChartColumn }, "/ops"],
    },
    {
      title: "People",
      icon: Users,
      items: ["/team", "Schedule Events", { entity: "Employees", roles: ["ADMIN"] }],
    },
    { title: "System", icon: Settings, items: ["/settings", "/period-close", "/support/connections"] },
  ],
});
