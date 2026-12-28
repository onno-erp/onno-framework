import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { shellBackend } from "../lib/shell-backend";

type Theme = "light" | "dark" | "system";

/** The theme actually on screen: the chosen one, or the OS preference while it is `system`. */
type ResolvedTheme = "light" | "dark";

interface ThemeCtx {
  theme: Theme;
  /**
   * The light/dark mode in effect. The only place the UI reads the OS colour scheme: it follows a
   * change of the OS preference while {@link theme} is `system`, so read it here rather than
   * querying `prefers-color-scheme` yourself.
   */
  resolvedTheme: ResolvedTheme;
  setTheme: (t: Theme) => void;
}

const ThemeContext = createContext<ThemeCtx>({
  theme: "system",
  resolvedTheme: "light",
  setTheme: () => {},
});

const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

function canMatchMedia() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function";
}

function subscribeSystemTheme(onChange: () => void) {
  if (!canMatchMedia()) return () => {};
  const list = window.matchMedia(DARK_SCHEME_QUERY);
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}

function systemTheme(): ResolvedTheme {
  return canMatchMedia() && window.matchMedia(DARK_SCHEME_QUERY).matches ? "dark" : "light";
}

const serverSystemTheme = (): ResolvedTheme => "light";

/** The saved choice; anything unknown (an edited or older value) falls back to the default, light. */
function storedTheme(value: string | null): Theme {
  return value === "light" || value === "dark" || value === "system" ? value : "light";
}

/**
 * `onno.ui.theme.*` as a stylesheet rule over the defaults of both modes. The brand palette is set inline
 * on the root, so it wins whichever response arrives first and uncovers these values when it is removed.
 */
function applyThemeVariables(vars: Record<string, string>) {
  document.querySelector("style[data-onno-theme]")?.remove();
  const style = document.createElement("style");
  style.dataset.onnoTheme = "";
  document.head.appendChild(style);
  const sheet = style.sheet;
  if (!sheet) return;
  sheet.insertRule(":root:root {}", 0);
  const rule = sheet.cssRules[0] as CSSStyleRule;
  Object.entries(vars).forEach(([key, value]) => rule.style.setProperty(`--${key}`, value));
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => storedTheme(localStorage.getItem("onno-ui-theme")));
  const system = useSyncExternalStore(subscribeSystemTheme, systemTheme, serverSystemTheme);
  const resolvedTheme: ResolvedTheme = theme === "system" ? system : theme;

  // Apply backend theme CSS variables on mount
  useEffect(() => {
    shellBackend().theme().then((vars) => {
      applyThemeVariables(vars);
    }).catch(() => {
      // Backend theme not configured — use CSS defaults
    });
  }, []);

  // Apply dark/light class
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove("light", "dark");
    root.classList.add(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    localStorage.setItem("onno-ui-theme", theme);
  }, [theme]);

  const value = useMemo(() => ({ theme, resolvedTheme, setTheme }), [theme, resolvedTheme]);
  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
