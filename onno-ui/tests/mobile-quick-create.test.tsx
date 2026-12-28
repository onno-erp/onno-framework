import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { AppShell, clearModelCache } from "@/views/app-shell";
import { QuickCreateProvider, useQuickCreate, type QuickCreate } from "@/lib/quick-create";
import { appModel, entity, mockModelFetch } from "./app-shell-fixtures";
import { stubScreenWidth } from "./viewport-fixtures";

vi.mock("@/lib/presence-store", () => ({
  usePanePresence: vi.fn(), useRecordViewers: () => [], useEntityViewers: () => [], useViewersById: () => new Map(),
}));
vi.mock("@/providers/auth-provider", () => ({ useAuth: () => ({ logout: vi.fn() }) }));
vi.mock("@/hooks/use-ui-events", () => ({ useUiEvents: vi.fn() }));
vi.mock("@/views/content-pane", () => ({ ContentPane: ({ path }: { path: string }) => <p>Content for {path}</p> }));

let picker: QuickCreate;
function Picker() { picker = useQuickCreate(); return null; }

beforeEach(() => {
  stubScreenWidth(400);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  mockModelFetch(appModel([entity("catalogs", "customers", { title: "Customers", context: "Sales" })]));
});
afterEach(() => { cleanup(); clearModelCache(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("stops a picker waiting for a New form that a phone's Back abandoned", async () => {
  render(
    <QuickCreateProvider>
      <Picker />
      <MemoryRouter initialEntries={["/catalogs/customers/new"]}><AppShell /></MemoryRouter>
    </QuickCreateProvider>,
  );
  await screen.findByText("Content for /catalogs/customers/new");
  act(() => { picker.request("catalogs", "customers"); });
  fireEvent.click(await screen.findByRole("button", { name: "Back" }));
  await waitFor(() => expect(screen.getByText("Content for /catalogs/customers")).toBeInTheDocument());
  let taken = true;
  act(() => { taken = picker.consume("catalogs", "customers", "later"); });
  expect(taken).toBe(false);
});
