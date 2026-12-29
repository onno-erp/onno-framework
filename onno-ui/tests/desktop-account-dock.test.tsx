import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DesktopAccountDock } from "@/components/shell/desktop-account-dock";

const t = (key: string) => ({
  "shell.signedInAs": "Signed in as",
  "shell.accountMenu": "Account menu",
  "shell.appearance": "Appearance",
  "shell.theme": "Theme",
  "shell.themeLight": "Light",
  "shell.themeDark": "Dark",
  "shell.themeSystem": "System",
  "shell.signOut": "Sign out",
})[key] ?? key;

describe("DesktopAccountDock", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps identity primary and exposes compact shell actions", async () => {
    const onThemeToggle = vi.fn();
    const onSignOut = vi.fn();
    render(
      <DesktopAccountDock
        account={{ displayName: "Mara Ellis" }}
        theme="dark"
        onThemeChange={onThemeToggle}
        onSignOut={onSignOut}
        t={t}
      />
    );

    const trigger = screen.getByRole("button", { name: "Account menu" });
    expect(trigger).toHaveTextContent("MEMara Ellis");
    fireEvent.click(trigger);
    expect(screen.getByRole("menu", { name: "Account menu" })).toHaveAttribute("data-side", "top");
    expect(screen.getByRole("menuitemradio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    const lightTheme = screen.getByRole("menuitemradio", { name: "Light" });
    lightTheme.focus();
    fireEvent.click(lightTheme);
    await waitFor(() => expect(screen.getByRole("button", { name: "Account menu" })).toHaveFocus());
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    expect(onThemeToggle).toHaveBeenCalledWith("light");
    expect(onSignOut).toHaveBeenCalledOnce();
  });
});
