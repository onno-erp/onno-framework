import { useEffect, useMemo, useState, type ReactNode } from "react";
import { PanelLeft } from "lucide-react";
import { ExtensionSlot } from "../../lib/ui-extensions";
import { cn } from "../../lib/utils";
import type { Translate } from "../../lib/messages";
import type { ShellNavSection } from "../../lib/view-types";
export type { ShellNavItem, ShellNavSection } from "../../lib/view-types";
import { DefaultNavigation } from "./navigation";

// Not the retired rail's key: there "false" still left a rail to navigate with.
const STORAGE_KEY = "onno.sidebar.expanded";

/** Whether the sidebar shows; a preference of this browser, not of the account. */
export function useSidebarExpanded(): [boolean, (expanded: boolean) => void] {
  const [expanded, setExpanded] = useState(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) !== "false";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(expanded));
    } catch {
      // Storage can be unavailable in privacy modes; the in-memory preference still works.
    }
  }, [expanded]);
  return [expanded, setExpanded];
}

/** The two toggles replace each other, so focus moves to the one that is now on screen. */
export function focusSidebarToggle() {
  requestAnimationFrame(() => {
    const toggles = document.querySelectorAll<HTMLElement>("[data-sidebar-toggle]");
    [...toggles].find((toggle) => !toggle.closest("[inert]"))?.focus({ preventScroll: true });
  });
}

/** Shows or hides the sidebar: in its header while open, at the start of the first tab strip while hidden. */
export function SidebarToggle({ expanded, onToggle, t }: { expanded: boolean; onToggle: () => void; t: Translate }) {
  const label = t(expanded ? "shell.collapseNavigation" : "shell.expandNavigation");
  return (
    <button
      type="button"
      data-sidebar-toggle=""
      onClick={onToggle}
      aria-label={label}
      aria-expanded={expanded}
      title={label}
      className="grid size-7 shrink-0 place-items-center rounded-field text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <PanelLeft className="size-4" aria-hidden="true" />
    </button>
  );
}

function brandInitial(brand: string): string {
  return brand.trim().charAt(0).toLocaleUpperCase() || "O";
}

/** The app's mark and name; opens its home screen. */
export function BrandButton({ brand = "", mark, markFramed = true, onClick, t }: {
  brand?: string;
  mark?: string;
  markFramed?: boolean;
  onClick: () => void;
  t: Translate;
}) {
  const [markFailed, setMarkFailed] = useState(false);
  useEffect(() => setMarkFailed(false), [mark]);
  const label = brand || t("nav.dashboard");
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-field px-1.5 text-left text-sm font-medium text-foreground outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className={cn("grid size-5 shrink-0 place-items-center overflow-hidden rounded-[5px] text-xs", (markFramed || !mark || markFailed) && "border border-border bg-card")}>
        {mark && !markFailed
          ? <img src={mark} alt="" className="size-full object-contain" onError={() => setMarkFailed(true)} />
          : brandInitial(brand)}
      </span>
      <span className="truncate">{brand || "onno"}</span>
    </button>
  );
}

/**
 * The desktop sidebar: the app's mark, every authored section in one scrolling column, then the
 * account. It is painted on the canvas, so only the content panel beside it reads as a surface.
 */
export function DesktopNavigation({ header, footer, navigation, activePath, expanded, onCollapse, t }: {
  header: ReactNode;
  footer: ReactNode;
  navigation: ShellNavSection[];
  activePath: string;
  expanded: boolean;
  onCollapse: () => void;
  t: Translate;
}) {
  const sections = useMemo(() => navigation.filter((section) => section.items.length > 0 || !!section.actions), [navigation]);
  return (
    <aside
      data-testid="desktop-navigation"
      data-expanded={expanded}
      inert={!expanded}
      aria-hidden={!expanded}
      className="t-resize h-full [--resize-dur:180ms] shrink-0 overflow-hidden bg-sidebar"
      style={{ width: expanded ? 240 : 0 }}
    >
      <div className="flex h-full w-60 flex-col">
        <div className="flex h-11 shrink-0 items-center gap-1 px-2">
          {header}
          <SidebarToggle expanded onToggle={onCollapse} t={t} />
        </div>
        <nav aria-label={t("shell.menu")} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 pb-3 pt-2">
          <DefaultNavigation sections={sections} />
        </nav>
        <div className="flex shrink-0 flex-col gap-1 p-2">
          {/* Contributions scroll before they push the menu or the account off a short screen; the padding is room for their focus rings. */}
          <div className="-m-1 flex max-h-[40dvh] flex-col gap-1 overflow-y-auto p-1 empty:hidden">
            <ExtensionSlot name="shell.navigation.footer" context={{ surface: "shell-navigation", route: activePath, permissions: {} }} />
            <ExtensionSlot name="shell.navigation.actions" context={{ surface: "shell-navigation", route: activePath, permissions: {} }} />
          </div>
          {footer}
        </div>
      </div>
    </aside>
  );
}
