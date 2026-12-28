import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ViewModel } from "@/lib/view-types";
import { RouteView } from "@/views/route-view";
import { findEntity, setModel } from "@/lib/model-store";
import { AppConfigProvider, type AppDefinition } from "@/lib/app-config";
import type { AppModel } from "@/lib/app-model";

// The surfaces' renderers are stubbed: these tests are about the page RouteView draws around them.
vi.mock("@/components/entities/record-form", () => ({
  // The form draws the thread itself, inside its sticky header's container.
  RecordForm: ({ form, comments }: { form: { id: string }; comments?: boolean }) => <div data-testid="form">
    {comments ? <div data-testid="comments">{form.id}</div> : null}
  </div>,
  formTitle: () => "Order",
}));
vi.mock("@/components/lists/entity-list", () => ({ EntityListView: () => <div data-testid="list" /> }));
vi.mock("@/components/lists/register-surface", () => ({ RegisterSurface: () => <div data-testid="register" /> }));

function model(comments: boolean): AppModel {
  return {
    user: { username: "u", displayName: "U", avatarUrl: "", roles: [], permissions: [], unrestricted: false },
    roles: [],
    features: { comments, notifications: false },
    entities: [{ kind: "documents", name: "orders", logicalName: "Orders", title: "Orders", context: "",
      route: "/documents/orders", canWrite: true }],
    informationRegisters: [],
    constants: [],
  };
}

const formView = (id: string | null, name = "orders"): ViewModel => ({
  form: { kind: "documents", name, id, meta: { name: "Orders", attributes: [] }, initial: {} },
});

function renderView(view: ViewModel, app: AppDefinition = {}) {
  return render(<AppConfigProvider app={app}><RouteView view={view} /></AppConfigProvider>);
}

afterEach(cleanup);

describe("RouteView", () => {
  it("renders each kind of default surface from its descriptor", () => {
    setModel(model(false));
    renderView({ list: { kind: "documents", name: "orders", columns: [] } });
    expect(screen.getByTestId("list")).toBeInTheDocument();
    cleanup();
    renderView({ register: { title: "Stock" } });
    expect(screen.getByTestId("register")).toBeInTheDocument();
  });

  it("shows a record's comments only when the entity's customization asks for them", () => {
    setModel(model(true));
    renderView(formView("o1"));
    expect(screen.getByTestId("form")).toBeInTheDocument();
    expect(screen.queryByTestId("comments")).not.toBeInTheDocument();
    cleanup();

    renderView(formView("o1"), { entities: { Orders: { comments: true } } });
    expect(screen.getByTestId("comments")).toHaveTextContent("o1");
    cleanup();

    // Not on a New form, and not when the comments module is off.
    renderView(formView(null), { entities: { Orders: { comments: true } } });
    expect(screen.queryByTestId("comments")).not.toBeInTheDocument();
    cleanup();
    setModel(model(false));
    renderView(formView("o1"), { entities: { Orders: { comments: true } } });
    expect(screen.queryByTestId("comments")).not.toBeInTheDocument();
  });

  it("resolves entity customizations across route letter-case variants (#247)", () => {
    const multi: AppModel = {
      ...model(true),
      entities: [
        { kind: "documents", name: "sales_orders", logicalName: "Sales Orders", title: "Sales Orders", context: "",
          route: "/documents/sales_orders", canWrite: true },
        { kind: "catalogs", name: "foo_bar", logicalName: "FooBar", title: "FooBar", context: "",
          route: "/catalogs/foo_bar", canWrite: true },
      ],
    };
    setModel(multi);
    for (const name of ["SALES_ORDERS", "SalesOrders"]) {
      const view: ViewModel = {
        form: { kind: "documents", name, id: "o1", meta: { name: "Sales Orders", attributes: [] }, initial: {} },
      };
      renderView(view, { entities: { "Sales Orders": { comments: true } } });
      expect(screen.getByTestId("comments")).toHaveTextContent("o1");
      cleanup();
      renderView(view, { entities: { "documents/sales_orders": { comments: true } } });
      expect(screen.getByTestId("comments")).toHaveTextContent("o1");
      cleanup();
    }
    expect(findEntity(multi, "documents/SALES_ORDERS")?.logicalName).toBe("Sales Orders");
    expect(findEntity(multi, "catalogs/SALES_ORDERS")).toBeUndefined();
    expect(findEntity(multi, "catalogs/FooBar", "documents")).toBeUndefined();
  });
});
