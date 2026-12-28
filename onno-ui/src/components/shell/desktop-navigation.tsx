import { useEffect, useMemo, useState, type ReactNode } from "react";
import { create } from "zustand";
import { PanelLeft } from "lucide-react";
import { ExtensionSlot } from "../../lib/ui-extensions";
import { cn } from "../../lib/utils";
import type { Translate } from "../../lib/messages";
import type { ShellNavSection } from "../../lib/view-types";
export type { ShellNavItem, ShellNavSection } from "../../lib/view-types";
import { ExpandSurface } from "../ui/expand-surface";
import { DefaultNavigation } from "./navigation";

// Not the retired rail's key: there "false" still left a rail to navigate with.
const STORAGE_KEY = "onno.sidebar.expanded";

type SidebarState = { expanded: boolean; setExpanded: (expanded: boolean) => void };

function readExpanded(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

const useSidebarStore = create<SidebarState>((set) => ({
  expanded: readExpanded(),
  setExpanded: (expanded) => {
    set({ expanded });
    try {
      window.localStorage.setItem(STORAGE_KEY, String(expanded));
    } catch {
      // Storage can be unavailable in privacy modes; the in-memory preference still works.
    }
  },
}));

/**
 * The desktop sidebar's visibility, for any page or extension: `const { expanded, toggle } = useSidebar()`.
 * A preference of this browser, not of the account.
 */
export function useSidebar(): SidebarState & { toggle: () => void } {
  const { expanded, setExpanded } = useSidebarStore();
  return { expanded, setExpanded, toggle: () => setExpanded(!expanded) };
}

/** Shows or hides the sidebar. The shell keeps one, at the window's top left corner, so it is in the same place either way. */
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
 * account. It is painted on the canvas, so only the content panel beside it reads as a surface. The
 * header leaves its start free for the shell's {@link SidebarToggle}.
 */
export function DesktopNavigation({ header, footer, navigation, activePath, expanded, t }: {
  header: ReactNode;
  footer: ReactNode;
  navigation: ShellNavSection[];
  activePath: string;
  expanded: boolean;
  t: Translate;
}) {
  const sections = useMemo(() => navigation.filter((section) => section.items.length > 0 || !!section.actions), [navigation]);
  const scrolling = sections.filter((section) => section.pinned !== "bottom");
  const pinned = sections.filter((section) => section.pinned === "bottom");
  return (
    <ExpandSurface open={expanded} size={240} closedSize={8} role="complementary" data-testid="desktop-navigation"
      data-expanded={expanded} className="h-full bg-sidebar [--resize-dur:240ms]">
      <div className="flex h-full flex-col">
        <div className="flex h-11 shrink-0 items-center pl-10 pr-2">{header}</div>
        <nav aria-label={t("shell.menu")} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 pb-3 pt-2">
          <DefaultNavigation sections={scrolling} />
        </nav>
        <div className="flex shrink-0 flex-col gap-1 p-2">
          {/* Contributions scroll before they push the menu or the account off a short screen; the padding is room for their focus rings. */}
          <div className="-m-1 flex max-h-[40dvh] flex-col gap-1 overflow-y-auto p-1 empty:hidden">
            <ExtensionSlot name="shell.navigation.footer" context={{ surface: "shell-navigation", route: activePath, permissions: {} }} />
            <ExtensionSlot name="shell.navigation.actions" context={{ surface: "shell-navigation", route: activePath, permissions: {} }} />
          </div>
          {footer}
          {pinned.length ? <nav aria-label={t("shell.menuPinned")}><DefaultNavigation sections={pinned} /></nav> : null}
        </div>
      </div>
    </ExpandSurface>
  );
}
