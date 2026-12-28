import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, act, screen, within } from "@testing-library/react";
import { BrandButton, DesktopNavigation, SidebarToggle, useSidebar, type ShellNavSection } from "@/components/shell/desktop-navigation";
import { NavigationProvider } from "@/components/shell/navigation";
import { AppConfigProvider } from "@/lib/app-config";

vi.mock("@/lib/icons", () => ({
  Icon: ({ name }: { name: string }) => <svg data-testid={`icon-${name}`} />,
}));

vi.mock("@/components/collaboration/nav-presence", () => ({
  NavPresenceIndicator: ({ path }: { path: string }) => <span data-testid={`presence-${path}`} />,
}));

const navigation: ShellNavSection[] = [
  {
    title: "Inbox",
    items: [
      { label: "Inbox", icon: "inbox", path: "/inbox" },
      { label: "Customers", icon: "users", path: "/catalogs/customers" },
    ],
  },
  { title: "Sales", items: [{ label: "Pipeline", icon: "columns-3", path: "/pipeline" }] },
  { items: [{ label: "Dashboard", icon: "house", path: "/" }] },
  { title: "Empty", items: [] },
];

const t = (key: string) =>
  ({
    "shell.menu": "Menu",
    "shell.collapseNavigation": "Collapse navigation",
    "shell.expandNavigation": "Expand navigation",
    "nav.dashboard": "Home",
  })[key] ?? key;

function view(activePath: string, onNavigate = vi.fn(), expanded = true) {
  return (
    <NavigationProvider activePath={activePath} mobile={false} onNavigate={onNavigate}>
      <DesktopNavigation header={<span>Brand</span>} footer={<span>Account</span>} navigation={navigation}
        activePath={activePath} expanded={expanded} t={t} />
    </NavigationProvider>
  );
}

describe("DesktopNavigation", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(cleanup);

  it("lists every section in one sidebar and navigates its links", () => {
    const onNavigate = vi.fn();
    render(view("/inbox", onNavigate));

    const menu = screen.getByRole("navigation", { name: "Menu" });
    expect(within(menu).getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Inbox", "Sales"]);
    expect(within(menu).getByRole("button", { name: "Pipeline" })).toBeVisible();
    fireEvent.click(within(menu).getByRole("button", { name: "Customers" }));
    expect(onNavigate).toHaveBeenLastCalledWith("/catalogs/customers");
    expect(screen.getByText("Brand")).toBeVisible();
    expect(screen.getByText("Account")).toBeVisible();
  });

  it("marks the link that owns the open route, and none once no tab is open", () => {
    const { rerender } = render(view("/pipeline/42"));
    expect(screen.getByRole("button", { name: "Pipeline" })).toHaveAttribute("aria-current", "page");
    rerender(view(""));
    expect(document.querySelector("[aria-current]")).toBeNull();
  });

  it("folds a section, remembers it, and unfolds it when its page opens", () => {
    const { unmount } = render(view("/inbox"));
    fireEvent.click(screen.getByRole("button", { name: "Sales" }));
    expect(screen.queryByRole("button", { name: "Pipeline" })).toBeNull();
    unmount();

    const again = render(view("/inbox"));
    expect(screen.getByRole("button", { name: "Sales" })).toHaveAttribute("aria-expanded", "false");
    again.rerender(view("/pipeline"));
    expect(screen.getByRole("button", { name: "Pipeline" })).toHaveAttribute("aria-current", "page");
  });

  it("opens a link in a new workspace tab on middle-click or Ctrl/Cmd-click", () => {
    const onNavigate = vi.fn();
    render(view("/inbox", onNavigate));
    const customers = screen.getByRole("button", { name: "Customers" });
    for (const open of [
      () => fireEvent.click(customers, { ctrlKey: true }),
      () => fireEvent.click(customers, { metaKey: true }),
      () => fireEvent(customers, new MouseEvent("auxclick", { bubbles: true, button: 1 })),
    ]) {
      onNavigate.mockClear();
      open();
      expect(onNavigate).toHaveBeenCalledWith("/catalogs/customers", { newWorkspaceTab: true });
    }
  });

  it("keeps a pinned section at the foot and a fixed one unfoldable", () => {
    render(
      <NavigationProvider activePath="/inbox" mobile={false} onNavigate={vi.fn()}>
        <DesktopNavigation header={null} footer={<span>Account</span>} activePath="/inbox" expanded t={t} navigation={[
          { items: [{ label: "Settings", path: "/settings" }], pinned: "bottom" },
          { ...navigation[0], collapsible: false },
        ]} />
      </NavigationProvider>
    );
    expect(within(screen.getByRole("navigation", { name: "Menu" })).queryByRole("button", { name: "Settings" })).toBeNull();
    expect(screen.getByText("Account").compareDocumentPosition(screen.getByRole("button", { name: "Settings" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(screen.getByRole("heading", { name: "Inbox" })).queryByRole("button")).toBeNull();
  });

  it("leaves nothing reachable while hidden", () => {
    const { rerender } = render(view("/inbox"));
    expect(screen.getByTestId("desktop-navigation")).toHaveStyle({ width: "240px" });
    rerender(view("/inbox", vi.fn(), false));
    expect(screen.getByTestId("desktop-navigation")).toHaveAttribute("inert");
    expect(screen.getByTestId("desktop-navigation")).toHaveStyle({ width: "8px" });
    // Mounted behind the closed surface: its scroll position and folds survive.
    expect(screen.getByText("Brand")).toBeInTheDocument();
  });

  it("remembers visibility under its own key: the retired rail's \"collapsed\" must not hide all navigation", () => {
    window.localStorage.setItem("onno.desktop-navigation.expanded", "false");
    const page = renderHook(() => useSidebar());
    const shell = renderHook(() => useSidebar());
    expect(page.result.current.expanded).toBe(true);
    act(() => page.result.current.toggle());
    // One state for the shell and whatever page or extension changes it.
    expect(shell.result.current.expanded).toBe(false);
    expect(window.localStorage.getItem("onno.sidebar.expanded")).toBe("false");
    act(() => shell.result.current.setExpanded(true));
    expect(page.result.current.expanded).toBe(true);
  });

  it("places the app's outlets between the links and the account", () => {
    render(
      <AppConfigProvider app={{ extensions: [
        { id: "app.plan", slot: "shell.navigation.footer", component: () => <p>Trial plan</p> },
        { id: "app.help", slot: "shell.navigation.actions", component: () => <button>Help</button> },
      ] }}>{view("/inbox")}</AppConfigProvider>
    );
    const order = [screen.getByRole("navigation", { name: "Menu" }), screen.getByText("Trial plan"), screen.getByText("Help"), screen.getByText("Account")];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});

describe("BrandButton and SidebarToggle", () => {
  afterEach(cleanup);

  it("falls back to the brand's initial when its mark cannot load, and can drop the frame", () => {
    const { rerender } = render(<BrandButton brand="Onno Desk" mark="/mark.svg" onClick={vi.fn()} t={t} />);
    const home = screen.getByRole("button", { name: "Onno Desk" });
    expect(home.querySelector("img")?.parentElement).toHaveClass("border");
    rerender(<BrandButton brand="Onno Desk" mark="/mark.svg" markFramed={false} onClick={vi.fn()} t={t} />);
    expect(home.querySelector("img")?.parentElement).not.toHaveClass("border");
    fireEvent.error(home.querySelector("img")!);
    expect(home.querySelector("img")).toBeNull();
    expect(home).toHaveTextContent("OOnno Desk");
  });

  it("names what the toggle will do", () => {
    render(<SidebarToggle expanded={false} onToggle={vi.fn()} t={t} />);
    expect(screen.getByRole("button", { name: "Expand navigation" })).toHaveAttribute("aria-expanded", "false");
  });
});
