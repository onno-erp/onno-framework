import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { AppDefinition } from "../lib/app-config";
import "./phase.css";
import { shellBackend } from "../lib/shell-backend";
import { useTheme } from "./theme-provider";
import type { BrandColors, Branding } from "../lib/types";

const BrandingContext = createContext<Branding>({});

const phasePalette: Branding["palette"] = {
  light: { primary: "#171916", page: "#F6F7F5", surface: "#FFFFFF", border: "#E4E6E2" },
  dark: { primary: "#D5FF45", page: "#101110", surface: "#171817", border: "#30322E" },
};

/**
 * Fetches the consumer's branding once on mount and applies the parts the React shell
 * owns: the document title (from {@code appName}), the favicon (from {@code faviconUrl}),
 * and the brand accent. The React shell (toolbars, inputs, buttons, list hovers, focus
 * rings) is styled from shadcn CSS variables — so without this
 * a focused input would still draw a neutral-black ring and primary buttons stay black even
 * when the brand is blue. We map the per-mode brand palette onto the relevant variables so
 * the whole chrome — not just the nav — carries the brand.
 *
 * {@code GET /api/branding} is the only place the server serves branding (public, so the login
 * screen can paint it before sign-in). {@link useBranding} hands it to the login screen, the home
 * page and the shell chrome, which picks the logo and mark for the active theme
 * ({@code shellBrand}). Fails silently — an unbranded app keeps the CSS defaults.
 */
export function BrandingProvider({ children, flavor }: { children: React.ReactNode; flavor?: AppDefinition["flavor"] }) {
  const [brand, setBranding] = useState<Branding>({});
  const branding = useMemo(() => flavor === "phase" ? { ...brand, palette: phasePalette } : brand, [brand, flavor]);
  const { resolvedTheme } = useTheme();

  useLayoutEffect(() => {
    if (flavor !== "phase") return;
    const root = document.documentElement;
    root.dataset.onnoFlavor = flavor;
    return () => { delete root.dataset.onnoFlavor; };
  }, [flavor]);

  useEffect(() => {
    shellBackend()
      .branding()
      .then((b) => {
        setBranding(b);
        if (b.appName) {
          document.title = b.appName;
        }
        if (b.faviconUrl) {
          applyFavicon(b.faviconUrl);
        }
      })
      .catch(() => {
        // No branding configured — keep the index.html defaults.
      });
  }, []);

  // Re-tint the shadcn variables for the active mode whenever the palette or theme changes.
  // The palette differs per mode (a darker/brighter primary), so this re-runs on theme flips —
  // including an OS preference change while the theme is "system", which the resolved theme follows.
  useEffect(() => {
    applyBrandVariables(branding.palette, resolvedTheme);
    return () => applyBrandVariables(undefined, resolvedTheme);
  }, [branding.palette, resolvedTheme]);

  return <BrandingContext.Provider value={branding}>{children}</BrandingContext.Provider>;
}

// Theme variables are HSL triplets consumed as `hsl(var(--x))`, so brand hexes are converted to
// "H S% L%". The brand colours what the user acts on: `--primary` (filled buttons, links, the
// selection wash) and `--ring` (focus, desaturated so it reads as a border, not a glow). Hover and
// the active navigation row or tab stay neutral. `page`, `surface` and `border` recolour the canvas,
// the content panel and the hairlines. A slot the brand leaves out keeps the theme's value
// (`onno.ui.theme.*`, a stylesheet rule these inline values cover).
const brandVariables = ["--primary", "--primary-foreground", "--ring", "--canvas", "--background", "--card", "--border"] as const;
type BrandVariable = (typeof brandVariables)[number];

function applyBrandVariables(palette: Branding["palette"], mode: "light" | "dark") {
  const root = document.documentElement;
  const colors: BrandColors | undefined = mode === "dark" ? palette?.dark : palette?.light;
  const triplet = (hex: string | undefined) => {
    const hsl = hex ? hexToHsl(hex) : null;
    return hsl ? `${hsl.h} ${hsl.s}% ${hsl.l}%` : undefined;
  };
  const primary = colors?.primary ? hexToHsl(colors.primary) : null;
  const surface = triplet(colors?.surface);
  const next: Partial<Record<BrandVariable, string>> = {
    "--primary": triplet(colors?.primary),
    "--primary-foreground": colors?.primary && primary ? inkOn(colors.primary) : undefined,
    "--ring": primary ? `${primary.h} ${Math.round(primary.s * 0.55)}% ${primary.l}%` : undefined,
    "--canvas": triplet(colors?.page),
    "--background": surface,
    "--card": surface,
    "--border": triplet(colors?.border),
  };
  for (const name of brandVariables) {
    const value = next[name];
    if (value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }
}

// White on a colour where that reads (4.5:1), else whichever of white and near-black contrasts more.
function inkOn(hex: string): string {
  const x = hex.trim().replace(/^#/, "");
  const full = x.length === 3 ? x.split("").map((c) => c + c).join("") : x;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const channel = parseInt(full.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const white = 1.05 / (luminance + 0.05);
  const dark = (luminance + 0.05) / (0.0124 + 0.05); // 230 10% 12%
  return white >= 4.5 || white >= dark ? "0 0% 100%" : "230 10% 12%";
}

// "#2563EB" → {h:217, s:83, l:53}. Returns null for an unparseable hex.
function hexToHsl(hex: string): { h: number; s: number; l: number } | null {
  let x = hex.trim().replace(/^#/, "");
  if (x.length === 3) x = x.split("").map((c) => c + c).join("");
  if (!/^[0-9a-f]{6}$/i.test(x)) return null;
  const r = parseInt(x.slice(0, 2), 16) / 255;
  const g = parseInt(x.slice(2, 4), 16) / 255;
  const b = parseInt(x.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

// Point every icon <link> at the configured favicon, creating one if the page has none.
function applyFavicon(href: string) {
  const links = document.querySelectorAll<HTMLLinkElement>("link[rel~='icon']");
  if (links.length === 0) {
    const link = document.createElement("link");
    link.rel = "icon";
    link.href = href;
    document.head.appendChild(link);
    return;
  }
  links.forEach((link) => {
    link.href = href;
    // Drop a type hint that may not match the new asset (e.g. svg → png).
    link.removeAttribute("type");
  });
}

export const useBranding = () => useContext(BrandingContext);
