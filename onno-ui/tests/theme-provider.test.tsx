import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { ThemeProvider, useTheme } from "@/providers/theme-provider";
import { BrandingProvider, useBranding } from "@/providers/branding-provider";
import { LoginLayout } from "@/components/auth/sign-in";
import { api } from "@/lib/api";

/** Stubs the OS colour scheme; `set` flips it and fires `change` as the browser does. */
function stubColorScheme(initial: "light" | "dark") {
  let dark = initial === "dark";
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    get matches() { return query === "(prefers-color-scheme: dark)" && dark; },
    addEventListener: (_type: string, listener: () => void) => { if (query === "(prefers-color-scheme: dark)") listeners.add(listener); },
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }));
  return {
    set(next: "light" | "dark") {
      dark = next === "dark";
      act(() => listeners.forEach((listener) => listener()));
    },
    listenerCount: () => listeners.size,
  };
}

function Resolved() {
  return <output aria-label="Resolved theme">{useTheme().resolvedTheme}</output>;
}

const html = document.documentElement;

beforeEach(() => {
  vi.spyOn(api, "getTheme").mockResolvedValue({});
  vi.spyOn(api, "getBranding").mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  html.classList.remove("light", "dark");
  html.removeAttribute("style");
  document.querySelector("style[data-onno-theme]")?.remove();
});

describe("ThemeProvider", () => {
  it("follows the OS colour scheme while the theme is system", () => {
    localStorage.setItem("onno-ui-theme", "system");
    const scheme = stubColorScheme("light");
    render(<ThemeProvider><Resolved /></ThemeProvider>);
    expect(screen.getByLabelText("Resolved theme")).toHaveTextContent("light");
    expect(html).toHaveClass("light");

    scheme.set("dark");
    expect(screen.getByLabelText("Resolved theme")).toHaveTextContent("dark");
    expect(html).toHaveClass("dark");
    expect(html).not.toHaveClass("light");

    scheme.set("light");
    expect(screen.getByLabelText("Resolved theme")).toHaveTextContent("light");
    expect(html).toHaveClass("light");
  });

  it("keeps an explicit theme whatever the OS prefers", () => {
    localStorage.setItem("onno-ui-theme", "light");
    const scheme = stubColorScheme("light");
    render(<ThemeProvider><Resolved /></ThemeProvider>);
    scheme.set("dark");
    expect(screen.getByLabelText("Resolved theme")).toHaveTextContent("light");
    expect(html).toHaveClass("light");
  });

  it("stops listening to the OS once unmounted", () => {
    localStorage.setItem("onno-ui-theme", "system");
    const scheme = stubColorScheme("light");
    const { unmount } = render(<ThemeProvider><Resolved /></ThemeProvider>);
    expect(scheme.listenerCount()).toBeGreaterThan(0);
    unmount();
    expect(scheme.listenerCount()).toBe(0);
  });

  it.each(["blue", "SYSTEM", ""])("falls back to the light default for an unknown saved theme %j", (saved) => {
    localStorage.setItem("onno-ui-theme", saved);
    stubColorScheme("dark");
    render(<ThemeProvider><Resolved /></ThemeProvider>);
    expect(screen.getByLabelText("Resolved theme")).toHaveTextContent("light");
    expect(html).toHaveClass("light");
    expect(html.className).toBe("light");
  });

  it("opens light on a first visit, whatever the OS prefers", () => {
    stubColorScheme("dark");
    render(<ThemeProvider><Resolved /></ThemeProvider>);
    expect(screen.getByLabelText("Resolved theme")).toHaveTextContent("light");
    expect(html.className).toBe("light");
  });

  it("is light where media queries are unavailable", () => {
    localStorage.setItem("onno-ui-theme", "system");
    vi.stubGlobal("matchMedia", undefined);
    render(<ThemeProvider><Resolved /></ThemeProvider>);
    expect(screen.getByLabelText("Resolved theme")).toHaveTextContent("light");
  });
});

describe("theme consumers follow an OS change", () => {
  it("scopes Phase to the selected app and preserves the server identity and standard palette", async () => {
    vi.mocked(api.getBranding).mockResolvedValue({
      appName: "Acme", markUrl: "/mark.svg", palette: { light: { primary: "#2563EB" } },
    });
    function Brand() {
      const { appName, markUrl, palette } = useBranding();
      return <output>{[appName, markUrl, palette?.light?.primary, palette?.dark?.primary].join(" ")}</output>;
    }
    const { rerender, unmount } = render(<BrandingProvider><Brand /></BrandingProvider>);
    expect(await screen.findByText("Acme /mark.svg #2563EB")).toBeVisible();
    expect(html).not.toHaveAttribute("data-onno-flavor");
    rerender(<BrandingProvider flavor="phase"><Brand /></BrandingProvider>);
    expect(html).toHaveAttribute("data-onno-flavor", "phase");
    expect(screen.getByText("Acme /mark.svg #171916 #D5FF45")).toBeVisible();
    rerender(<BrandingProvider flavor="standard"><Brand /></BrandingProvider>);
    expect(html).not.toHaveAttribute("data-onno-flavor");
    expect(screen.getByText("Acme /mark.svg #2563EB")).toBeVisible();
    expect(html.style.getPropertyValue("--primary")).toBe("221 83% 53%");
    rerender(<BrandingProvider flavor="phase"><Brand /></BrandingProvider>);
    unmount();
    expect(html).not.toHaveAttribute("data-onno-flavor");
    expect(html.style.getPropertyValue("--primary")).toBe("");
  });

  it("re-tints the brand primary for the new mode and leaves the neutral hover alone", async () => {
    localStorage.setItem("onno-ui-theme", "system");
    vi.mocked(api.getBranding).mockResolvedValue({
      palette: { light: { primary: "#2563EB" }, dark: { primary: "#60A5FA" } },
    });
    const scheme = stubColorScheme("light");
    render(<ThemeProvider><BrandingProvider><Resolved /></BrandingProvider></ThemeProvider>);
    await waitFor(() => expect(html.style.getPropertyValue("--primary")).toBe("221 83% 53%"));

    scheme.set("dark");
    expect(html.style.getPropertyValue("--primary")).toBe("213 94% 68%");
    expect(html.style.getPropertyValue("--accent")).toBe("");
  });

  it.each([["theme", "branding"], ["branding", "theme"]])("lets the brand win and uncovers the theme's value when %s answers before %s", async (first) => {
    localStorage.setItem("onno-ui-theme", "system");
    const answers: Record<string, () => void> = {};
    vi.mocked(api.getTheme).mockReturnValue(new Promise((resolve) => { answers.theme = () => resolve({ primary: "10 20% 30%", "radius-card": "4px" }); }));
    vi.mocked(api.getBranding).mockReturnValue(new Promise((resolve) => {
      answers.branding = () => resolve({ palette: { light: { primary: "#2563EB", page: "#FAFAFA", surface: "#FFFFFF", border: "#EEEEEE" }, dark: { page: "#101010" } } });
    }));
    const scheme = stubColorScheme("light");
    render(<ThemeProvider><BrandingProvider><Resolved /></BrandingProvider></ThemeProvider>);
    await act(async () => answers[first]());
    await act(async () => answers[first === "theme" ? "branding" : "theme"]());
    // jsdom does not cascade custom properties from a sheet: inline (the brand) covers the theme's rule.
    const themeRule = () => document.querySelector<HTMLStyleElement>("style[data-onno-theme]")!.sheet!.cssRules[0] as CSSStyleRule;
    const shown = (name: string) => html.style.getPropertyValue(name) || themeRule().style.getPropertyValue(name);
    expect(shown("--primary")).toBe("221 83% 53%");
    expect(shown("--canvas")).toBe("0 0% 98%");
    expect(shown("--background")).toBe("0 0% 100%");
    expect(shown("--border")).toBe("0 0% 93%");
    expect(shown("--radius-card")).toBe("4px");

    scheme.set("dark");
    expect(shown("--primary")).toBe("10 20% 30%");
    expect(shown("--canvas")).toBe("0 0% 6%");
    expect(html.style.getPropertyValue("--background")).toBe("");
  });

  it.each([["#2563EB", "0 0% 100%"], ["#6366F1", "0 0% 100%"], ["#60A5FA", "230 10% 12%"], ["#F97316", "230 10% 12%"]])("writes on brand %s in the ink that reads", async (primary, ink) => {
    vi.mocked(api.getBranding).mockResolvedValue({ palette: { light: { primary } } });
    stubColorScheme("light");
    render(<ThemeProvider><BrandingProvider><Resolved /></BrandingProvider></ThemeProvider>);
    await waitFor(() => expect(html.style.getPropertyValue("--primary-foreground")).toBe(ink));
  });

  it("swaps the login logo for its dark variant", async () => {
    localStorage.setItem("onno-ui-theme", "system");
    vi.mocked(api.getBranding).mockResolvedValue({ appName: "Acme", logoUrl: "/light.svg", logoUrlDark: "/dark.svg" });
    const scheme = stubColorScheme("light");
    render(<ThemeProvider><BrandingProvider><LoginLayout>Sign in</LoginLayout></BrandingProvider></ThemeProvider>);
    expect(await screen.findByRole("img", { name: "Acme" })).toHaveAttribute("src", "/light.svg");

    scheme.set("dark");
    expect(screen.getByRole("img", { name: "Acme" })).toHaveAttribute("src", "/dark.svg");
  });
});
