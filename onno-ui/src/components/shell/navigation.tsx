import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { AppWindow, ChevronRight } from "lucide-react";
import { Icon } from "../../lib/icons";
import { placementForClick, type OpenPlacement } from "../../lib/open-placement";
import type { IconSource } from "../../lib/icons";
import type {
  ShellNavItem,
  ShellNavNode,
  ShellNavSection,
} from "../../lib/view-types";
import { navigationActive } from "../../lib/navigation-tree";
import { buildNavigation, useAppConfig } from "../../lib/app-config";
import { useModel } from "../../lib/model-store";
import { openRoute } from "../../lib/navigation";
import { cn } from "../../lib/utils";
import { NavPresenceIndicator } from "../collaboration/nav-presence";

/** The icon of a screen that was given none; entities always have their kind's. */
export const SCREEN_ICON: IconSource = AppWindow;

export type NavigationProps = {
  navigation: ShellNavSection[];
  activePath: string;
  mobile: boolean;
  header?: ReactNode;
  footer?: ReactNode;
};
/**
 * Opens a navigation item. `newWorkspaceTab` asks for a new workspace tab (middle- or Ctrl/⌘-click),
 * `newIsland` for a new island beside the focused one (Shift-click).
 */
export type NavigateHandler = (path: string, options?: { newWorkspaceTab?: boolean; newIsland?: boolean }) => void;

function navigateWith(onNavigate: NavigateHandler, path: string, placement: OpenPlacement) {
  if (placement === "new-island") onNavigate(path, { newIsland: true });
  else if (placement === "new-tab") onNavigate(path, { newWorkspaceTab: true });
  else onNavigate(path);
}

/**
 * Click handlers for a navigation button, with a browser's modifiers: a plain click navigates the
 * active tab, a middle-click or a Ctrl/⌘-click opens a new workspace tab, a Shift-click opens a new
 * island beside the focused one.
 */
export function navigationClickHandlers(path: string, onNavigate: NavigateHandler) {
  return {
    onClick: (event: MouseEvent) => navigateWith(onNavigate, path, placementForClick(event)),
    onAuxClick: (event: MouseEvent) => {
      if (event.button !== 1) return;
      event.preventDefault();
      navigateWith(onNavigate, path, "new-tab");
    },
    // A middle press would otherwise start the browser's autoscroll, a Shift press a text selection.
    onMouseDown: (event: MouseEvent) => {
      if (event.button === 1 || event.shiftKey) event.preventDefault();
    },
  };
}

type NavigationContext = {
  activePath: string;
  mobile: boolean;
  onNavigate: NavigateHandler;
};
const NavigationContext = createContext<NavigationContext>({
  activePath: "",
  mobile: false,
  onNavigate: openRoute,
});
const RevealGroup = createContext<(() => void) | null>(null);

/** Supplies the shell's navigation dispatcher, including its unsaved-edits guard. */
export function NavigationProvider({
  activePath,
  mobile = false,
  onNavigate,
  children,
}: NavigationContext & { children: ReactNode }) {
  const value = useMemo(
    () => ({ activePath, mobile, onNavigate }),
    [activePath, mobile, onNavigate],
  );
  return (
    <NavigationContext.Provider value={value}>
      {children}
    </NavigationContext.Provider>
  );
}

/** The optional app component replaces the desktop navigation or the mobile menu's body. */
export function NavigationHost({
  navigation,
  activePath,
  mobile,
  onNavigate,
  children,
  header,
  footer,
}: NavigationProps & {
  onNavigate: NavigateHandler;
  children: ReactNode;
}) {
  const Custom = useAppConfig().app.navigationComponent;
  return (
    <NavigationProvider
      activePath={activePath}
      mobile={mobile}
      onNavigate={onNavigate}
    >
      {Custom ? (
        <Custom
          navigation={navigation}
          activePath={activePath}
          mobile={mobile}
          header={header}
          footer={footer}
        />
      ) : (
        children
      )}
    </NavigationProvider>
  );
}

/** A scrollable navigation surface; arbitrary React children can be placed between its blocks. */
export function Navigation({
  children,
  className,
  label = "Navigation",
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  const { mobile } = useContext(NavigationContext);
  return (
    <nav
      aria-label={label}
      className={cn(
        "flex min-h-0 flex-col gap-4 overflow-y-auto",
        mobile ? "w-full" : "h-full w-60 shrink-0 bg-sidebar p-2",
        className,
      )}
    >
      {children}
    </nav>
  );
}

const SECTION_STORAGE_PREFIX = "onno.navigation.section:";

/** Whether a titled section is folded, remembered per browser. */
function useFoldedSection(key: string | null): [boolean, (folded: boolean) => void] {
  const [folded, setFolded] = useState(() => {
    if (!key) return false;
    try {
      return window.localStorage.getItem(SECTION_STORAGE_PREFIX + key) === "folded";
    } catch {
      return false;
    }
  });
  const change = useCallback((next: boolean) => {
    setFolded(next);
    if (!key) return;
    try {
      if (next) window.localStorage.setItem(SECTION_STORAGE_PREFIX + key, "folded");
      else window.localStorage.removeItem(SECTION_STORAGE_PREFIX + key);
    } catch {
      // Storage can be unavailable in privacy modes; the in-memory state still works.
    }
  }, [key]);
  return [folded, change];
}

/**
 * A titled block of the sidebar. With `collapsible` its title folds the block, the choice is
 * remembered in this browser, and navigating to one of its links unfolds it again.
 */
export function NavigationSection({
  title,
  actions,
  children,
  className,
  collapsible = false,
}: {
  title?: string | null;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  collapsible?: boolean;
}) {
  const id = useId();
  const { mobile } = useContext(NavigationContext);
  const folds = collapsible && !!title;
  const [folded, setFolded] = useFoldedSection(folds ? title : null);
  const revealParent = useContext(RevealGroup);
  // Links report the active page as they mount, before this effect: a reload keeps the remembered fold.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const reveal = useCallback(() => {
    if (mounted.current) setFolded(false);
    revealParent?.();
  }, [setFolded, revealParent]);
  return (
    <section
      aria-labelledby={title ? id : undefined}
      className={cn("space-y-px", className)}
    >
      {title || actions ? (
        <div className={cn("flex items-center justify-between gap-1 pl-2 text-muted-foreground", mobile ? "min-h-11" : "h-7")}>
          {title ? (
            <h2 id={id} className="min-w-0 text-xs font-medium">
              {folds ? (
                <button
                  type="button"
                  aria-expanded={!folded}
                  aria-controls={`${id}-items`}
                  onClick={() => setFolded(!folded)}
                  className={cn("flex max-w-full items-center gap-1 rounded-field outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", mobile ? "h-11" : "h-6")}
                >
                  <span className="truncate">{title}</span>
                  <ChevronRight
                    aria-hidden="true"
                    className={cn("size-3 shrink-0 opacity-70 transition-transform motion-reduce:transition-none", !folded && "rotate-90")}
                  />
                </button>
              ) : <span className="block truncate">{title}</span>}
            </h2>
          ) : (
            <span />
          )}
          {actions}
        </div>
      ) : null}
      <div id={`${id}-items`} hidden={folds && folded} className="space-y-px">
        <RevealGroup.Provider value={folds ? reveal : revealParent}>{children}</RevealGroup.Provider>
      </div>
    </section>
  );
}

/** Expandable groups nest without a depth limit. Active descendants reveal their ancestors. */
export function NavigationGroup({
  title,
  icon,
  actions,
  children,
  defaultOpen = false,
  active = false,
}: {
  title: string;
  icon?: IconSource | null;
  actions?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  active?: boolean;
}) {
  const { mobile } = useContext(NavigationContext);
  const parentReveal = useContext(RevealGroup);
  const [expanded, setExpanded] = useState(defaultOpen || active);
  const id = useId();
  const reveal = useCallback(() => {
    setExpanded(true);
    parentReveal?.();
  }, [parentReveal]);
  useEffect(() => {
    if (active) reveal();
  }, [active, reveal]);
  return (
    <div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((value) => !value)}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-field px-2 text-left text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
            mobile ? "min-h-11" : "h-7",
          )}
        >
          {icon ? <Icon name={icon} size={16} /> : null}
          <span className="truncate">{title}</span>
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "size-3 shrink-0 opacity-70 transition-transform motion-reduce:transition-none",
              expanded && "rotate-90",
            )}
          />
        </button>
        {actions}
      </div>
      <div
        id={id}
        hidden={!expanded}
        className={cn("space-y-px", mobile ? "pl-4" : "pl-3")}
      >
        <RevealGroup.Provider value={reveal}>{children}</RevealGroup.Provider>
      </div>
    </div>
  );
}

function Destination({
  item,
  className,
}: {
  item: ShellNavItem;
  className?: string;
}) {
  const { activePath, mobile, onNavigate } = useContext(NavigationContext);
  const reveal = useContext(RevealGroup);
  const active = navigationActive([item], activePath);
  useEffect(() => {
    if (active) reveal?.();
  }, [active, reveal]);
  return (
    <button
      type="button"
      aria-label={item.label}
      aria-current={active ? "page" : undefined}
      {...navigationClickHandlers(item.path, onNavigate)}
      className={cn(
        "flex w-full items-center gap-2 rounded-field px-2 text-left text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        mobile ? "min-h-11" : "h-7",
        active ? "bg-foreground/[0.07] text-foreground" : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
        className,
      )}
    >
      <span className="shrink-0">
        <Icon name={item.icon || SCREEN_ICON} size={16} />
      </span>
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {!mobile ? (
        <span className="h-5 w-12 shrink-0">
          <NavPresenceIndicator path={item.path} />
        </span>
      ) : null}
    </button>
  );
}

/** A hand-authored link uses the same model and page gates as declared navigation. */
export function NavigationLink({
  entity,
  path,
  label,
  icon,
  roles,
  permission,
  className,
}: {
  entity?: string;
  path?: string;
  label?: string;
  icon?: IconSource;
  roles?: string[];
  permission?: string;
  className?: string;
}) {
  const { app, pageAllowed } = useAppConfig();
  const model = useModel();
  if (!model) return null;
  const sections = buildNavigation(
    { ...app, navigation: [{ items: [{ entity, path, label, icon, roles, permission }] }] },
    model,
    pageAllowed,
  );
  const item = sections[0]?.items[0];
  return item && !("items" in item) ? (
    <Destination item={item} className={className} />
  ) : null;
}

/** Draw a resolved tree, or only a section's items when composing the standard drawer. */
export function NavigationItems({ items }: { items: ShellNavNode[] }) {
  const { activePath } = useContext(NavigationContext);
  return (
    <>
      {items.map((item, index) =>
        "items" in item ? (
          <NavigationGroup
            key={`group:${item.title}:${index}`}
            title={item.title}
            icon={item.icon}
            actions={item.actions}
            active={navigationActive(item.items, activePath)}
          >
            <NavigationItems items={item.items} />
          </NavigationGroup>
        ) : (
          <Destination key={item.path} item={item} />
        ),
      )}
    </>
  );
}
export function DefaultNavigation({
  sections,
}: {
  sections: ShellNavSection[];
}) {
  return (
    <>
      {sections.map((section, index) => (
        <NavigationSection
          key={`${section.title}:${index}`}
          title={section.title}
          actions={section.actions}
          collapsible={section.collapsible !== false}
        >
          <NavigationItems items={section.items} />
        </NavigationSection>
      ))}
    </>
  );
}
