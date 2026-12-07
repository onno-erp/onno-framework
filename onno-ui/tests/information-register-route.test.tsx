import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BrowserRouter } from "react-router";
import { AppShell, clearModelCache } from "@/views/app-shell";
import { appModel } from "./app-shell-fixtures";
import { openRoute } from "@/lib/navigation";
import type { ListDescriptor } from "@/components/lists/entity-list";
import type { ListRoute } from "@/lib/list-route";

vi.mock("@/lib/presence-store", () => ({ usePanePresence: vi.fn(), useRecordViewers: () => [], useEntityViewers: () => [], useViewersById: () => new Map() }));
vi.mock("@/providers/auth-provider", () => ({ useAuth: () => ({ logout: vi.fn() }) }));
vi.mock("@/providers/theme-provider", () => ({ useTheme: () => ({ theme: "light", resolvedTheme: "light", setTheme: vi.fn() }) }));
vi.mock("@/providers/branding-provider", () => ({ useBranding: () => ({ appName: "Books" }) }));
vi.mock("@/hooks/use-ui-events", () => ({ useUiEvents: vi.fn() }));
vi.mock("@/components/ui/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() } }));
vi.mock("@/components/lists/entity-list", () => ({
  EntityListView: ({ headerExtra, queryParams, route }: { headerExtra?: import("react").ReactNode; queryParams?: unknown; route?: ListRoute }) =>
    <div>{headerExtra}<output data-testid="slice-query">{JSON.stringify(queryParams ?? {})}</output>
      <button onClick={() => route?.change(`${route.path}&f.book=b7`, true)}>Set book filter</button>
    </div>,
}));

const base = "/information-registers/book_prices";
const slice = `${base}?mode=latest&at=2026-11-16&f.book=b7&sort=price&dir=asc`;
const list: ListDescriptor = { kind: "registers", name: "book_prices", title: "Book prices", columns: [], searchable: false,
  sort: { column: "_period", descending: true }, newUrl: null, canWrite: false, pageSize: 50 };
beforeEach(() => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
  const model = { ...appModel(), informationRegisters: [{ logicalName: "Book Prices", name: "book_prices", route: base, title: "Book prices", context: "Catalog", periodic: true }] };
  vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    const body = url.includes("/api/ui/model") ? model : { informationRegister: { periodic: true, list } };
    return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
  });
});
afterEach(() => { cleanup(); clearModelCache(); vi.restoreAllMocks(); window.history.replaceState(null, "", "/"); });

it("restores copied links, browser/tab history and keeps a neighboring workspace tab untouched", async () => {
  window.history.replaceState(null, "", slice);
  const mount = () => render(<BrowserRouter><AppShell /></BrowserRouter>);
  let view = mount();
  expect(await screen.findByLabelText("Date")).toHaveValue("2026-11-16");
  expect(screen.getByTestId("slice-query")).toHaveTextContent("2026-11-16T23:59:59.999999");
  const date = screen.getByLabelText("Date");
  date.focus();
  fireEvent.change(date, { target: { value: "2026-11-17" } });
  await waitFor(() => expect(new URLSearchParams(window.location.search).get("at")).toBe("2026-11-17"));
  expect(screen.getByLabelText("Date")).toBe(date);
  expect(date).toHaveFocus();
  expect(new URLSearchParams(window.location.search).get("f.book")).toBe("b7");
  expect(new URLSearchParams(window.location.search).get("sort")).toBe("price");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(screen.getByLabelText("Date")).toHaveValue("2026-11-16"));
  fireEvent.click(screen.getByRole("button", { name: "Forward" }));
  await waitFor(() => expect(screen.getByLabelText("Date")).toHaveValue("2026-11-17"));
  act(() => window.history.back());
  await waitFor(() => expect(screen.getByLabelText("Date")).toHaveValue("2026-11-16"));
  act(() => window.history.forward());
  await waitFor(() => expect(screen.getByLabelText("Date")).toHaveValue("2026-11-17"));
  // Remount from the browser URL, as on F5.
  view.unmount(); clearModelCache(); view = mount();
  expect(await screen.findByLabelText("Date")).toHaveValue("2026-11-17");
  act(() => openRoute("/reports", { newWorkspaceTab: true }));
  await waitFor(() => expect(document.querySelector('[data-tab="/reports"]')).not.toBeNull());
  fireEvent.click(within(document.querySelector<HTMLElement>('[data-tab^="/information-registers/"]')!).getByRole("button", { name: "Book prices" }));
  fireEvent.click(screen.getByText("History", { exact: true }));
  await waitFor(() => expect(new URLSearchParams(window.location.search).has("at")).toBe(false));
  expect(document.querySelector('[data-tab="/reports"]')).not.toBeNull();
  expect(screen.getByTestId("slice-query")).toHaveTextContent("{}");
  expect(new URLSearchParams(window.location.search).get("f.book")).toBe("b7");
  view.unmount();
});

it("keeps the active tab and browser URL in sync when History and Latest values are both open", async () => {
  window.history.replaceState(null, "", base);
  render(<BrowserRouter><AppShell /></BrowserRouter>);
  fireEvent.click(await screen.findByRole("button", { name: "Latest values" }));
  await screen.findByLabelText("Date");
  const latest = window.location.pathname + window.location.search;
  expect(new URLSearchParams(window.location.search).get("mode")).toBe("latest");

  act(() => openRoute(base, { newWorkspaceTab: true }));
  await waitFor(() => expect(window.location.search).toBe(""));
  const tabButton = (path: string) => within(document.querySelector<HTMLElement>(`[data-tab="${path}"]`)!)
    .getByRole("button", { name: "Book prices" });

  fireEvent.click(tabButton(latest));
  await screen.findByLabelText("Date");
  fireEvent.click(tabButton(base));
  await waitFor(() => {
    expect(window.location.pathname + window.location.search).toBe(base);
    expect(screen.getByRole("button", { name: "History" })).toHaveAttribute("aria-pressed", "true");
  });

  fireEvent.click(tabButton(latest));
  await screen.findByLabelText("Date");
  act(() => window.history.back());
  await waitFor(() => {
    expect(window.location.pathname + window.location.search).toBe(base);
    expect(screen.getByRole("button", { name: "History" })).toHaveAttribute("aria-pressed", "true");
  });
});

it("replaces a filter in the tab route without remounting or refetching the surface", async () => {
  window.history.replaceState(null, "", `${base}?mode=latest&at=2026-11-16`);
  render(<BrowserRouter><AppShell /></BrowserRouter>);
  const date = await screen.findByLabelText("Date");
  const descriptorReads = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/api/ui/view/")).length;
  const before = descriptorReads();
  fireEvent.click(screen.getByText("Set book filter"));
  await waitFor(() => expect(new URLSearchParams(window.location.search).get("f.book")).toBe("b7"));
  expect(screen.getByLabelText("Date")).toBe(date);
  expect(descriptorReads()).toBe(before);
  expect(document.querySelector('[data-tab*="f.book=b7"]')).not.toBeNull();
});
