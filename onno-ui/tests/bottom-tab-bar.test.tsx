import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BottomTabBar, ShellContext, type ShellContextValue } from "@/components/shell/mobile-shell";

beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const shell = (activePath: string, onAction = vi.fn()) => ({
  activePath, onAction, t: (key: string) => key === "shell.more" ? "More" : key,
  shell: { navigation: [{ title: "", items: [
    { label: "Overview", icon: "house", path: "/" }, { label: "Orders", icon: "list", path: "/documents/orders" }] }] },
}) as unknown as ShellContextValue;
const bar = (value: ShellContextValue) => <ShellContext.Provider value={value}><BottomTabBar compact={false} /></ShellContext.Provider>;

it("marks the open tab, and More for a page no tab leads to", () => {
  const { rerender } = render(bar(shell("/documents/orders")));
  expect(screen.getByRole("button", { name: "Orders" })).toHaveAttribute("aria-current", "page");
  rerender(bar(shell("/settings")));
  expect(screen.getByRole("button", { name: "Orders" })).not.toHaveAttribute("aria-current");
  expect(screen.getByRole("button", { name: "More" })).toHaveAttribute("aria-current", "true");
});

it("scrolls the open tab's page to the top, and opens another tab", () => {
  const onAction = vi.fn();
  render(<><div data-slide-page="orders"><div data-scroll-body="" /></div>{bar(shell("/documents/orders", onAction))}</>);
  const page = document.querySelector<HTMLElement>("[data-slide-page]")!;
  const body = document.querySelector<HTMLElement>("[data-scroll-body]")!;
  page.scrollTo = vi.fn() as never;
  body.scrollTo = vi.fn() as never;
  fireEvent.click(screen.getByRole("button", { name: "Orders" }));
  expect(onAction).not.toHaveBeenCalled();
  expect(page.scrollTo).toHaveBeenCalled();
  expect(body.scrollTo).toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Overview" }));
  expect(onAction).toHaveBeenCalledWith("/");
});
