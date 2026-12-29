import { navigationLinks } from "../lib/navigation-tree";
import { NavigationHost } from "../components/shell/navigation";
import type { IconSource } from "../lib/icons";
import { toastUndoable, useUndoShortcuts } from "../lib/undo";
import { undoTogether } from "../lib/undo-history";
import { isAppRoute, listenForNavigation } from "../lib/navigation";
import { closeIfHidden } from "../lib/hidden-record";
import { SidePanel, TWO_COLUMN_WIDTH } from "../lib/side-panel";
import { AgentComponents, AgentComponentScope } from "../lib/agent-tools";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { ArrowLeft, ArrowRight, Copy, ExternalLink, Link2, SquarePlus, Trash2, X, type LucideIcon } from "lucide-react";
import { toast } from "../components/ui/toast";
import { useAuth } from "../providers/auth-provider";
import { useTheme } from "../providers/theme-provider";
import { useBranding } from "../providers/branding-provider";
import { useMessages } from "../providers/messages-provider";
import type { Translate } from "../lib/messages";
import { api } from "../lib/api";
import { cn, copyToClipboard } from "../lib/utils";
import { stripBasePath, withBasePath } from "../lib/base-path";
import { useDirtyForms } from "../lib/dirty-forms";
import { useViewport, type Viewport } from "../lib/viewport";
import { useQuickCreate } from "../lib/quick-create";
import { MobileNavigationFrame } from "../components/shell/mobile-navigation-frame";
import { ContentPane, type ContentAction } from "./content-pane";
import {
  activeTab,
  changeTabRoute,
  closeOtherTabs,
  decodeSegment,
  followBrowserHistory,
  humanizeRouteToken,
  leaveSurface,
  navigateInTab,
  normalizeSizes,
  openInNewIsland,
  openInNewTab,
  openPathOf,
  recordBasePath,
  sameRecordTab,
  stripQuery,
  tabBack,
  tabForPath,
  tabForward,
  tabHistory,
  touchTab,
  type Pane,
  type Workspace,
  type WorkspaceTab,
} from "./workspace-navigation";
import { invalidateEntity } from "../lib/query";
import { ChromeButton } from "../components/shell/chrome-button";
import { SCREEN_ICON } from "../components/shell/navigation";
import { ENTITY_KIND_ICONS } from "../lib/app-model";
import { NEW_TAB_SHORTCUT, NewTabPalette } from "../components/shell/new-tab-palette";
import { newTabDestinations } from "../lib/new-tab-destinations";
import type { OpenPlacement } from "../lib/open-placement";
import { Icon } from "../lib/icons";
import { BottomTabBar, MobileMenu, ShellContext, type ShellContextValue } from "../components/shell/mobile-shell";
import { shellBrand, shellFromModel } from "../lib/app-model";
import { clearTabTitles, useTabTitles } from "../lib/tab-titles";
import { clearModel, useModelLoader } from "../lib/model-store";
import { matchRoute, route } from "../lib/routes";
import { ShellRoutes, useAppConfig, useNavigation } from "../lib/app-config";

// The mobile "More" hub is a client route like any other — an app can replace it.
// Routes the shell serves itself, next to the app's pages.
const SHELL_ROUTES = [route("/menu", () => <MobileMenu />, { clientOnly: true })];
import type { NavStyle, ShellData } from "../lib/view-types";
import { TabPresence } from "../components/collaboration/presence-surfaces";
import { usePanePresence } from "../lib/presence-store";
import { ExpandSurface } from "../components/ui/expand-surface";
import { NotificationTrigger } from "../components/collaboration/notification-center";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "../components/ui/context-menu";
import { useNotifications } from "../lib/notification-store";
import { isInteractiveLayerOpen, shortcutLabel, useGlobalKeybindings } from "../lib/keybindings";
import { useCommandFeedback } from "../lib/command-feedback";
import { Button } from "../components/ui/button";
import { DialogShell } from "../components/ui/dialog-shell";
import { BrandButton, DesktopNavigation, SidebarToggle, useSidebar } from "../components/shell/desktop-navigation";
import { downloadFile, hasUnsavedEdits } from "../lib/page-leave";
import { hasStoredDrafts } from "../lib/private-storage";
import { DesktopAccountDock } from "../components/shell/desktop-account-dock";

/**
 * The authenticated app. The chrome is built client-side from the business model
 * (`/api/ui/model`): navigation groups the readable entities by bounded context, unless the app
 * replaced it with `setNavigation`. Each route renders in a {@link ContentPane} — an app's own
 * React page (`registerRoute`) or the model's default surface. On desktop the content area is a
 * Rider-style set of islands: each island carries its own tab strip, tabs can be dragged onto
 * another island or onto an island's right edge to split into a new island, and the dividers
 * between islands resize them. `onno://` action URLs become navigation, theme toggle and sign-out.
 * A live SSE channel (/api/events) refetches whichever islands show the changed surface.
 */

const FINE_POINTER_QUERY = "(pointer: fine)";

function matchFinePointer(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia(FINE_POINTER_QUERY) ?? null;
}

function subscribeFinePointer(onChange: () => void) {
  const query = matchFinePointer();
  if (!query) return () => {};
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function hasFinePointer(): boolean {
  return matchFinePointer()?.matches ?? false;
}

/** Keep the desktop shell on scaled laptops with a mouse or trackpad at tablet widths. */
export function useShellLayout(): Viewport {
  const viewport = useViewport();
  const finePointer = useSyncExternalStore(subscribeFinePointer, hasFinePointer, () => false);
  return viewport === "tablet" && finePointer ? "desktop" : viewport;
}

export type { Pane, Workspace, WorkspaceTab } from "./workspace-navigation";

export type WorkspaceTabState = "command-target" | "pane-active" | "open";

/**
 * A tab may be visible in its island without owning global keyboard commands. Keeping this
 * classification explicit prevents pane focus from being collapsed into ordinary tab selection.
 */
export function workspaceTabState(active: boolean, focused: boolean): WorkspaceTabState {
  if (!active) return "open";
  return focused ? "command-target" : "pane-active";
}

// A pending confirmation shown in the in-app modal (replaces window.confirm), e.g.
// delete confirmations. onConfirm runs the action; the modal closes either way.
type ConfirmState = {
  title: string;
  message?: string;
  confirmLabel: string;
  danger?: boolean;
  /** Replaces the severity glyph above the title. */
  icon?: LucideIcon;
  onConfirm: () => void;
};

/** Drops the loaded model so the next mount refetches `/api/ui/model` (sign-out, tests). */
export function clearModelCache(): void {
  clearModel();
  clearTabTitles();
}

let paneSeq = 0;
function newPaneId(): string {
  paneSeq += 1;
  return `pane-${paneSeq}`;
}

// The tab's display title, resolved at render time (not stored) so it tracks the shell's
// title map — which loads async after the first tab is already open — and the active chrome
// language. Prefers the entity's localized title from {@code titles}; falls back to the
// humanized route token when the entity isn't in the nav (a directly-routed, unlisted entity)
// or the shell hasn't loaded yet. The new/duplicate verbs come from UiMessages so the
// whole tab localizes, not just the entity name. An open record or page names its own tab
// (`published`), except where the navigation already gives that exact path a label.
function titleForPath(
  pathname: string,
  titles: Record<string, string> | undefined,
  t: Translate,
  published: ReadonlyMap<string, string>
): string {
  const path = stripQuery(pathname || "/");
  if (path === "/") return titles?.["/"] ?? t("nav.dashboard");

  const [kind, name, detail, action] = path.split("/").filter(Boolean);
  const basePath = name ? `/${kind}/${name}` : `/${kind ?? ""}`;
  const own = titles?.[path] ? undefined : published.get(path);
  if (own) return own;
  const entity =
    titles?.[basePath] ?? (name ? humanizeRouteToken(name) : humanizeRouteToken(kind ?? "Page"));

  if (detail === "new") return t("tab.new", { entity });
  if (action === "duplicate") return t("tab.duplicate", { entity });
  if (detail) return `${entity} ${decodeSegment(detail).slice(0, 8)}`;
  return entity;
}

function iconForPath(pathname: string, icons: Record<string, IconSource> | undefined): IconSource {
  const path = stripQuery(pathname || "/");
  const [kind, name] = path.split("/").filter(Boolean);
  const basePath = name ? `/${kind}/${name}` : path;
  const authored = icons?.[basePath];
  if (authored) return authored;

  if (path === "/") return "house";
  if (kind === "catalogs" || kind === "documents" || kind === "registers") return ENTITY_KIND_ICONS[kind];
  if (kind === "settings") return "settings";
  return SCREEN_ICON;
}

// A catalog/document list route opened on a record: "/{kind}/{name}?focus={id}" (#410).
export function isFocusedListPath(path: string): boolean {
  const [pathname, search = ""] = path.split("?");
  const seg = pathname.split("/").filter(Boolean);
  return seg.length === 2 && (seg[0] === "catalogs" || seg[0] === "documents")
    && new URLSearchParams(search).has("focus");
}

// Where "Open in list" lands: the pane already showing that list (its tab is re-pointed at the
// focused route instead of opening a duplicate), else the first, main pane — the pane a navigation
// click opens into. The record's own pane stays as it is, so the record remains open beside its list.
export function workspaceWithFocusedList(ws: Workspace, path: string): Workspace {
  const base = stripQuery(path);
  const sameList = (tab: WorkspaceTab) => stripQuery(tab.path) === base;
  const target = ws.panes.find((p) => p.tabs.some(sameList)) ?? ws.panes[0];
  if (!target) return ws;
  const panes = ws.panes.map((p) => {
    if (p.id !== target.id) return p;
    const tabs = p.tabs.some(sameList)
      ? p.tabs.map((tab) => (sameList(tab) ? tabForPath(path) : tab))
      : [...p.tabs, tabForPath(path)];
    return { ...p, tabs, activePath: path };
  });
  return { ...ws, panes, focused: target.id };
}

// Turn a row's open url ("onno://{kind}/{name}/{id}") into the delete action url
// ("onno://delete/{kind}/{name}/{id}") handled by onCustomAction.
function rowDeleteUrl(rowUrl: string): string {
  return "onno://delete/" + rowUrl.slice("onno://".length);
}

// Turn a row's open url ("onno://{kind}/{name}/{id}") into its route path
// ("/{kind}/{name}/{id}") — the same path the URL bar shows when the row is open.
function rowOpenPath(rowUrl: string): string {
  return "/" + rowUrl.slice("onno://".length);
}

// The absolute, shareable URL for an in-app route path. The app uses real browser URLs, so
// origin + the base-path-prefixed path is a working deep link: pasted into a new tab it cold-loads
// straight onto that surface inside the router's basename. `path` is router-relative (no prefix);
// withBasePath adds the mount prefix (e.g. "/ui") so the link lands where the router expects it.
function shareableUrl(path: string): string {
  return window.location.origin + withBasePath(path);
}

function initialWorkspace(): Workspace {
  // Router-relative path (prefix stripped) so the first tab matches the useLocation pathname the
  // mirror effect compares against — otherwise a cold-loaded deep link would open a duplicate tab.
  const path = stripBasePath(window.location.pathname) + window.location.search;
  const id = newPaneId();
  return { panes: [{ id, tabs: [tabForPath(path)], activePath: path }], sizes: [1], focused: id };
}

// Drop the tab from whichever island holds it. If that empties the island, remove it
// (and its size weight), keeping at least one island alive. Returns the trimmed
// workspace; the caller re-points focus afterwards.
function detachTab(ws: Workspace, path: string): Workspace {
  const panes: Pane[] = [];
  const sizes: number[] = [];
  ws.panes.forEach((pane, i) => {
    if (!pane.tabs.some((t) => t.path === path)) {
      panes.push(pane);
      sizes.push(ws.sizes[i]);
      return;
    }
    const tabs = pane.tabs.filter((t) => t.path !== path);
    if (tabs.length === 0) return; // drop the island entirely
    const activePath =
      pane.activePath === path ? (tabs[tabs.length - 1]?.path ?? tabs[0].path) : pane.activePath;
    panes.push({ ...pane, tabs, activePath });
    sizes.push(ws.sizes[i]);
  });
  if (panes.length === 0) {
    // Was the only island and it would be empty — keep it on the dashboard.
    return initialWorkspace();
  }
  const focused = panes.some((p) => p.id === ws.focused) ? ws.focused : panes[panes.length - 1].id;
  return { panes, sizes: normalizeSizes(sizes), focused };
}

export function AppShell() {
  return (
    <ShellRoutes routes={SHELL_ROUTES}>
      <Shell />
    </ShellRoutes>
  );
}

function Shell() {
  const location = useLocation();
  const routePath = location.pathname + location.search;
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  const { logout } = useAuth();
  const { theme, resolvedTheme, setTheme } = useTheme();
  const branding = useBranding();
  const t = useMessages();
  const { openPanel: openNotificationPanel } = useNotifications();
  const dirtyForms = useDirtyForms();
  const shellLayout = useShellLayout();
  const [workspace, setWorkspace] = useState<Workspace>(initialWorkspace);
  const [agentComponents] = useState(() => new AgentComponents());
  const wsRef = useRef(workspace);
  wsRef.current = workspace;
  // Navigation updates go through here: the ref is advanced at once, so a close issued in the same
  // tick as an open (a form saved, then closed) sees the open instead of a stale workspace.
  const updateWorkspace = useCallback((change: (ws: Workspace) => Workspace) => {
    const next = change(wsRef.current);
    if (next === wsRef.current) return next;
    wsRef.current = next;
    setWorkspace(next);
    return next;
  }, []);
  const changeListRoute = useCallback((from: string, path: string, replace: boolean) => {
    const current = wsRef.current;
    const focused = current.panes.find(pane => pane.id === current.focused) ?? current.panes[0];
    const visible = focused?.activePath === from;
    updateWorkspace(ws => changeTabRoute(ws, from, path, replace));
    if (visible) navigate(path, { replace });
  }, [navigate, updateWorkspace]);
  // A single, always-mounted presence driver for the focused pane's route. Feeding it by prop (not a
  // per-pane mounted component) means closing/opening/Esc-ing panes only changes its `path` — the hook
  // never remounts, so the "this tab's own route" marker moves old→new without flashing through null
  // (the self-dot no longer blinks on rapid pane churn).
  usePanePresence(workspace.panes.find((p) => p.id === workspace.focused)?.activePath ?? "");
  const { expanded: sidebarExpanded, toggle: toggleSidebar } = useSidebar();
  const quickCreate = useQuickCreate();
  // Right-click menu for a list row: screen position + the row's onno:// open url.
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; url: string; writable: boolean } | null>(null);
  // Right-click menu for a workspace tab: screen position + the tab's route path.
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; path: string } | null>(null);
  // The island whose "+" palette (search a screen or a New form, open it as a new tab) is open.
  const [newTabPane, setNewTabPane] = useState<string | null>(null);
  // The in-app confirmation modal (delete, etc.); null when closed.
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  // Mirror the menu/modal open-state into refs so the window-level Delete-key handler can read
  // it without re-subscribing on every toggle.
  const rowMenuOpenRef = useRef(false);
  rowMenuOpenRef.current = rowMenu !== null;
  const confirmOpenRef = useRef(false);
  confirmOpenRef.current = confirm !== null;

  // The nav highlight follows the focused island's active tab (not the raw URL), so
  // it clears when that island is emptied and tracks focus between islands — all
  // without re-fetching the shell. The icon bridge gets the same value, so glyphs and
  // labels can't disagree about which item is active.

  // Mirror the URL into the focused island: ensure it has a tab for the route and
  // shows it. (Clicking a tab in another island focuses it and navigates here, so by
  // the time this runs the focused island already matches — a no-op.)
  // A URL change the workspace didn't make itself (the browser's Back / Forward, a deep link, a
  // plain router navigate) is applied like any navigation: the focused tab shows the route. The
  // browser's own Back / Forward step the focused tab's history when the route is its previous /
  // next surface (see followBrowserHistory).
  useEffect(() => {
    const ws = wsRef.current;
    const focused = ws.panes.find((p) => p.id === ws.focused) ?? ws.panes[0];
    // An island intentionally emptied (last tab closed → URL reset to "/") stays blank;
    // don't re-open a "/" tab for it. Real routes still open normally.
    if (routePath === "/" && focused.tabs.length === 0) return;
    if (focused.activePath === routePath && focused.tabs.some((t) => t.path === routePath)) return;
    // A phone shows one screen, so the system Back (a gesture there) would throw a form's unsaved edits
    // away where the desktop keeps its tab. Put the form's entry back and ask first.
    const held = focused.activePath;
    if (navigationType === "POP" && shellLayout !== "desktop" && held && dirtyForms.isDirty(held)) {
      navigate(held);
      setConfirm({
        title: t("confirm.discard.title"),
        message: t("confirm.discard.message"),
        confirmLabel: t("action.discard"),
        danger: true,
        onConfirm: () => {
          dirtyForms.clear(held);
          navigate(-1);
        },
      });
      return;
    }
    updateWorkspace((current) =>
      navigationType === "POP"
        ? followBrowserHistory(current, routePath, dirtyForms.isDirty)
        : navigateInTab(current, focused.id, routePath, dirtyForms.isDirty)
    );
  }, [routePath, navigationType, dirtyForms, updateWorkspace, shellLayout, navigate, t]);

  const model = useModelLoader();

  // The shell is derived on the client: navigation from the model (or the app's override), the
  // nav style from the shell layout. Re-derived when an app registers routes/navigation late.
  const { routes } = useAppConfig();
  const navigation = useNavigation(model);
  const shell = useMemo<ShellData | null>(() => {
    if (!model || !navigation) return null;
    const navStyle: NavStyle = shellLayout === "desktop" ? "sidebar" : "bottom_bar";
    return shellFromModel(model, shellBrand(branding, resolvedTheme), navStyle,
      matchRoute(routes, "/") != null, navigation);
  }, [model, branding, resolvedTheme, shellLayout, routes, navigation]);

  // Resolve a tab's localized display title from its path. Memoized on the shell's title map and
  // the translator so every open tab re-titles the moment the shell loads or the language changes.
  const publishedTitles = useTabTitles();
  const tabTitle = useCallback(
    (path: string) => titleForPath(path, shell?.titles, t, publishedTitles),
    [shell?.titles, t, publishedTitles]
  );
  const tabIcon = useCallback(
    (path: string) => iconForPath(path, shell?.icons),
    [shell?.icons]
  );

  // Set just before closeTab navigates a now-empty island to "/", so the landing effect below
  // skips the one auto-land that close would otherwise trigger. Without this, closing the last
  // tab of a dashboard-less app instantly reopens the home screen (Esc never appears to close it).
  const suppressLandingRef = useRef(false);

  // When the app has no dashboard, "/" isn't a real surface — the shell reports the path
  // to land on instead (the first nav item). Redirect there on load: drop the placeholder
  // "/" tab so no stray "Dashboard" tab lingers, and replace history so Back doesn't
  // return to the empty "/". An explicit "close the last tab" also routes to "/", but there the
  // user wants a blank island, not a re-land — suppressLandingRef distinguishes the two.
  useEffect(() => {
    const home = shell?.home;
    if (!home || home === "/" || location.pathname !== "/") return;
    if (suppressLandingRef.current) {
      suppressLandingRef.current = false;
      return;
    }
    setWorkspace((ws) => {
      const focused = ws.panes.find((p) => p.id === ws.focused) ?? ws.panes[0];
      const panes = ws.panes.map((p) => {
        if (p.id !== focused.id) return p;
        const kept = p.tabs.filter((t) => t.path !== "/");
        const tabs = kept.some((t) => t.path === home) ? kept : [...kept, tabForPath(home)];
        return { ...p, tabs, activePath: home };
      });
      return { ...ws, panes, focused: focused.id };
    });
    navigate(home, { replace: true });
  }, [shell, location.pathname, navigate]);

  // When the focused surface 404s — a stale post-login `from`, a role switch, or a deep link to a
  // route this profile can't reach — don't strand the user on a not-found card: drop the dead tab
  // and land on the shell's home (the first real nav item). Guarded so it only acts on the *active*
  // route and only when home is somewhere else, so it can't loop.
  const pendingNotFoundRef = useRef<string | null>(null);
  const landHome = useCallback((badPath: string, home: string) => {
    setWorkspace((ws) => {
      const focused = ws.panes.find((p) => p.id === ws.focused) ?? ws.panes[0];
      const panes = ws.panes.map((p) => {
        if (p.id !== focused.id) return p;
        const kept = p.tabs.filter((t) => t.path !== badPath);
        const tabs = kept.some((t) => t.path === home) ? kept : [...kept, tabForPath(home)];
        return { ...p, tabs, activePath: home };
      });
      return { ...ws, panes, focused: focused.id };
    });
    navigate(home, { replace: true });
  }, [navigate]);
  const handleContentNotFound = useCallback((badPath: string) => {
    if (badPath !== location.pathname) return;
    const home = shell?.home;
    // Shell not loaded yet (a cold post-login 404 can beat it) — remember the dead route and let
    // the effect below redirect once `home` arrives, so we never flash the not-found card.
    if (!home) {
      pendingNotFoundRef.current = badPath;
      return;
    }
    if (home === badPath) return;
    landHome(badPath, home);
  }, [shell, location.pathname, landHome]);
  useEffect(() => {
    const bad = pendingNotFoundRef.current;
    const home = shell?.home;
    if (bad && home && home !== bad && bad === location.pathname) {
      pendingNotFoundRef.current = null;
      landHome(bad, home);
    }
  }, [shell, location.pathname, landHome]);

  // Open a route in the focused island the way a browser window does: its active tab shows the
  // route and remembers the previous surface for Back. `newTab` opens it in a new tab instead (a
  // middle-click / Ctrl-click or "Open in new tab"). Doing the workspace update directly (not just
  // navigate) means it works even when the path equals the current URL — e.g. reopening the route
  // whose last tab was just closed, which leaves the URL unchanged so navigate() is a no-op.
  const openPath = useCallback(
    (path: string, newTab = false) => {
      const next = updateWorkspace((ws) => {
        const focused = ws.panes.find((p) => p.id === ws.focused) ?? ws.panes[0];
        return newTab
          ? openInNewTab(ws, focused.id, path, dirtyForms.isDirty)
          : navigateInTab(ws, focused.id, path, dirtyForms.isDirty);
      });
      // Always navigate — never guard on location.pathname. A handler that captured a stale
      // `location.pathname` (the landing route "/") would make the guard `path !== location.pathname`
      // wrongly skip navigating to the home page, leaving it unreachable from the nav. React Router no-ops a navigate to the current location.
      // A form with unsaved edits keeps its own path, prefill included.
      navigate(openPathOf(next, path) ?? path);
    },
    [navigate, updateWorkspace, dirtyForms]
  );

  // Open a route next to an island instead of in its active tab: as a new tab of that island, or in
  // a new island to its right. The explicit island wins over the usual list / record placement.
  const openBeside = useCallback(
    (paneId: string | null, path: string, placement: Exclude<OpenPlacement, "tab">) => {
      const next = updateWorkspace((ws) => {
        const pane = ws.panes.find((p) => p.id === (paneId ?? ws.focused)) ?? ws.panes[0];
        return placement === "new-island"
          ? openInNewIsland(ws, pane.id, path, newPaneId(), dirtyForms.isDirty)
          : openInNewTab(ws, pane.id, path, dirtyForms.isDirty);
      });
      navigate(openPathOf(next, path) ?? path);
    },
    [navigate, updateWorkspace, dirtyForms]
  );

  // The sidebar's dispatcher: a plain click navigates the focused tab, a middle- or Ctrl-click
  // opens a new tab, a Shift-click a new island beside the focused one.
  const navigateFromMenu = useCallback(
    (path: string, options?: { newWorkspaceTab?: boolean; newIsland?: boolean }) => {
      if (options?.newIsland) openBeside(null, path, "new-island");
      else openPath(path, options?.newWorkspaceTab === true);
    },
    [openPath, openBeside]
  );

  // Consumer widgets may mount their own React roots. React's synthetic
  // capture handlers on the outer pane therefore do not reliably observe interaction inside those
  // roots, even though the native event still crosses the pane in the DOM. Capture once at the
  // document boundary and resolve the owning pane from the composed path so every body interaction
  // (mouse, touch, or keyboard focus) transfers command focus consistently.
  useEffect(() => {
    const activateOwningPane = (event: Event) => {
      const path = event.composedPath();
      // Tab-strip controls already have precise activate/close/drag behavior; let those handlers
      // own the transition instead of briefly navigating to the pane's previously active tab.
      if (path.some((target) => target instanceof HTMLElement && target.hasAttribute("data-tab-strip"))) {
        return;
      }
      const paneElement = path.find(
        (target) => target instanceof HTMLElement && target.dataset.workspacePaneId
      ) as HTMLElement | undefined;
      const paneId = paneElement?.dataset.workspacePaneId;
      if (!paneId) return;
      const pane = wsRef.current.panes.find((candidate) => candidate.id === paneId);
      if (!pane) return;
      updateWorkspace((ws) => (ws.focused === paneId ? ws : { ...ws, focused: paneId }));
      if (pane.activePath && stripBasePath(window.location.pathname) + window.location.search !== pane.activePath) {
        navigate(pane.activePath);
      }
    };
    document.addEventListener("pointerdown", activateOwningPane, true);
    document.addEventListener("focusin", activateOwningPane, true);
    // Also supports accessibility/test environments whose semantic click does not synthesize a
    // preceding pointer or focus event.
    document.addEventListener("click", activateOwningPane, true);
    return () => {
      document.removeEventListener("pointerdown", activateOwningPane, true);
      document.removeEventListener("focusin", activateOwningPane, true);
      document.removeEventListener("click", activateOwningPane, true);
    };
  }, [navigate, updateWorkspace]);

  // Open a record beside the focused island, master-detail style — but cap auto-opened
  // columns at two so nested opens (a form, then "+ New" from a dropdown, then its edit…)
  // stay in the existing detail column instead of cramming the screen with ever more
  // panes. If it's already open anywhere, focus it; if a second column already exists, the
  // record replaces what its active tab shows (Back returns to it); otherwise spawn the detail
  // column to the right. `newTab` adds a tab to the detail column instead of replacing.
  const { width: sidePanel, onColumns, strip } = useContext(SidePanel);
  const columns = workspace.panes.length;
  useEffect(() => onColumns(columns), [onColumns, columns]);
  const openDetailRight = useCallback(
    (path: string, newTab = false) => {
      // Beside an open chat there is often room for one column only: the record takes the list's place.
      const maxAutoColumns = sidePanel && window.innerWidth - sidePanel < TWO_COLUMN_WIDTH ? 1 : 2;
      const next = updateWorkspace((ws) => {
        const holder = ws.panes.find((p) =>
          p.tabs.some((t) => t.path === path || sameRecordTab(t.path, path))
        );
        if (holder) return navigateInTab(ws, holder.id, path, dirtyForms.isDirty);
        const idx = Math.max(0, ws.panes.findIndex((p) => p.id === ws.focused));
        // Already at the column cap → reuse the rightmost pane (the detail column) rather than
        // splitting a new one.
        if (ws.panes.length >= maxAutoColumns) {
          const target = ws.panes[ws.panes.length - 1];
          return newTab
            ? openInNewTab(ws, target.id, path, dirtyForms.isDirty)
            : navigateInTab(ws, target.id, path, dirtyForms.isDirty);
        }
        const id = newPaneId();
        const panes = [
          ...ws.panes.slice(0, idx + 1),
          { id, tabs: [tabForPath(path)], activePath: path },
          ...ws.panes.slice(idx + 1),
        ];
        const sizes = [...ws.sizes];
        const share = sizes[idx] / 2;
        sizes[idx] = share;
        sizes.splice(idx + 1, 0, share);
        return { panes, sizes: normalizeSizes(sizes), focused: id };
      });
      const shown = openPathOf(next, path) ?? path;
      if (shown !== routePath) navigate(shown);
    },
    [routePath, navigate, updateWorkspace, dirtyForms, sidePanel]
  );

  // "Open in list" (#410): behaves like a navigation click on the list — see workspaceWithFocusedList.
  const openFocusedList = useCallback(
    (path: string) => {
      setWorkspace((ws) => workspaceWithFocusedList(ws, path));
      navigate(path);
    },
    [navigate]
  );

  // A surface finished its job (a form saved or cancelled, a record deleted): its tab returns to the
  // surface it came from, or closes when it has no history. Repoints focus to what remains and
  // follows it with the URL (replacing the history entry, so Back doesn't reopen the closed form).
  const closePath = useCallback(
    (surface: string) => {
      const ws = wsRef.current;
      const path = openPathOf(ws, surface) ?? surface;
      // Programmatic close (post-save, post-delete): the initiator owns the data outcome, so any
      // dirty flag is stale by definition — drop it rather than asking to discard.
      dirtyForms.clear(path);
      if (!ws.panes.some((p) => p.tabs.some((t) => t.path === path))) return;
      const next = updateWorkspace((current) => leaveSurface(current, path) ?? detachTab(current, path));
      const focused = next.panes.find((p) => p.id === next.focused) ?? next.panes[0];
      if (focused?.activePath && focused.activePath !== routePath) {
        navigate(focused.activePath, { replace: true });
      }
    },
    [routePath, navigate, updateWorkspace, dirtyForms]
  );

  // Copy the shareable deep link for a route path to the clipboard, with a toast. Used by the
  // row right-click menu (a list row's record) and the tab right-click menu (any open surface —
  // detail, list, page, dashboard, register), so every screen the app can show is shareable by URL.
  const copyLink = useCallback((path: string) => {
    void copyToClipboard(shareableUrl(path)).then((ok) =>
      ok ? toast.success(t("clipboard.linkCopied")) : toast.error(t("clipboard.linkFailed"))
    );
  }, [t]);

  // All navigation sources use the same pane placement and existing-tab reuse rules.
  const openSurfaceRef = useRef<((path: string, explicitMain?: boolean, newTab?: boolean) => void) | null>(null);
  const openSurface = useCallback((path: string, explicitMain = false, newTab = false) => {
    // "/" is the generic home intent, same as onno:// — dashboard-less personas (e.g. a manager)
    // have no "/" page and declare their first reachable surface as shell.home.
    if (path === "/") {
      openPath(shell?.home ?? "/", newTab);
      return;
    }
    if (isFocusedListPath(path)) {
      // "Open in list" (#410) from a record header: {kind}/{name}?focus={id}.
      openFocusedList(path);
      return;
    }
    // A form of this entity is already being filled in, and there is one tab for it: ask before another
    // prefill replaces what was typed. Without a prefill the open form is simply shown.
    const open = openPathOf(wsRef.current, path);
    if (open !== undefined && open !== path && path.includes("?") && dirtyForms.isDirty(open)) {
      setConfirm({
        title: t("confirm.discard.title"),
        message: t("confirm.discard.message"),
        confirmLabel: t("action.discard"),
        danger: true,
        onConfirm: () => {
          dirtyForms.clear(open);
          openSurfaceRef.current?.(path, explicitMain, newTab);
        },
      });
      return;
    }
    const base = recordBasePath(path);
    const inMain = explicitMain || (base != null
      && (shell?.mainRecordRoutes ?? []).includes(base.split("/").slice(0, 3).join("/")));
    // On the desktop islands layout, a record opens in its own island to the right;
    // elsewhere (single content pane) it just navigates.
    if (!inMain && shell?.navStyle === "sidebar" && recordBasePath(path)) {
      openDetailRight(path, newTab);
    } else {
      openPath(path, newTab);
    }
  }, [openPath, openDetailRight, openFocusedList, dirtyForms, t, shell?.home, shell?.navStyle, shell?.mainRecordRoutes]);
  openSurfaceRef.current = openSurface;

  const signOut = useCallback(() => {
    const leave = () => void logout().catch(() => toast.error(t("session.signOutFailed")));
    if (!hasUnsavedEdits() && !hasStoredDrafts()) {
      leave();
      return;
    }
    setConfirm({
      title: t("confirm.discard.title"),
      message: t("session.signOutUnsaved"),
      confirmLabel: t("action.discard"),
      danger: true,
      onConfirm: leave,
    });
  }, [logout, t]);

  const commandFeedback = useCommandFeedback();
  const onCustomAction = useCallback(
    (action: ContentAction) => {
      const url = action?.url;
      if (!url) return;
      const newTab = action.newTab === true;
      if (isAppRoute(url)) {
        openSurface(url, false, newTab);
        return;
      }
      if (!url.startsWith("onno://")) return;
      const rest = url.slice("onno://".length); // "logout" | "theme/toggle" | "documents/foo/id"
      if (rest === "logout") {
        signOut();
        return;
      }
      if (rest === "theme/toggle") {
        setTheme(resolvedTheme === "dark" ? "light" : "dark");
        return;
      }
      if (rest === "notifications") {
        // The mobile menu's Notifications row — opens the client-owned panel, no route change.
        openNotificationPanel();
        return;
      }
      if (rest === "") {
        // The logo and the home nav item emit the generic home intent. Resolve it through the
        // shell rather than assuming "/" is a real page: with no home page, shell.home is the
        // first reachable nav surface.
        openPath(shell?.home ?? "/");
        return;
      }
      if (rest.startsWith("download/")) {
        // download/{path} — a server endpoint that returns a file with Content-Disposition:
        // attachment, which the browser saves while the page stays put. Used by print/export actions, e.g. Print to Word.
        downloadFile("/" + rest.slice("download/".length));
        return;
      }
      if (rest.startsWith("open/")) {
        // open/{url} — view a stored file (a detail surface's file chip). An absolute http(s)
        // URL opens verbatim; an app-relative media path is re-rooted. New tab so the SPA stays put.
        const target = rest.slice("open/".length);
        const href = /^https?:\/\//i.test(target) ? target : "/" + target;
        window.open(href, "_blank", "noopener,noreferrer");
        return;
      }
      if (rest.startsWith("redirect/")) {
        // redirect/{url} — full-page navigation to an external URL (verbatim, query string and all),
        // e.g. an OAuth "Connect with X" consent screen that redirects back to our callback. Unlike
        // open/ this replaces the current page so the provider's round-trip lands back in the app.
        const target = rest.slice("redirect/".length);
        if (/^https?:\/\//i.test(target)) window.location.href = target;
        return;
      }
      if (rest.startsWith("delete/")) {
        // delete/{kind}/{name}/{id} — confirm in the in-app modal, DELETE via REST, then
        // back to the list (the SSE "deleted" event patches any other open list live).
        const [kind, name, id] = rest.slice("delete/".length).split("/");
        if (!name || !id) return;
        // After deleting, close the record pane and let the list refresh over SSE.
        const remove = (call: typeof api.deleteDocument) => undoTogether(async (undo) => {
          await call(name, id, { undo });
          toastUndoable(t("toast.deleted"), undo);
          closePath("/" + kind + "/" + name + "/" + id);
        }).catch((error) => commandFeedback.notifyError(error));
        if (kind === "documents") {
          setConfirm({
            title: t("confirm.delete.document.title"),
            message: t("confirm.delete.document.message"),
            confirmLabel: t("action.delete"),
            danger: true,
            icon: Trash2,
            onConfirm: () => remove(api.deleteDocument),
          });
        } else if (kind === "catalogs") {
          setConfirm({
            title: t("confirm.delete.item.title"),
            message: t("confirm.delete.item.message"),
            confirmLabel: t("action.delete"),
            danger: true,
            icon: Trash2,
            onConfirm: () => remove(api.deleteCatalogItem),
          });
        }
        return;
      }
      if (rest.startsWith("command/")) {
        // command/{kind}/{name}/{key}[/{id}] — an entity command (a record command with its id).
        // POST it (CSRF-aware; a failure is reported once) and apply the CommandResult.
        const [kind, name, key, id] = rest.slice("command/".length).split("/");
        if (!kind || !name || !key) return;
        // A URL-dispatched command has no React control to spin, so a loading toast gives feedback
        // while a slow/async handler runs.
        const loadingId = toast.loading(t("loading.working"));
        api
          .runCommand(kind, name, key, id)
          .then((result) => {
            toast.dismiss(loadingId);
            commandFeedback.applyResult(result, { refresh: () => invalidateEntity(`${kind}/${name}`, id ? [id] : undefined) });
          })
          .catch((error) => {
            toast.dismiss(loadingId);
            commandFeedback.notifyError(error);
          });
        return;
      }
      if (rest.startsWith("post/") || rest.startsWith("unpost/")) {
        // post/{name}/{id} or unpost/{name}/{id} — drive the document's posting state via
        // REST. Posting emits ("posted"/"unposted", document) + ("changed","register","*")
        // over SSE, so the detail surface and any open register refresh themselves; no
        // manual navigation needed. A failure (validation/balance, network) is reported once.
        const unpost = rest.startsWith("unpost/");
        const [name, id] = rest.slice((unpost ? "unpost/" : "post/").length).split("/");
        if (!name || !id) return;
        const op = unpost ? api.unpostDocument(name, id) : api.postDocument(name, id);
        op.then((answer) => {
          toast.success(t(unpost ? "toast.unposted" : "toast.posted"));
          closeIfHidden(answer, name, id);
        }).catch((error) => commandFeedback.notifyError(error));
        return;
      }
      const explicitMain = rest.startsWith("main/");
      openSurface("/" + (explicitMain ? rest.slice("main/".length) : rest), explicitMain, newTab);
    },
    [
      navigate,
      signOut,
      setTheme,
      resolvedTheme,
      openPath,
      openSurface,
      closePath,
      shell?.home,
      t,
      openNotificationPanel,
      commandFeedback,
    ]
  );

  // A stable dispatcher over the latest onCustomAction, for chrome that must not re-render on
  // every handler identity change.
  const onCustomActionRef = useRef(onCustomAction);
  onCustomActionRef.current = onCustomAction;
  const hoveredRowUrl = useCallback(() => {
    const el = document.querySelector("[data-onno-row]:hover") as HTMLElement | null;
    return el?.dataset.onnoRow;
  }, []);
  // Whether the hovered row's entity is writable by the viewer. Rows stamp
  // data-onno-row-writable="0" when the server said canWrite=false (see ListDescriptor.canWrite);
  // absent means writable (older servers) so behavior doesn't regress.
  const hoveredRowWritable = useCallback(() => {
    const el = document.querySelector("[data-onno-row]:hover") as HTMLElement | null;
    return el?.dataset.onnoRowWritable !== "0";
  }, []);
  const noActiveTextSelection = useCallback(() => {
    const selection = window.getSelection();
    return !selection || selection.isCollapsed || !selection.toString().trim();
  }, []);

  // Right-click on a list row (stamped with data-onno-row)
  // opens a small Open / Edit menu. One window-level listener serves every island; any
  // left-click / Esc / resize dismisses it.
  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      // The entity list owns its rows' menu (record commands, submenus, batch ops) and
      // preventDefaults the event — this DOM-sniffing fallback serves the remaining rows.
      if (e.defaultPrevented) return;
      // Yield to an active text selection: if the user highlighted a value and right-clicks,
      // let the browser's native Copy menu through instead of hijacking it with the row menu.
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.toString().trim()) return;
      const el = (e.target as HTMLElement)?.closest?.("[data-onno-row]") as HTMLElement | null;
      const url = el?.dataset.onnoRow;
      if (!url) return;
      e.preventDefault();
      setTabMenu(null);
      // writable mirrors hoveredRowWritable: "0" = the server denied write on this entity.
      setRowMenu({ x: e.clientX, y: e.clientY, url, writable: el?.dataset.onnoRowWritable !== "0" });
    };
    const close = () => {
      setRowMenu(null);
      setTabMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("contextmenu", onCtx);
    window.addEventListener("click", close);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("contextmenu", onCtx);
      window.removeEventListener("click", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const rowKeybindings = useMemo(
    () => [
      {
        key: "Enter",
        mod: true,
        run: () => {
          if (rowMenuOpenRef.current || confirmOpenRef.current) return;
          const url = hoveredRowUrl();
          if (url) onCustomAction({ url });
        },
      },
      {
        // The record route is the editable object form, so the edit shortcut opens it directly.
        key: "e",
        mod: true,
        run: () => {
          if (rowMenuOpenRef.current || confirmOpenRef.current) return;
          const url = hoveredRowUrl();
          if (url && hoveredRowWritable()) onCustomAction({ url });
        },
      },
      {
        key: "d",
        mod: true,
        shift: true,
        run: () => {
          if (rowMenuOpenRef.current || confirmOpenRef.current) return;
          const url = hoveredRowUrl();
          if (url && hoveredRowWritable()) onCustomAction({ url: `${url}/duplicate` });
        },
      },
      {
        key: "c",
        mod: true,
        shift: true,
        run: () => {
          if (rowMenuOpenRef.current || confirmOpenRef.current || !noActiveTextSelection()) return;
          const url = hoveredRowUrl();
          if (url) copyLink(rowOpenPath(url));
        },
      },
      {
        key: "Delete",
        run: () => {
          if (rowMenuOpenRef.current || confirmOpenRef.current) return;
          const url = hoveredRowUrl();
          if (url && hoveredRowWritable()) onCustomAction({ url: rowDeleteUrl(url) });
        },
      },
    ],
    [copyLink, hoveredRowUrl, hoveredRowWritable, noActiveTextSelection, onCustomAction]
  );
  useGlobalKeybindings(rowKeybindings);
  useUndoShortcuts();

  // Every openRoute / closeRoute in the app lands here: open an onno:// link or app route through
  // the action handler (open record, open catalog new-form, …), close a form pane after save/cancel.
  useEffect(
    () => listenForNavigation({
      open: (url, { newWorkspaceTab }) => onCustomAction({ url, newTab: newWorkspaceTab }),
      close: closePath,
    }),
    [onCustomAction, closePath],
  );

  // Esc dismisses the confirmation modal.
  useEffect(() => {
    if (!confirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConfirm(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirm]);

  // ----- island / tab operations -----

  // Show a tab: focus its island, make it active, and sync the URL.
  const activateTab = useCallback(
    (paneId: string, path: string) => {
      updateWorkspace((ws) => touchTab(ws, paneId, path));
      if (path !== routePath) navigate(path);
    },
    [routePath, navigate, updateWorkspace]
  );

  // Step an island's active tab through its own history (the strip's arrows, Alt+←/→, the mouse's
  // back/forward buttons). The URL entry is replaced, not pushed, so the browser history doesn't
  // grow with every step. A form with unsaved edits asks before it is left.
  const stepHistoryRef = useRef<((paneId: string | null, direction: "back" | "forward") => void) | null>(null);
  const stepHistory = useCallback(
    (paneId: string | null, direction: "back" | "forward") => {
      const ws = wsRef.current;
      const pane = ws.panes.find((p) => p.id === (paneId ?? ws.focused)) ?? ws.panes[0];
      if (!pane) return;
      const history = tabHistory(pane);
      if (direction === "back" ? !history.canBack : !history.canForward) return;
      const current = activeTab(pane);
      if (current && dirtyForms.isDirty(current.path)) {
        setConfirm({
          title: t("confirm.discard.title"),
          message: t("confirm.discard.message"),
          confirmLabel: t("action.discard"),
          danger: true,
          onConfirm: () => {
            dirtyForms.clear(current.path);
            stepHistoryRef.current?.(pane.id, direction);
          },
        });
        return;
      }
      const next = updateWorkspace((w) => (direction === "back" ? tabBack(w, pane.id) : tabForward(w, pane.id)));
      const target = next.panes.find((p) => p.id === pane.id)?.activePath;
      if (target && target !== current?.path) navigate(target, { replace: true });
    },
    [navigate, updateWorkspace, dirtyForms, t]
  );
  stepHistoryRef.current = stepHistory;

  // What an island's "+" palette offers: every navigation screen, then a New form per entity the
  // viewer may create — the entity the island shows first.
  const paletteDestinations = useMemo(() => {
    const pane = workspace.panes.find((p) => p.id === newTabPane);
    return newTabDestinations({
      navigation: shell?.navigation ?? [],
      entities: model?.entities ?? [],
      home: shell?.home ?? "/",
      homeLabel: tabTitle(shell?.home ?? "/"),
      homeIcon: tabIcon(shell?.home ?? "/"),
      titles: shell?.titles,
      icons: shell?.icons,
      currentEntityRoute: recordBasePath(pane?.activePath ?? "")?.split("/").slice(0, 3).join("/"),
    });
  }, [workspace.panes, newTabPane, shell, model, tabTitle, tabIcon]);
  const openTabPaths = useMemo(
    () => new Set(workspace.panes.flatMap((pane) => pane.tabs.map((tab) => stripQuery(tab.path)))),
    [workspace.panes]
  );

  // Alt+T opens the palette of the focused island (⌘T / Ctrl+T is the browser's own).
  const newTabKeybindings = useMemo(
    () => [{
      ...NEW_TAB_SHORTCUT,
      enabled: shellLayout === "desktop",
      run: () => {
        if (isInteractiveLayerOpen()) return;
        const ws = wsRef.current;
        setNewTabPane((ws.panes.find((p) => p.id === ws.focused) ?? ws.panes[0])?.id ?? null);
      },
    }],
    [shellLayout]
  );
  useGlobalKeybindings(newTabKeybindings);

  // "Close other tabs" in a tab's menu: keeps that tab and any tab with unsaved edits.
  const closeOthers = useCallback(
    (paneId: string, keep: string) => {
      updateWorkspace((ws) => closeOtherTabs(ws, paneId, keep, dirtyForms.isDirty));
      if (keep !== routePath) navigate(keep);
    },
    [routePath, navigate, updateWorkspace, dirtyForms]
  );

  // Self-reference so the discard-confirm can re-enter the (by then flag-cleared) close without
  // capturing a stale callback identity.
  const closeTabRef = useRef<((paneId: string, path: string) => void) | null>(null);
  const closeTab = useCallback(
    (paneId: string, path: string) => {
      // A form tab with unsaved edits doesn't close silently — confirm the discard first (the
      // form marks/clears its flag; save and Cancel clear it before they close, so only a stray
      // X / Esc / middle-click lands here). Confirming re-enters with the flag cleared.
      if (dirtyForms.isDirty(path)) {
        setConfirm({
          title: t("confirm.discard.title"),
          message: t("confirm.discard.message"),
          confirmLabel: t("action.discard"),
          danger: true,
          onConfirm: () => {
            dirtyForms.clear(path);
            closeTabRef.current?.(paneId, path);
          },
        });
        return;
      }
      const ws = wsRef.current;
      const pane = ws.panes.find((p) => p.id === paneId);
      if (!pane) return;
      // Closing the last tab of the only island leaves it blank (an empty island).
      // Reset the URL to the app root so it no longer points at the just-closed surface, and tell
      // the landing effect to leave it blank rather than re-landing the home path (which would make
      // the just-closed tab reappear instantly on dashboard-less apps).
      if (ws.panes.length === 1 && pane.tabs.length === 1) {
        setWorkspace({ panes: [{ ...pane, tabs: [], activePath: "" }], sizes: [1], focused: pane.id });
        if (routePath !== "/") {
          suppressLandingRef.current = true;
          navigate("/", { replace: true });
        }
        return;
      }
      const next = detachTab(ws, path);
      setWorkspace(next);
      // If we closed the active tab of the focused island, follow it to the new active.
      if (path === routePath) {
        const focused = next.panes.find((p) => p.id === next.focused) ?? next.panes[0];
        if (focused.activePath && focused.activePath !== routePath) {
          navigate(focused.activePath);
        }
      }
    },
    [routePath, navigate, t]
  );
  closeTabRef.current = closeTab;

  // ----- drag a tab between / out of islands -----

  const dragRef = useRef<{ path: string; fromPaneId: string } | null>(null);
  const [dropTarget, setDropTarget] = useState<{ paneId: string; mode: "left" | "into" | "right" } | null>(
    null
  );
  // The strip + slot a reorder/move would drop into, driving the live preview gap.
  const [tabDrop, setTabDrop] = useState<{ paneId: string; index: number } | null>(null);
  // The tab currently being dragged (reactive mirror of dragRef, for the preview).
  const [dragState, setDragState] = useState<{ path: string; fromPaneId: string } | null>(null);
  // Native HTML drag is still the reliable way to cross pane/portal boundaries, but its default
  // translucent screenshot looks detached from our live reorder preview. Keep one deliberate,
  // lifted drag image alive until dragend (Safari requires it to remain in the document).
  const tabDragImageRef = useRef<HTMLElement | null>(null);

  const clearTabDrag = useCallback(() => {
    tabDragImageRef.current?.remove();
    tabDragImageRef.current = null;
    dragRef.current = null;
    setDragState(null);
    setDropTarget(null);
    setTabDrop(null);
  }, []);

  // Move a dragged tab into an existing island (append + activate there).
  const moveTabInto = useCallback(
    (targetPaneId: string, path: string) => {
      const ws = wsRef.current;
      const target = ws.panes.find((p) => p.id === targetPaneId);
      if (!target) return;
      if (target.tabs.some((t) => t.path === path)) {
        activateTab(targetPaneId, path);
        return;
      }
      const detached = detachTab(ws, path);
      const tab = tabForPath(path);
      const panes = detached.panes.map((p) =>
        p.id === targetPaneId ? { ...p, tabs: [...p.tabs, tab], activePath: path } : p
      );
      setWorkspace({ panes, sizes: detached.sizes, focused: targetPaneId });
      if (path !== routePath) navigate(path);
    },
    [activateTab, routePath, navigate]
  );

  // Split: drop the dragged tab to the right of an island as a brand-new island.
  const splitRight = useCallback(
    (afterPaneId: string, path: string) => {
      const ws = wsRef.current;
      const source = ws.panes.find((p) => p.tabs.some((t) => t.path === path));
      // Splitting a single-tab island off itself is a no-op — nothing to split.
      if (source && source.id === afterPaneId && source.tabs.length === 1) {
        activateTab(afterPaneId, path);
        return;
      }
      const detached = detachTab(ws, path);
      const idx = detached.panes.findIndex((p) => p.id === afterPaneId);
      if (idx < 0) {
        moveTabInto(detached.panes[0].id, path);
        return;
      }
      const id = newPaneId();
      const tab = tabForPath(path);
      const panes = [
        ...detached.panes.slice(0, idx + 1),
        { id, tabs: [tab], activePath: path },
        ...detached.panes.slice(idx + 1),
      ];
      // Give the new island half of its left neighbour's weight, then renormalise.
      const sizes = [...detached.sizes];
      const share = sizes[idx] / 2;
      sizes[idx] = share;
      sizes.splice(idx + 1, 0, share);
      setWorkspace({ panes, sizes: normalizeSizes(sizes), focused: id });
      if (path !== routePath) navigate(path);
    },
    [activateTab, moveTabInto, routePath, navigate]
  );

  // Split: drop the dragged tab to the left of an island as a brand-new island inserted
  // before it (dropping on the leftmost island's left edge pins the tab to the far left).
  const splitLeft = useCallback(
    (beforePaneId: string, path: string) => {
      const ws = wsRef.current;
      const source = ws.panes.find((p) => p.tabs.some((t) => t.path === path));
      if (source && source.id === beforePaneId && source.tabs.length === 1) {
        activateTab(beforePaneId, path);
        return;
      }
      const detached = detachTab(ws, path);
      const idx = detached.panes.findIndex((p) => p.id === beforePaneId);
      if (idx < 0) {
        moveTabInto(detached.panes[0].id, path);
        return;
      }
      const id = newPaneId();
      const tab = tabForPath(path);
      const panes = [
        ...detached.panes.slice(0, idx),
        { id, tabs: [tab], activePath: path },
        ...detached.panes.slice(idx),
      ];
      // Split the target's weight with the new island inserted before it.
      const sizes = [...detached.sizes];
      const share = sizes[idx] / 2;
      sizes[idx] = share;
      sizes.splice(idx, 0, share);
      setWorkspace({ panes, sizes: normalizeSizes(sizes), focused: id });
      if (path !== routePath) navigate(path);
    },
    [activateTab, moveTabInto, routePath, navigate]
  );

  // Reorder within an island, or move a tab into one at a precise slot — the tab
  // strip's drop. {@code slot} is the insertion index among the target's tabs with
  // the dragged tab excluded (so it matches the live preview order exactly).
  const dropOnStrip = useCallback(
    (targetPaneId: string, slot: number) => {
      const drag = dragRef.current;
      if (!drag) return;
      const { path, fromPaneId } = drag;
      if (fromPaneId === targetPaneId) {
        setWorkspace((ws) => ({
          ...ws,
          focused: targetPaneId,
          panes: ws.panes.map((p) => {
            if (p.id !== targetPaneId) return p;
            const dragged = p.tabs.find((t) => t.path === path);
            if (!dragged) return p;
            const others = p.tabs.filter((t) => t.path !== path);
            const at = Math.max(0, Math.min(others.length, slot));
            return { ...p, tabs: [...others.slice(0, at), dragged, ...others.slice(at)] };
          }),
        }));
        return;
      }
      const ws = wsRef.current;
      const detached = detachTab(ws, path);
      const tab = tabForPath(path);
      const panes = detached.panes.map((p) => {
        if (p.id !== targetPaneId) return p;
        const at = Math.max(0, Math.min(p.tabs.length, slot));
        return { ...p, tabs: [...p.tabs.slice(0, at), tab, ...p.tabs.slice(at)], activePath: path };
      });
      setWorkspace({ panes, sizes: detached.sizes, focused: targetPaneId });
      if (path !== routePath) navigate(path);
    },
    [routePath, navigate]
  );

  const onTabDragStart = useCallback((paneId: string, path: string, e: React.DragEvent) => {
    activateTab(paneId, path);
    dragRef.current = { path, fromPaneId: paneId };
    setDragState({ path, fromPaneId: paneId });
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", path);

    tabDragImageRef.current?.remove();
    const source = e.currentTarget as HTMLElement;
    const rect = source.getBoundingClientRect();
    const image = source.cloneNode(true) as HTMLElement;
    image.removeAttribute("data-tab");
    image.removeAttribute("data-flip");
    image.removeAttribute("draggable");
    image.removeAttribute("title");
    image.classList.remove("onno-workspace-tab--dragging");
    image.classList.add("onno-workspace-tab-drag-image");
    image.style.width = `${rect.width}px`;
    image.style.background =
      source.style.background && source.style.background !== "transparent"
        ? source.style.background
        : "hsl(var(--accent))";
    image.style.color = getComputedStyle(source).color;
    image.setAttribute("aria-hidden", "true");
    document.body.appendChild(image);
    tabDragImageRef.current = image;

    // Preserve the exact point the user grabbed instead of snapping the pointer to the preview's
    // corner. A small clamp keeps browser rounding from placing the hot spot outside the image.
    const offsetX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const offsetY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    e.dataTransfer.setDragImage(image, offsetX, offsetY);
  }, [activateTab]);

  const onTabDragEnd = useCallback(() => {
    clearTabDrag();
  }, [clearTabDrag]);

  useEffect(
    () => () => {
      tabDragImageRef.current?.remove();
      tabDragImageRef.current = null;
    },
    []
  );

  // Insertion slot in a strip for the cursor x: the count of tabs (excluding the one
  // being dragged) whose midpoint sits left of the cursor. Excluding the dragged tab
  // keeps the slot stable even as the live preview shuffles tabs around it.
  const stripInsertIndex = (strip: HTMLElement, clientX: number, draggedPath?: string): number => {
    const tabsEls = [...strip.querySelectorAll<HTMLElement>("[data-tab]")].filter(
      (el) => el.dataset.tab !== draggedPath
    );
    let idx = tabsEls.length;
    for (let i = 0; i < tabsEls.length; i++) {
      const r = tabsEls[i].getBoundingClientRect();
      if (clientX < r.left + r.width / 2) {
        idx = i;
        break;
      }
    }
    return idx;
  };

  // Where over an island the cursor is: the left edge splits a new island before it, the
  // right edge splits one after it, the middle moves the tab into it. Computed from
  // geometry on the spot so it never lags drop state.
  const dropModeAt = (clientX: number, rect: DOMRect): "left" | "into" | "right" => {
    const edge = Math.min(120, rect.width * 0.33);
    if (clientX < rect.left + edge) return "left";
    if (clientX > rect.right - edge) return "right";
    return "into";
  };

  const onDrop = useCallback(
    (paneId: string, mode: "left" | "into" | "right") => {
      const drag = dragRef.current;
      clearTabDrag();
      if (!drag) return;
      if (mode === "right") splitRight(paneId, drag.path);
      else if (mode === "left") splitLeft(paneId, drag.path);
      else moveTabInto(paneId, drag.path);
    },
    [clearTabDrag, moveTabInto, splitRight, splitLeft]
  );

  useEffect(() => {
    const clearIfDragging = () => {
      if (dragRef.current || dragState) clearTabDrag();
    };
    const clearAfterNativeDrop = () => window.setTimeout(clearIfDragging, 0);
    const clearAfterPointerRelease = () => window.setTimeout(clearIfDragging, 0);
    const clearOnEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (!dragRef.current && !dragState)) return;
      e.preventDefault();
      clearTabDrag();
    };
    const clearOnVisibilityChange = () => {
      if (document.visibilityState === "hidden") clearIfDragging();
    };

    window.addEventListener("dragend", clearIfDragging);
    window.addEventListener("drop", clearAfterNativeDrop);
    window.addEventListener("pointerup", clearAfterPointerRelease);
    window.addEventListener("blur", clearIfDragging);
    window.addEventListener("keydown", clearOnEscape);
    document.addEventListener("visibilitychange", clearOnVisibilityChange);
    return () => {
      window.removeEventListener("dragend", clearIfDragging);
      window.removeEventListener("drop", clearAfterNativeDrop);
      window.removeEventListener("pointerup", clearAfterPointerRelease);
      window.removeEventListener("blur", clearIfDragging);
      window.removeEventListener("keydown", clearOnEscape);
      document.removeEventListener("visibilitychange", clearOnVisibilityChange);
    };
  }, [clearTabDrag, dragState]);

  // Esc closes the focused island's active tab. Higher interactive layers and components that
  // deliberately consume Escape prevent the event first; a plain form control does not.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key !== "Escape" || shellLayout !== "desktop") return;
      if (dragRef.current || dragState) return;
      if (isInteractiveLayerOpen()) return;
      const ws = wsRef.current;
      const focused = ws.panes.find((p) => p.id === ws.focused);
      if (focused?.activePath) closeTab(focused.id, focused.activePath);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeTab, dragState, shellLayout]);

  // Alt+←/→ and the mouse's back/forward buttons step the focused tab's history instead of the
  // browser's, so they agree with the arrows on the tab strip. Alt+arrows inside a text field keep
  // their editing meaning (word navigation on macOS).
  useEffect(() => {
    if (shellLayout !== "desktop") return;
    const editable = (target: EventTarget | null) =>
      target instanceof HTMLElement
      && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (editable(e.target) || isInteractiveLayerOpen()) return;
      e.preventDefault();
      stepHistory(null, e.key === "ArrowLeft" ? "back" : "forward");
    };
    // Buttons 3 and 4 are the mouse's back and forward. The browser navigates on their release,
    // so both halves of the click are claimed.
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (e.type === "mouseup") stepHistory(null, e.button === 3 ? "back" : "forward");
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onMouse);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onMouse);
      window.removeEventListener("mouseup", onMouse);
    };
  }, [stepHistory, shellLayout]);

  // ----- resize between islands -----

  const containerRef = useRef<HTMLDivElement | null>(null);

  // FLIP: when the tab order shifts (live drag preview, or a committed reorder), slide
  // each tab from its old x to its new one instead of snapping. We record every tab's
  // position after each render and animate the delta on the next.
  const flipRects = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const prev = flipRects.current;
    const next = new Map<string, number>();
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const el of container.querySelectorAll<HTMLElement>("[data-flip]")) {
      const key = el.dataset.flip!;
      // offsetLeft, not getBoundingClientRect: the layout position, immune to the
      // tab's own in-flight transform and to the strip's scroll. Measuring the
      // visual box instead would record a mid-slide tab's interpolated position as
      // the baseline, so the next delta — and the animation back — would be wrong.
      const left = el.offsetLeft;
      next.set(key, left);
      if (reduceMotion) {
        el.style.transition = "none";
        el.style.transform = "";
        continue;
      }
      // Don't fight the pointer: leave the tab being dragged alone.
      if (dragState && key.endsWith(":" + dragState.path)) continue;
      const old = prev.get(key);
      const dx = old != null ? old - left : 0;
      if (Math.abs(dx) > 0.5) {
        el.style.transition = "none";
        el.style.transform = `translateX(${dx}px)`;
        // Play: next frame, release to the real position with a transition. A stale
        // frame from an earlier render is harmless — every play does the same thing.
        requestAnimationFrame(() => {
          el.style.transition = "transform var(--duration-fast) var(--ease-smooth-out)";
          el.style.transform = "";
        });
      }
    }
    flipRects.current = next;
  });

  const startResize = useCallback((index: number, e: React.PointerEvent) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const totalWidth = container.getBoundingClientRect().width;
    const startX = e.clientX;
    const startSizes = wsRef.current.sizes.slice();
    const total = startSizes.reduce((a, b) => a + b, 0);
    const pair = startSizes[index] + startSizes[index + 1];
    const minWeight = total * 0.12; // each island keeps ~12% of the row

    const onMove = (ev: PointerEvent) => {
      const deltaWeight = ((ev.clientX - startX) / totalWidth) * total;
      let left = startSizes[index] + deltaWeight;
      left = Math.max(minWeight, Math.min(pair - minWeight, left));
      const sizes = startSizes.slice();
      sizes[index] = left;
      sizes[index + 1] = pair - left;
      setWorkspace((ws) => ({ ...ws, sizes }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, []);

  // ----- presentation tokens -----

  // Drag targets are the one place the workspace chrome uses the brand colour; panels, tabs and the
  // sidebar take their colours from the theme's surface tokens (index.css).
  const skeletonBg = "hsl(var(--accent))";
  // Pick the nav style before the model lands so panes do not remount once it does.
  const navStyle: NavStyle = shell?.navStyle ?? (shellLayout === "desktop" ? "sidebar" : "bottom_bar");

  // An app's own navigation replaces the sidebar, so the shell neither hides it nor offers a toggle.
  const customNavigation = useAppConfig().app.navigationComponent != null;
  const sidebarHidden = !sidebarExpanded && !customNavigation;
  const brandEl = shell ? (
    <BrandButton brand={shell.brand} mark={shell.mark} markFramed={shell.markFramed} onClick={() => openPath(shell.home)} t={t} />
  ) : null;

  const desktopAccountEl = shell?.accountInfo ? (
    <DesktopAccountDock
      account={shell.accountInfo}
      theme={theme}
      onThemeChange={setTheme}
      onSignOut={signOut}
      t={t}
    />
  ) : null;

  const footerEl = (
    <div className="flex items-center gap-1">
      {desktopAccountEl}
      <NotificationTrigger compact />
    </div>
  );

  const shellContext = useMemo<ShellContextValue>(() => ({
    shell,
    activePath: workspace.panes.find((p) => p.id === workspace.focused)?.activePath ?? "",
    resolvedTheme,
    onAction: (url: string) => onCustomActionRef.current({ url }),
    t,
  }), [shell, workspace, resolvedTheme, t]);

  // A single content surface for the non-desktop layouts (no islands/tabs there).
  // Driven by the focused pane's activePath — which openPath() updates synchronously in
  // the tap handler — not by useLocation: react-router v7 wraps navigation in
  // startTransition, so sustained default-lane render churn can starve the location
  // update and freeze bottom-bar navigation. The workspace seeds from the URL on
  // first mount (initialWorkspace) and mirrors location changes (popstate/back) via the
  // URL-mirror effect above, so deep links and history navigation still land here; the
  // URL itself is just a cosmetic sync.
  const commandPane = workspace.panes.find((p) => p.id === workspace.focused);
  const focusedPane = commandPane ?? workspace.panes[0];

  // Shared by the list-row menu and workspace-tab menu so right-click affordances look and behave
  // alike. The row shortcuts operate on the same hovered row this menu targets.
  type MenuItem = {
    label: string;
    icon: LucideIcon;
    run: () => void;
    danger?: boolean;
    divider?: boolean;
    shortcut?: string;
  };
  const contextMenu = (pos: { x: number; y: number }, items: MenuItem[], close: () => void) => (
    <ContextMenuContent
      open
      position={pos}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      width={216}
    >
      {items.map(({ label, icon: Icon, run, danger, divider, shortcut }) => (
        <div key={label}>
          {divider ? <ContextMenuSeparator /> : null}
          <ContextMenuItem
            variant={danger ? "destructive" : "default"}
            onSelect={() => {
              run();
              close();
            }}
          >
            <Icon className={cn(danger ? "text-destructive" : "text-muted-foreground")} aria-hidden="true" />
            <span>{label}</span>
            {shortcut ? <ContextMenuShortcut>{shortcut}</ContextMenuShortcut> : null}
          </ContextMenuItem>
        </div>
      ))}
    </ContextMenuContent>
  );

  // The row right-click menu, rendered once per layout. Write actions (Edit/Duplicate/Delete)
  // drop out when the row's entity isn't writable by the viewer (data-onno-row-writable="0").
  const rowMenuEl = rowMenu
    ? contextMenu(
        rowMenu,
        [
          {
            label: t("action.open"),
            icon: ExternalLink,
            run: () => onCustomAction({ url: rowMenu.url }),
            shortcut: shortcutLabel({ key: "Enter", mod: true }),
          },
          {
            label: t("workspace.openInNewTab"),
            icon: SquarePlus,
            run: () => onCustomAction({ url: rowMenu.url, newTab: true }),
          },
          ...(rowMenu.writable
            ? [
                {
                  label: t("action.duplicate"),
                  icon: Copy,
                  run: () => onCustomAction({ url: rowMenu.url + "/duplicate" }),
                  shortcut: shortcutLabel({ key: "d", mod: true, shift: true }),
                },
              ]
            : []),
          {
            label: t("action.copyLink"),
            icon: Link2,
            run: () => copyLink(rowOpenPath(rowMenu.url)),
            divider: rowMenu.writable,
            shortcut: shortcutLabel({ key: "c", mod: true, shift: true }),
          },
          // delete/{kind}/{name}/{id} — routes through the same confirm + REST flow as the
          // detail header's delete (handled in onCustomAction).
          ...(rowMenu.writable
            ? [
                {
                  label: t("action.delete"),
                  icon: Trash2,
                  run: () => onCustomAction({ url: rowDeleteUrl(rowMenu.url) }),
                  danger: true,
                  divider: true,
                  shortcut: shortcutLabel({ key: "Delete" }),
                },
              ]
            : []),
        ],
        () => setRowMenu(null)
      )
    : null;

  // The tab right-click menu — copy a shareable link to whatever surface the tab shows
  // (record detail, list, page, dashboard, register), covering the cases a list row can't.
  const tabMenuPane = tabMenu ? workspace.panes.find((p) => p.tabs.some((tab) => tab.path === tabMenu.path)) : undefined;
  const tabMenuEl = tabMenu
    ? contextMenu(
        tabMenu,
        [
          { label: t("action.copyLink"), icon: Link2, run: () => copyLink(tabMenu.path) },
          ...(tabMenuPane && tabMenuPane.tabs.length > 1
            ? [{
                label: t("workspace.closeOtherTabs"),
                icon: X,
                run: () => closeOthers(tabMenuPane.id, tabMenu.path),
                divider: true,
              }]
            : []),
        ],
        () => setTabMenu(null)
      )
    : null;

  // The in-app confirmation modal (replaces window.confirm): a backdrop over a centered
  // card with Cancel / confirm actions. Backdrop click or Esc cancels.
  const confirmEl = confirm ? (
    <DialogShell
      role="alertdialog"
      title={confirm.title}
      description={confirm.message}
      tone={confirm.danger ? "error" : "info"}
      icon={confirm.icon ? <confirm.icon aria-hidden="true" /> : undefined}
      size="sm"
      onOpenChange={(open) => {
        if (!open) setConfirm(null);
      }}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            tooltip={false}
            onClick={() => setConfirm(null)}
          >
            {t("action.cancel")}
          </Button>
          <Button
            type="button"
            autoFocus
            tooltip={false}
            variant={confirm.danger ? "destructive" : "default"}
            onClick={() => {
              confirm.onConfirm();
              setConfirm(null);
            }}
          >
            {confirm.confirmLabel}
          </Button>
        </>
      }
    />
  ) : null;

  // One island: a tab strip in its header (drop target + drag handles) over its
  // active surface. The whole island is a drop target ("into"); a strip down its
  // right edge is the "split" target that opens a new island.
  const island = (pane: Pane) => {
    const isDropInto = dropTarget?.paneId === pane.id && dropTarget.mode === "into";
    const isDropRight = dropTarget?.paneId === pane.id && dropTarget.mode === "right";
    const isDropLeft = dropTarget?.paneId === pane.id && dropTarget.mode === "left";
    const hasTabs = pane.tabs.length > 0;
    const focused = pane.id === workspace.focused;
    const showFocusedChrome = focused && hasTabs;

    // While a tab is dragged over this strip, lay the tabs out in their would-be
    // order so the row visibly shifts to open a gap: the dragged tab (if it's ours)
    // moves to the slot; a tab from another island shows a translucent ghost there.
    type Slot = { kind: "tab"; tab: WorkspaceTab } | { kind: "ghost"; title: string };
    let displayTabs: Slot[] = pane.tabs.map((tab) => ({ kind: "tab", tab }));
    if (dragState && tabDrop?.paneId === pane.id) {
      const others = pane.tabs.filter((t) => t.path !== dragState.path);
      const at = Math.max(0, Math.min(others.length, tabDrop.index));
      if (dragState.fromPaneId === pane.id) {
        const dragged = pane.tabs.find((t) => t.path === dragState.path);
        const rest: Slot[] = others.map((t) => ({ kind: "tab", tab: t }));
        if (dragged) rest.splice(at, 0, { kind: "tab", tab: dragged });
        displayTabs = rest;
      } else {
        const rest: Slot[] = pane.tabs.map((t) => ({ kind: "tab", tab: t }));
        rest.splice(at, 0, { kind: "ghost", title: tabTitle(dragState.path) });
        displayTabs = rest;
      }
    }
    return (
      <section
        data-workspace-pane-id={pane.id}
        className="relative flex h-full min-w-0 flex-1 flex-col"
        onDragOver={(e) => {
          if (!dragRef.current) return;
          e.preventDefault();
          const mode = dropModeAt(e.clientX, e.currentTarget.getBoundingClientRect());
          setDropTarget((t) =>
            t?.paneId === pane.id && t.mode === mode ? t : { paneId: pane.id, mode }
          );
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          setDropTarget((t) => (t?.paneId === pane.id ? null : t));
        }}
        onDrop={(e) => {
          e.preventDefault();
          onDrop(pane.id, dropModeAt(e.clientX, e.currentTarget.getBoundingClientRect()));
        }}
      >
        {/* tab strip — lives inside the island, Rider-style. Owns the reorder/move
            drop (precise slot); the island body owns the append/split drop. */}
        <div
          data-tab-strip
          data-reordering={dragState ? "true" : undefined}
          className="flex h-11 shrink-0 items-center gap-1 overflow-x-auto overflow-y-hidden px-1"
          onDragOver={(e) => {
            if (!dragRef.current) return;
            e.preventDefault();
            e.stopPropagation();
            setDropTarget(null);
            const index = stripInsertIndex(e.currentTarget, e.clientX, dragRef.current.path);
            setTabDrop((t) =>
              t?.paneId === pane.id && t.index === index ? t : { paneId: pane.id, index }
            );
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            setTabDrop((t) => (t?.paneId === pane.id ? null : t));
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const slot = stripInsertIndex(e.currentTarget, e.clientX, dragRef.current?.path);
            dropOnStrip(pane.id, slot); // reads dragRef.current
            clearTabDrag();
          }}
        >
          {navStyle === "sidebar" && !customNavigation && pane === workspace.panes[0] ? (
            // Room for the shell's toggle, which stays where it is, and the bell the hidden sidebar took along.
            // Pinned: with many tabs open the strip scrolls under it.
            <ExpandSurface open={sidebarHidden} size={64} className="sticky left-0 z-10 -ml-1 self-stretch bg-canvas [--resize-dur:240ms]">
              <div className="flex h-full items-center pl-8"><NotificationTrigger compact /></div>
            </ExpandSurface>
          ) : null}
          {/* Back / Forward through the active tab's own history, browser-style. */}
          {hasTabs ? (
            <div className="mr-1 flex shrink-0 items-center" data-tab-history>
              {(["back", "forward"] as const).map((direction) => {
                const history = tabHistory(pane);
                const enabled = direction === "back" ? history.canBack : history.canForward;
                const label = t(direction === "back" ? "workspace.back" : "workspace.forward");
                const Arrow = direction === "back" ? ArrowLeft : ArrowRight;
                const shortcut = direction === "back" ? "Alt+←" : "Alt+→";
                return (
                  <ChromeButton
                    key={direction}
                    label={label}
                    tooltip={`${label} (${shortcut})`}
                    disabled={!enabled}
                    data-history-direction={direction}
                    className="disabled:opacity-35 disabled:hover:bg-transparent"
                    onClick={() => stepHistory(pane.id, direction)}
                  >
                    <Arrow aria-hidden="true" />
                  </ChromeButton>
                );
              })}
            </div>
          ) : null}
          {displayTabs.map((slot) => {
            if (slot.kind === "ghost") {
              // Where a tab from another island will land.
              return (
                <div
                  key="ghost"
                  className="flex h-7 max-w-56 shrink-0 items-center rounded-field border border-dashed border-primary/40 bg-primary/10 px-3 text-sm text-muted-foreground"
                >
                  <span className="truncate">{slot.title}</span>
                </div>
              );
            }
            const tab = slot.tab;
            const label = tabTitle(tab.path);
            const icon = tabIcon(tab.path);
            const active = tab.path === pane.activePath;
            // Every island has an active (visible) tab, but only the focused island owns
            // global commands such as Escape. The command target is raised to the panel's own
            // colour, another island's active tab is a quiet fill, an open background tab is bare.
            const tabState = workspaceTabState(active, focused);
            const commandTarget = tabState === "command-target";
            const dragging = dragState?.fromPaneId === pane.id && dragState.path === tab.path;
            return (
              <div
                key={tab.renderKey ?? tab.path}
                data-tab={tab.path}
                data-active={active ? "true" : "false"}
                data-command-target={commandTarget ? "true" : "false"}
                data-tab-state={tabState}
                data-flip={`${pane.id}:${tab.path}`}
                title={label}
                draggable
                onDragStart={(e) => onTabDragStart(pane.id, tab.path, e)}
                onDragEnd={onTabDragEnd}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setRowMenu(null);
                  setTabMenu({ x: e.clientX, y: e.clientY, path: tab.path });
                }}
                className={cn(
                  "onno-workspace-tab group flex h-7 max-w-56 shrink-0 cursor-grab items-center rounded-field border border-transparent pl-0.5 text-sm font-medium active:cursor-grabbing",
                  dragging && "onno-workspace-tab--dragging",
                  tabState === "command-target"
                    ? "border-border bg-card text-foreground dark:bg-secondary"
                    : tabState === "pane-active"
                      ? "bg-foreground/5 text-foreground"
                      : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
                )}
              >
                <button
                  type="button"
                  aria-label={label}
                  className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch rounded-field px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => activateTab(pane.id, tab.path)}
                >
                  <span
                    className={cn(
                      "shrink-0 transition-opacity",
                      active ? "opacity-100" : "opacity-70"
                    )}
                    data-tab-icon={icon}
                    aria-hidden="true"
                  >
                    <Icon name={icon} size={14} />
                  </span>
                  <span className="truncate">{label}</span>
                </button>
                <button
                  type="button"
                  aria-label={t("workspace.closeTab", { label })}
                  className={cn(
                    "mr-1 grid size-5 shrink-0 place-items-center rounded-[5px] outline-none transition hover:bg-foreground/10 hover:!opacity-100 focus-visible:!opacity-100 focus-visible:ring-2 focus-visible:ring-ring",
                    active ? "opacity-60" : "opacity-60 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-60",
                  )}
                  onClick={(event) => {
                    event.stopPropagation();
                    closeTab(pane.id, tab.path);
                  }}
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
          {/* New tab, right after the last tab, browser-style: pick a screen or a New form. */}
          <NewTabPalette
            open={newTabPane === pane.id}
            onOpenChange={(open) => setNewTabPane((current) => (open ? pane.id : current === pane.id ? null : current))}
            destinations={paletteDestinations}
            openPaths={openTabPaths}
            onPick={(path, placement) => openBeside(pane.id, path, placement)}
            t={t}
          />
          {/* Collaborator avatars for the focused pane's record — pinned right of the tabs. */}
          {showFocusedChrome && pane.activePath ? (
            <div className="ml-auto flex shrink-0 items-center pl-2 pr-1">
              <TabPresence path={pane.activePath} />
            </div>
          ) : null}
        </div>
        {/* Presence for the focused pane is driven once at the top of AppShell (a single stable hook),
            not per-pane — see usePanePresence(focused pane's activePath) there. */}

        {/* Every open tab stays mounted in its own scroll container; only the active
            one is shown. Keeping them alive preserves each tab's scroll position,
            component state, and form inputs across switches (no remount, no refetch). */}
        <div data-workspace-panel="" className="relative min-h-0 flex-1 overflow-hidden rounded-panel border border-border bg-background">
          {pane.tabs.length === 0 ? (
            <div className="grid h-full place-items-center">
              <p className="text-sm text-muted-foreground">{t("workspace.noOpenTabs")}</p>
            </div>
          ) : (
            pane.tabs.map((tab) => (
              <div
                key={tab.renderKey ?? tab.path}
                // Inactive tabs stay laid out (visibility, not display:none) so widgets
                // that measure on mount — e.g. @hello-pangea/dnd boards — keep working,
                // and each tab holds its own scroll position.
                className="absolute inset-0 overflow-auto"
                style={{ visibility: tab.path === pane.activePath ? "visible" : "hidden" }}
              >
                <AgentComponentScope value={pane.id === workspace.focused && tab.path === pane.activePath ? agentComponents : null}>
                  <ContentPane
                    path={tab.path}
                    onRouteChange={changeListRoute}
                    onAction={onCustomAction}
                    skeletonBg={skeletonBg}
                  />
                </AgentComponentScope>
              </div>
            ))
          )}
          {/* Drag overlay over the body, live only while a tab is being dragged. The body's
              content can be a React portal (the onno-list grid mounts via createPortal into
              its <onno-list> host), and a portal's events bubble to its React parent — not to
              this <section>. So a tab dragged over the list never reaches the island's own
              onDragOver/onDrop, and the drop is silently rejected (no split). This overlay
              lives in the section's own subtree and sits above the content, so it catches the
              drag for every surface type and routes it to the same split/move handlers. */}
          {dragState ? (
            <div
              data-testid="tab-drag-overlay"
              className="absolute inset-0 z-10"
              onDragOver={(e) => {
                if (!dragRef.current) return;
                e.preventDefault();
                e.stopPropagation();
                const mode = dropModeAt(e.clientX, e.currentTarget.getBoundingClientRect());
                setDropTarget((t) =>
                  t?.paneId === pane.id && t.mode === mode ? t : { paneId: pane.id, mode }
                );
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                setDropTarget((t) => (t?.paneId === pane.id ? null : t));
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onDrop(pane.id, dropModeAt(e.clientX, e.currentTarget.getBoundingClientRect()));
              }}
            />
          ) : null}
        </div>

        {/* drop hints while dragging a tab over the body (append / split) */}
        {isDropInto ? (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 top-11 z-30 rounded-panel bg-primary/10 ring-2 ring-inset ring-primary/40"
          />
        ) : null}
        {isDropRight ? (
          <div
            className="pointer-events-none absolute bottom-0 right-0 top-11 z-30 w-1/3 rounded-panel bg-primary/10 ring-2 ring-inset ring-primary/50"
          />
        ) : null}
        {isDropLeft ? (
          <div
            className="pointer-events-none absolute bottom-0 left-0 top-11 z-30 w-1/3 rounded-panel bg-primary/10 ring-2 ring-inset ring-primary/50"
          />
        ) : null}
      </section>
    );
  };

  if (navStyle === "sidebar") {
    return (
      <ShellContext.Provider value={shellContext}>
      <div className="relative flex h-full w-full overflow-hidden bg-canvas">
        {shell && !customNavigation ? (
          <div className="absolute left-2 top-2 z-20"><SidebarToggle expanded={sidebarExpanded} onToggle={toggleSidebar} t={t} /></div>
        ) : null}
        {shell ? (
          <NavigationHost navigation={shell.navigation} activePath={commandPane?.activePath ?? ""} mobile={false} onNavigate={navigateFromMenu}
            // An app's own navigation is a column: the mark keeps its row, the account sits at the bottom.
            header={brandEl ? <div className="sticky top-0 z-10 -mt-2 flex shrink-0 bg-sidebar pt-2">{brandEl}</div> : null}
            footer={<div className="sticky bottom-0 z-10 -mb-2 mt-auto shrink-0 bg-sidebar pb-2">{footerEl}</div>}>
            <DesktopNavigation
              header={brandEl}
              footer={footerEl}
              navigation={shell.navigation}
              activePath={commandPane?.activePath ?? ""}
              expanded={sidebarExpanded}
              t={t}
            />
          </NavigationHost>
        ) : (
          <aside className="h-full shrink-0" style={{ width: sidebarExpanded ? 240 : 8 }} />
        )}
        <div className="flex min-w-0 flex-1 flex-col pb-2 has-[>footer]:pb-0">
        <div className="min-h-0 flex-1 pr-2">
        <div ref={containerRef} className="flex h-full items-stretch" style={sidePanel ? { marginRight: sidePanel } : undefined}>
          {workspace.panes.map((pane, i) => (
            <div
              key={pane.id}
              className="flex min-w-0"
              style={{ flexGrow: workspace.sizes[i], flexBasis: 0 }}
            >
              {island(pane)}
              {i < workspace.panes.length - 1 ? (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  onPointerDown={(e) => startResize(i, e)}
                  className="group flex w-2 shrink-0 cursor-col-resize items-center justify-center"
                >
                  <div className="h-10 w-0.5 rounded-control bg-transparent transition-colors group-hover:bg-muted-foreground/60" />
                </div>
              ) : null}
            </div>
          ))}
        </div>
        </div>
        <AgentComponentScope value={agentComponents}>{strip}</AgentComponentScope>
        </div>
        {rowMenuEl}
        {tabMenuEl}
        {confirmEl}
      </div>
      </ShellContext.Provider>
    );
  }

  // Bottom bar: full-width centered on small phones; a compact corner island on tablets and
  // large phones (pinned bottom-right). Account lives on the /account page here.
  return (
    <ShellContext.Provider value={shellContext}>
    <div className="h-full w-full overflow-hidden bg-background">
      <MobileNavigationFrame
        path={focusedPane?.activePath || routePath}
        pageKey={activeTab(focusedPane)?.renderKey}
        roots={(shell?.navigation ?? []).flatMap(section => navigationLinks(section.items).map(item => item.path))}
        backLabel={t("action.back")}
        back={path => {
          const current = focusedPane?.activePath || routePath;
          // Back is a phone's Cancel: a picker waiting for this New form stops waiting.
          const [, kind, name] = /^\/(catalogs|documents)\/([^/?]+)\/new(?:[/?]|$)/.exec(current) ?? [];
          const leave = () => {
            if (kind && name) quickCreate.cancel(kind, name);
            openPath(path);
          };
          if (dirtyForms.isDirty(current)) setConfirm({title:t("confirm.discard.title"), message:t("confirm.discard.message"),
            confirmLabel:t("action.discard"), danger:true, onConfirm:() => {dirtyForms.clear(current); leave();}});
          else leave();
        }}
        render={path => <ContentPane path={path} onRouteChange={changeListRoute}
          onAction={onCustomAction} skeletonBg={skeletonBg} onNotFound={handleContentNotFound} />}
        navigation={<nav className="pointer-events-none bg-transparent">
          <div className={shellLayout === "tablet" ? "pointer-events-auto mx-auto w-fit" : "pointer-events-auto mx-auto max-w-md"}>
            <BottomTabBar compact={shellLayout === "tablet"} />
          </div>
        </nav>}
      />
      {rowMenuEl}
      {confirmEl}
    </div>
    </ShellContext.Provider>
  );
}
