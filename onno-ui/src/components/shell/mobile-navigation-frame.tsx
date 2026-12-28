import { createPortal } from "react-dom";
import { mountMobileHeaderSlot } from "../../lib/mobile-header";
import { usePageSlide } from "../../lib/use-page-slide";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { ArrowLeft } from "lucide-react";
import { ShellBackContext } from "../../lib/shell-back";
import { Button } from "../ui/button";

export function mobileParent(path: string): string {
  const parts = path.split("?")[0].split("/").filter(Boolean);
  if (["catalogs", "documents", "registers"].includes(parts[0]) && parts.length > 2)
    return "/" + parts.slice(0, 2).join("/");
  return parts.length > 1 ? "/" + parts.slice(0, -1).join("/") : "/";
}

/** How a component on a mobile page reports that it shows a child state with its own Back. */
const MobileDetailContext = createContext<((id: string, active: boolean) => void) | null>(null);

/**
 * Hide the mobile bottom navigation while a component shows a child state with its own Back (a chat
 * opened from an inbox). Does nothing outside the mobile shell.
 */
export function useMobileDetail(active: boolean): void {
  const report = useContext(MobileDetailContext);
  const id = useId();
  useEffect(() => {
    if (!report) return;
    report(id, active);
    return () => report(id, false);
  }, [report, id, active]);
}

/** The {@link useMobileDetail} reports of one retained page, keyed by the page's identity. */
function MobileDetailScope({ route, setRequests, children }: {
  route: string; setRequests: Dispatch<SetStateAction<Record<string, string>>>; children: ReactNode;
}) {
  const report = useCallback((id: string, active: boolean) => setRequests((current) => {
    if (active ? current[id] === route : !(id in current)) return current;
    const next = { ...current };
    if (active) next[id] = route;
    else delete next[id];
    return next;
  }), [route, setRequests]);
  return <MobileDetailContext.Provider value={report}>{children}</MobileDetailContext.Provider>;
}

type MobilePage = { key: string; path: string };

/** Retain parent surfaces on Back and keep the active instance when its tab replaces query state. */
export function MobileNavigationFrame({ path, pageKey, roots, render, navigation, back, backLabel }: {
  path: string; roots: string[]; render: (path: string) => ReactNode;
  /** Workspace tab identity; unchanged for a filter replacement, new for a navigation. */
  pageKey?: string;
  navigation: ReactNode; back: (path: string) => void; backLabel: string;
}) {
  const currentPage = useMemo(() => ({ key: pageKey ?? path, path }), [pageKey, path]);
  const [stack, setStack] = useState<MobilePage[]>([currentPage]);
  const [requests, setRequests] = useState<Record<string, string>>({});
  const scroll = useRef(new Map<string, number>());
  const previous = useRef(currentPage);
  const pagesRef = useRef<HTMLDivElement>(null);
  const navigationRef = useRef<HTMLDivElement>(null);
  const [navigationHeight, setNavigationHeight] = useState(0);
  const exiting = useRef<string | null>(null);
  if (previous.current.key !== currentPage.key) exiting.current = previous.current.key;
  const outgoing = exiting.current;
  // Focused list deep-links (?focus=...) return to the record they opened from; query-persisted
  // root tabs (e.g. a register slice) keep root navigation when they retain a tab key.
  const isRootPage = useCallback((page: MobilePage) => roots.includes(page.path)
    || (page.key !== page.path
      && roots.includes(page.path.split("?")[0])
      && !new URLSearchParams(page.path.split("?")[1]).has("focus"))
    || page.path === "/" || page.path === "/menu", [roots]);
  const isRoot = isRootPage(currentPage);
  // Update the route in place for a retained identity. A restored route with a fresh tab key
  // also keeps its position in the stack, so Back still animates in the right direction.
  const updatedStack = useMemo(() => stack.map(page => page.key === currentPage.key || page.path === path ? currentPage : page), [stack, currentPage, path]);
  const motion = useRef<"slide" | "fade">("slide");
  if (previous.current.key !== currentPage.key) {
    // Switching sections is lateral navigation; returning to a retained parent is Back.
    const fromRoot = isRootPage(previous.current);
    motion.current = isRoot && (fromRoot || !stack.some(page => page.path === path)) ? "fade" : "slide";
  }
  const currentStack = useMemo(() => {
    if (updatedStack[updatedStack.length - 1]?.key === currentPage.key) return updatedStack;
    if (isRoot) return [currentPage];
    const index = updatedStack.findIndex(page => page.key === currentPage.key);
    return index >= 0 ? updatedStack.slice(0, index + 1) : [...updatedStack, currentPage];
  }, [updatedStack, currentPage, isRoot]);
  useLayoutEffect(() => {
    if (previous.current.key !== currentPage.key) {
      window.scrollTo(0, scroll.current.get(currentPage.key) ?? 0);
    } else if (previous.current.path !== path) {
      // No transition runs for a query replacement; commit its path without creating a page.
      setStack(currentStack);
    }
    previous.current = currentPage;
  }, [currentPage, currentStack, path]);
  usePageSlide(pagesRef, currentPage.key, true, () => {
    exiting.current = null;
    setStack([...currentStack]);
  }, motion.current);
  const retainedPages = [...new Map([...updatedStack, ...currentStack].map(page => [page.key, page])).values()];
  useEffect(() => {
    const save = () => scroll.current.set(previous.current.key, window.scrollY);
    window.addEventListener("scroll", save, {passive:true});
    return () => window.removeEventListener("scroll", save);
  }, []);
  const localDetail = Object.values(requests).includes(currentPage.key);
  const detail = !isRoot;
  const showNavigation = !detail && !localDetail;
  useLayoutEffect(() => {
    const node = navigationRef.current;
    if (!showNavigation || !node) { setNavigationHeight(0); return; }
    const measure = () => setNavigationHeight(node.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [showNavigation]);
  useLayoutEffect(() => {
    if (!navigationHeight) return;
    const root = document.documentElement;
    root.style.setProperty("--onno-bottom-navigation", `${navigationHeight}px`);
    return () => { root.style.removeProperty("--onno-bottom-navigation"); };
  }, [navigationHeight]);
  // Fill-height widgets observe window/layout changes; removing shell chrome does not
  // necessarily resize the document, so explicitly invalidate their allocation.
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    return () => cancelAnimationFrame(frame);
  }, [detail, localDetail, navigationHeight]);
  // The page runs to the screen's bottom edge, under the floating navigation and the home indicator:
  // its scroller ends with this much padding, and a surface that scrolls by itself (a list) reads it.
  const pageInset = navigationHeight ? `${navigationHeight + 12}px` : "env(safe-area-inset-bottom, 0px)";
  return <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden"
    style={{ "--onno-page-inset-bottom": pageInset } as CSSProperties}>
    <div ref={pagesRef} className="relative min-h-0 flex-1 overflow-hidden">
      {retainedPages.map(page => <div key={page.key} data-slide-page={page.key}
        hidden={page.key !== currentPage.key && page.key !== outgoing} inert={page.key !== currentPage.key} aria-hidden={page.key !== currentPage.key}
        className={page.key === currentPage.key ? "relative h-full w-full overflow-y-auto overflow-x-hidden overscroll-contain pb-[var(--onno-page-inset-bottom)] scroll-pb-[var(--onno-page-inset-bottom)]" : "absolute inset-0 h-full w-full overflow-y-auto overflow-x-hidden pb-[var(--onno-page-inset-bottom)] pointer-events-none"}
        style={page.key === currentPage.key ? undefined : {transform: "translateX(-100%)"}}
      ><MobileDetailScope route={page.key} setRequests={setRequests}>
        <MobileRouteHeader enabled={!isRootPage(page)}
          back={() => back(currentStack[currentStack.length - 2]?.path ?? mobileParent(path))} label={backLabel}
        >{render(page.path)}</MobileRouteHeader>
      </MobileDetailScope></div>)}
    </div>
    {showNavigation && <>
      {/* Content dims toward the edge, so a row passing behind the bar never competes with its labels. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-background/90 via-background/40 to-transparent"
        style={{height: navigationHeight + 20}} />
      <div ref={navigationRef} className="pointer-events-none absolute inset-x-0 bottom-0 z-30 bg-transparent"
        style={{paddingBottom:"max(12px, calc(env(safe-area-inset-bottom) - 8px))"}}>
        {navigation}
      </div>
    </>}
  </div>;
}

/** The portal keeps the shell-owned navigation/dirty-form guard inside the page header. */
function MobileRouteHeader({ enabled, back, label, children }: {
  enabled: boolean; back: () => void; label: string; children: ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!enabled || !host.current) return;
    let header: HTMLElement | null = null;
    let mounted: ReturnType<typeof mountMobileHeaderSlot> | null = null;
    const sync = () => {
      const next = host.current?.querySelector<HTMLElement>("[data-onno-page-header]") ?? null;
      if (next === header) return;
      mounted?.dispose();
      header = next;
      mounted = next ? mountMobileHeaderSlot(next) : null;
      setSlot(mounted?.slot ?? null);
    };
    // Form portals mount outside this React tree; observe only the explicit header hook.
    const observer = new MutationObserver(sync);
    observer.observe(host.current, {childList: true, subtree: true, attributes: true, attributeFilter: ["data-onno-page-header"]});
    sync();
    return () => { observer.disconnect(); mounted?.dispose(); };
  }, [enabled]);
  const button = <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0"
    aria-label={label} tooltip={false} onClick={back}><ArrowLeft /></Button>;
  // The page fills what the header leaves, not the whole screen: else a list that fits would still scroll by the header.
  return <div ref={host} className="contents [&>header+*]:min-h-[calc(100%-3rem)]">
    {enabled && (slot ? createPortal(button, slot) :
      <header className="flex h-12 shrink-0 items-center border-b border-border bg-background px-3">{button}</header>)}
    <ShellBackContext.Provider value={enabled}>{children}</ShellBackContext.Provider>
  </div>;
}
