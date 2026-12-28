import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useNavigate, type NavigateFunction } from "react-router";
import { AppShell, clearModelCache } from "@/views/app-shell";
import { DirtyFormsProvider, useFormDirty } from "@/lib/dirty-forms";
import { appModel, entity, mockModelFetch } from "./app-shell-fixtures";
import { stubScreenWidth } from "./viewport-fixtures";

vi.mock("@/lib/presence-store", () => ({
  usePanePresence: vi.fn(), useRecordViewers: () => [], useEntityViewers: () => [], useViewersById: () => new Map(),
}));
vi.mock("@/providers/auth-provider", () => ({ useAuth: () => ({ logout: vi.fn() }) }));
vi.mock("@/hooks/use-ui-events", () => ({ useUiEvents: vi.fn() }));
vi.mock("@/views/content-pane", () => ({
  ContentPane: ({ path }: { path: string }) => path.endsWith("/new") ? <Form path={path} /> : <p>Content for {path}</p>,
}));

function Form({ path }: { path: string }) {
  const form = useFormDirty(path);
  return <input aria-label="Name" onChange={form.mark} />;
}

let navigate: NavigateFunction;
function Navigator() { navigate = useNavigate(); return null; }

beforeEach(async () => {
  stubScreenWidth(400);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  mockModelFetch(appModel([entity("catalogs", "customers", { title: "Customers", context: "Sales" })]));
  window.history.replaceState(null, "", "/catalogs/customers");
  render(
    <MemoryRouter initialEntries={["/catalogs/customers"]}>
      <DirtyFormsProvider><AppShell /></DirtyFormsProvider>
      <Navigator />
    </MemoryRouter>,
  );
  await screen.findByText("Content for /catalogs/customers");
  act(() => { void navigate("/catalogs/customers/new"); });
  await screen.findByLabelText("Name");
});
afterEach(() => { cleanup(); clearModelCache(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("asks before a phone's system Back leaves a form with unsaved edits", async () => {
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Typed" } });
  act(() => { void navigate(-1); });

  await screen.findByRole("alertdialog");
  expect(screen.getByLabelText("Name")).toHaveValue("Typed");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByLabelText("Name")).toHaveValue("Typed");

  act(() => { void navigate(-1); });
  fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.getByText("Content for /catalogs/customers")).toBeInTheDocument());
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("goes back at once from an untouched form", async () => {
  act(() => { void navigate(-1); });
  await waitFor(() => expect(screen.getByText("Content for /catalogs/customers")).toBeInTheDocument());
  expect(screen.queryByRole("alertdialog")).toBeNull();
});
