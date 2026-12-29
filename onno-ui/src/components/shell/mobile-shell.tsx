import { ExtensionSlot } from "../../lib/ui-extensions";
import { navigationLinks } from "../../lib/navigation-tree";
import { NavigationHost, DefaultNavigation, SCREEN_ICON } from "./navigation";
import { createContext, useContext } from "react";
import { Bell, LogOut, Moon, Sun } from "lucide-react";
import { Icon } from "../../lib/icons";
import { UnreadBadge, UnreadDot } from "../collaboration/notification-indicators";
import { initials } from "../../lib/initials";
import { cn } from "../../lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "../ui/avatar";
import { Button } from "../ui/button";
import { useSlidingPill } from "../../lib/use-sliding-pill";
import type { Translate } from "../../lib/messages";
import type { ShellData, ShellNavItem, ShellNavSection } from "../../lib/view-types";

/**
 * What the shell hands to its chrome components and to client-side shell pages (the mobile
 * `/menu` hub): the resolved shell, the current route, and the action dispatcher (`onno://` URLs
 * and app routes, the same handler surfaces use).
 */
export type ShellContextValue = {
  shell: ShellData | null;
  activePath: string;
  resolvedTheme: "light" | "dark";
  onAction: (url: string) => void;
  t: Translate;
};

export const ShellContext = createContext<ShellContextValue | null>(null);

export function useShell(): ShellContextValue {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error("useShell() outside the app shell");
  return ctx;
}

export function isNavItemActive(activePath: string, itemPath: string): boolean {
  const route = activePath.split("?")[0];
  if (itemPath === "/") return route === "/" || route === "";
  return route === itemPath || route.startsWith(itemPath + "/");
}

// A phone bottom bar fits only a handful of comfortable touch targets: the first few destinations
// (by their mobile order), then a "More" tab opening the /menu hub with everything else.
const MAX_PRIMARY_TABS = 4;

export function bottomBarItems(navigation: ShellNavSection[]): ShellNavItem[] {
  const seen = new Set<string>();
  return navigation
    .flatMap((section) => navigationLinks(section.items))
    .filter((item) => { if (seen.has(item.path)) return false; seen.add(item.path); return true; })
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (a.item.mobileOrder ?? Number.MAX_SAFE_INTEGER) - (b.item.mobileOrder ?? Number.MAX_SAFE_INTEGER)
      || a.index - b.index)
    .slice(0, MAX_PRIMARY_TABS)
    .map(({ item }) => item);
}

/** A tap on the tab that is already open returns its page, and the list in it, to the top. */
function scrollActivePageToTop() {
  const page = document.querySelector<HTMLElement>("[data-slide-page]:not([inert])");
  if (!page) return;
  const behavior = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  for (const node of [page, ...page.querySelectorAll<HTMLElement>("[data-scroll-body]")]) node.scrollTo?.({ top: 0, behavior });
}

/**
 * The floating bottom tab bar (phones and tablets): a translucent island the page scrolls behind.
 * {@code compact} (tablet) hugs its tabs in the middle of the screen; otherwise the tabs share the
 * width, each at least as wide as its label. A destination outside the bar belongs to More.
 */
export function BottomTabBar({ compact }: { compact: boolean }) {
  const { shell, activePath, onAction, t } = useShell();
  const items = bottomBarItems(shell?.navigation ?? []);
  const more: ShellNavItem = { label: t("shell.more"), mobileLabel: t("shell.more"), icon: "menu", path: "/menu" };
  const tabs = [...items, more];
  const current = tabs.find((item) => isNavItemActive(activePath, item.path)) ?? more;
  const { pillRef, optionRef } = useSlidingPill(current.path, tabs.length);
  return (
    <div data-bottom-bar="" className={cn(
      "mx-3 rounded-[26px] border border-border/70 bg-popover/80 p-1 shadow-raised backdrop-blur-xl backdrop-saturate-150",
      compact && "w-fit"
    )}>
      <div className="relative flex">
        <span ref={pillRef} aria-hidden="true" className="t-tabs-pill !top-0 !h-full rounded-[22px] bg-foreground/[0.07]" />
        {tabs.map((item) => {
          const active = item === current;
          return (
            <button
              key={item.path}
              ref={optionRef(item.path)}
              type="button"
              aria-label={item.label}
              aria-current={active ? (isNavItemActive(activePath, item.path) ? "page" : "true") : undefined}
              onClick={() => {
                if (activePath.split("?")[0] === item.path) scrollActivePageToTop();
                else onAction(item.path);
              }}
              // One weight for every label: a bolder one is wider, and the bar would shift as the pill glides.
              className={cn(
                "group/tab relative z-[1] flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-[22px] text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                compact ? "px-4" : "flex-auto px-1 max-[359px]:px-0 max-[359px]:text-[11px]",
                active ? "text-foreground" : "text-muted-foreground"
              )}
            >
              <span className="relative motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-active/tab:scale-90">
                <Icon name={item.icon || SCREEN_ICON} size={20} />
                {item.path === "/menu" ? (
                  <span className="absolute -right-1 -top-0.5 size-2"><UnreadDot /></span>
                ) : null}
              </span>
              <span className="max-w-full truncate">{item.mobileLabel || item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The mobile "More" hub at `/menu`: every destination grouped by section, the notifications row,
 * and the account block (theme, sign-out). A client-side page — registered as a
 * route override, so an app can replace it like any other route.
 */
export function MobileMenu() {
  const { shell, activePath, onAction, resolvedTheme, t } = useShell();
  const account = shell?.accountInfo;
  const row = "flex w-full items-center gap-3 px-4 py-3 text-left text-sm";
  return (
    <div className="flex flex-col gap-1.5 p-4">
      {/* The brand opens home, as it does in the sidebar: a home page need not be in the navigation. */}
      <h1 className="mb-1.5">
        <button type="button" aria-label={shell?.brand ? `${shell.brand} — ${t("error.home")}` : t("error.home")}
          className="flex min-h-11 max-w-full items-center rounded-control text-left text-2xl font-medium" onClick={() => onAction("onno://")}>
          {shell?.logo ? <img src={shell.logo} alt="" className="h-8 w-auto" />
            : <span className="truncate">{shell?.brand || t("shell.menu")}</span>}
        </button>
      </h1>
      {shell?.notifications ? (
        <div className="overflow-hidden rounded-card border border-border bg-card">
          <button type="button" className={row} onClick={() => onAction("onno://notifications")}>
            <Bell className="size-4 text-muted-foreground" />
            <span className="flex-1">{t("notifications.title")}</span>
            <span className="h-5 w-10"><UnreadBadge /></span>
          </button>
        </div>
      ) : null}
      <NavigationHost navigation={shell?.navigation ?? []} activePath={activePath} mobile={true} onNavigate={onAction}>
        <DefaultNavigation sections={shell?.navigation ?? []} />
      </NavigationHost>
      {account ? (
        <div className="mt-4 overflow-hidden rounded-card border border-border bg-card">
          <div className="flex items-center gap-3 px-4 py-3">
            <Avatar className="size-8">
              {account.avatarUrl ? <AvatarImage src={account.avatarUrl} alt="" /> : null}
              <AvatarFallback>{initials(account.displayName)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-muted-foreground">{t("shell.signedInAs")}</div>
              <div className="truncate text-sm">{account.displayName}</div>
            </div>
            <Button type="button" variant="ghost" size="icon" className="size-11 text-muted-foreground" tooltip={t("shell.theme")}
              onClick={() => onAction("onno://theme/toggle")}
            >
              {resolvedTheme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
            <Button type="button" variant="ghost" size="icon" className="size-11 text-muted-foreground" tooltip={t("shell.signOut")}
              onClick={() => onAction("onno://logout")}
            >
              <LogOut className="size-4" />
            </Button>
          </div>
          <ExtensionSlot name="shell.account.settings" context={{ surface: "account", permissions: {} }} />
        </div>
      ) : null}
    </div>
  );
}
