import { useEffect } from "react";
import { MOBILE_QUERY } from "../lib/viewport";

/**
 * Keeps `<meta name="theme-color">` — the browser's toolbar, or an installed app's title bar — the
 * colour of the surface it touches: the page on a phone, the canvas elsewhere. It reads the resolved
 * variables, so the theme, `onno.ui.theme.*` and a brand palette all count, whoever sets them.
 */
export function ThemeColor() {
  useEffect(() => {
    const root = document.documentElement;
    const update = () => {
      const phone = window.matchMedia?.(MOBILE_QUERY).matches ?? false;
      const color = getComputedStyle(root).getPropertyValue(phone ? "--background" : "--canvas").trim();
      if (!color) return;
      let meta = document.querySelector<HTMLMetaElement>("meta[name='theme-color']");
      if (!meta) {
        meta = document.createElement("meta");
        meta.name = "theme-color";
        document.head.append(meta);
      }
      const [h, s, l] = color.split(/\s+/);
      const value = `hsl(${h}, ${s}, ${l})`;
      if (meta.content !== value) meta.content = value;
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true });
    observer.observe(document.head, { childList: true });
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);
  return null;
}
