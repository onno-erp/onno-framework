import * as React from "react";
import { createPortal } from "react-dom";
import { ChevronRight } from "lucide-react";
import { Icon, type IconSource } from "../../lib/icons";
import { popupEntrance } from "./popup-motion";
import { cn } from "../../lib/utils";
import { CheckMark } from "./checkbox";
import { useDialogPortal } from "./dialog-portal";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

/**
 * onno's menus: one set of rows (`ContextMenuItem`, `…CheckboxItem`, `…Label`, `…Separator`, `…Shortcut`, `…Sub`)
 * for two surfaces. `ContextMenu` opens at the pointer, from the keyboard, or from its own "…" button
 * (`ContextMenuButton`); `DropdownMenu` hangs from any button. Both move focus with the arrow keys, Home, End and
 * the first letter, and give it back where it was when they close.
 */

/** Where a menu opens. `end` puts its right edge at `x` (under the right edge of a button). */
type Point = { x: number; y: number; end?: boolean };

type ContextMenuState = {
  open: boolean;
  position: Point | null;
  setOpen: (open: boolean) => void;
  openAt: (position: Point, options?: { focusFirst?: boolean; from?: HTMLElement | null }) => void;
  /** Set by the last opening: start on the first row (keyboard), and what gets focus back. */
  opening: React.RefObject<{ focusFirst: boolean; from: HTMLElement | null }>;
};

const ContextMenuContext = React.createContext<ContextMenuState | null>(null);
/** The submenu open in a menu: one at a time. `side` is where it sits, to tell a pointer on its way to it from one moving on. */
type OpenSub = { id: string; side: "left" | "right" | null; close: () => void };
const OpenSubContext = React.createContext<React.RefObject<OpenSub | null> | null>(null);

function MenuLevel({ children }: { children: React.ReactNode }) {
  const open = React.useRef<OpenSub | null>(null);
  return <OpenSubContext.Provider value={open}>{children}</OpenSubContext.Provider>;
}

/** Closes the menu a row is in; rows outside a menu have none. */
const MenuCloseContext = React.createContext<(() => void) | null>(null);

/** The root menu a flyout belongs to: flyouts are drawn in the body, outside the root's element. */
const MenuIdContext = React.createContext<string | undefined>(undefined);

const surface =
  "z-50 rounded-card border bg-popover p-1 text-popover-foreground shadow-raised outline-none";
const EDGE = 8;

const useIsomorphicLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

/** An element's size while it is shown, following content that loads after it opened. */
function useSize(ref: React.RefObject<HTMLElement | null>, active: boolean) {
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  useIsomorphicLayoutEffect(() => {
    const element = ref.current;
    if (!active || !element) return;
    // offset sizes: the opening animation scales the panel, which a client rect would include.
    const measure = () => setSize((current) =>
      current.width === element.offsetWidth && current.height === element.offsetHeight
        ? current
        : { width: element.offsetWidth, height: element.offsetHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, active]);
  return size;
}

const within = (value: number, size: number, viewport: number) =>
  Math.max(EDGE, Math.min(value, viewport - size - EDGE));

const menuOf = (element: Element | null) => element?.closest<HTMLElement>('[role="menu"]') ?? null;

/** The rows of one menu that can take focus; a flyout's rows belong to the flyout. */
function menuItems(menu: HTMLElement | null) {
  return Array.from(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []).filter(
    (row) => menuOf(row) === menu && !row.hasAttribute("disabled") && row.getAttribute("aria-disabled") !== "true"
  );
}

/** Arrow keys, Home, End and the first letter of a row, in whichever menu (or flyout) has focus. */
function onMenuKeyDown(event: React.KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target as HTMLElement;
  const menu = menuOf(target) ?? event.currentTarget;
  const search = Array.from(menu.querySelectorAll<HTMLInputElement>("[data-menu-search]")).find((field) => menuOf(field) === menu);
  // From the search field the arrows go into the rows; any other field keeps its keys.
  if (target === search ? !["ArrowDown", "ArrowUp"].includes(event.key) : target.closest("input, textarea, select, [contenteditable='true']")) return;
  const rows = menuItems(menu);
  const at = rows.indexOf(document.activeElement as HTMLElement);
  let next: HTMLElement | undefined;
  if (event.key === "ArrowDown") next = rows[(at + 1) % rows.length];
  else if (event.key === "ArrowUp") next = at === 0 && search ? search : rows[at <= 0 ? rows.length - 1 : at - 1];
  else if (event.key === "Home") next = rows[0];
  else if (event.key === "End") next = rows[rows.length - 1];
  else if (search && target !== search && ((event.key.length === 1 && event.key !== " ") || event.key === "Backspace")) {
    // Typing on a row goes on searching: the focused field takes this very key.
    event.stopPropagation();
    search.focus();
    return;
  } else if (event.key.length === 1 && event.key !== " ") {
    const letter = event.key.toLowerCase();
    next = [...rows.slice(at + 1), ...rows.slice(0, at + 1)].find((row) =>
      row.textContent?.trim().toLowerCase().startsWith(letter));
    // Letters stay in the menu: a page shortcut (F for filters) must not fire behind it.
    event.stopPropagation();
  } else return;
  if (next) {
    event.preventDefault();
    event.stopPropagation();
    next.focus();
  }
}

/** Holds a right-click menu's state, for `ContextMenuTrigger`, `ContextMenuButton` and `ContextMenuContent` in it. */
function ContextMenu({
  children,
  open: controlledOpen,
  onOpenChange,
}: {
  children: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
  const [position, setPosition] = React.useState<Point | null>(null);
  const opening = React.useRef<{ focusFirst: boolean; from: HTMLElement | null }>({ focusFirst: false, from: null });
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = React.useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange]
  );
  const openAt = React.useCallback<ContextMenuState["openAt"]>(
    (nextPosition, options) => {
      opening.current = { focusFirst: !!options?.focusFirst, from: options?.from ?? null };
      setPosition(nextPosition);
      setOpen(true);
    },
    [setOpen]
  );
  const value = React.useMemo(() => ({ open, position, setOpen, openAt, opening }), [open, position, setOpen, openAt]);

  return <ContextMenuContext.Provider value={value}>{children}</ContextMenuContext.Provider>;
}

/**
 * What the menu belongs to: a right-click, the ContextMenu key or Shift+F10 on it opens the menu. `native` leaves a
 * right-click to the browser (selected text, a link), whose own menu does more there.
 */
const ContextMenuTrigger = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { asChild?: boolean; native?: (event: React.MouseEvent<HTMLElement>) => boolean }
>(({ asChild = false, native, onContextMenu, onKeyDown, children, ...props }, ref) => {
  const ctx = React.useContext(ContextMenuContext);
  const handlers = {
    onContextMenu: (e: React.MouseEvent<HTMLDivElement>) => {
      onContextMenu?.(e);
      if (e.defaultPrevented || native?.(e)) return;
      e.preventDefault();
      ctx?.openAt({ x: e.clientX, y: e.clientY });
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
      onKeyDown?.(e);
      if (e.defaultPrevented || !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
      e.preventDefault();
      const box = e.currentTarget.getBoundingClientRect();
      ctx?.openAt({ x: box.left + 20, y: box.top + 20 }, { focusFirst: true, from: document.activeElement as HTMLElement });
    },
  };

  if (asChild && React.isValidElement<React.HTMLAttributes<HTMLElement>>(children)) {
    const own = children.props;
    return React.cloneElement(children, {
      ...props,
      ref,
      onContextMenu: (e: React.MouseEvent<HTMLDivElement>) => { own.onContextMenu?.(e); handlers.onContextMenu(e); },
      onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => { own.onKeyDown?.(e); handlers.onKeyDown(e); },
    } as React.HTMLAttributes<HTMLElement>);
  }

  return (
    <div ref={ref} {...props} {...handlers}>
      {children}
    </div>
  );
});
ContextMenuTrigger.displayName = "ContextMenuTrigger";

/**
 * Makes a button (its only child) open the same menu under itself: a touch screen has no right-click, and a menu
 * without a visible "…" is hard to find.
 */
function ContextMenuButton({ children }: { children: React.ReactElement<React.ButtonHTMLAttributes<HTMLButtonElement>> }) {
  const ctx = React.useContext(ContextMenuContext);
  const [mine, setMine] = React.useState(false);
  const open = !!ctx?.open && mine;
  React.useEffect(() => { if (!ctx?.open) setMine(false); }, [ctx?.open]);
  return React.cloneElement(children, {
    "aria-haspopup": "menu",
    "aria-expanded": open,
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
      children.props.onClick?.(e);
      if (e.defaultPrevented) return;
      // The button often sits in a clickable row; and the menu closes on any click that reaches the window.
      e.stopPropagation();
      if (open) { ctx?.setOpen(false); return; }
      const button = e.currentTarget;
      const box = button.getBoundingClientRect();
      setMine(true);
      // A click without a pointer (Enter, Space) has no detail.
      ctx?.openAt({ x: box.right, y: box.bottom + 4, end: true }, { focusFirst: e.detail === 0, from: button });
    },
  });
}

type ContextMenuContentProps = React.HTMLAttributes<HTMLDivElement> & {
  open?: boolean;
  position?: Point | null;
  onOpenChange?: (open: boolean) => void;
  width?: number;
};

/** The menu itself, kept inside the viewport by its measured size. In a `ContextMenu`, or driven by `open` and `position`. */
const ContextMenuContent = React.forwardRef<HTMLDivElement, ContextMenuContentProps>(
  (
    {
      className,
      children,
      open: controlledOpen,
      position: controlledPosition,
      onOpenChange,
      width = 192,
      style,
      onKeyDown,
      ...props
    },
    ref
  ) => {
    const ctx = React.useContext(ContextMenuContext);
    const position = controlledPosition ?? ctx?.position ?? null;
    const open = (controlledOpen ?? ctx?.open ?? false) && !!position;
    const close = React.useCallback(() => {
      onOpenChange?.(false);
      ctx?.setOpen(false);
    }, [ctx, onOpenChange]);
    const panel = React.useRef<HTMLDivElement | null>(null);
    const setPanel = React.useCallback((element: HTMLDivElement | null) => {
      panel.current = element;
      if (typeof ref === "function") ref(element);
      else if (ref) ref.current = element;
    }, [ref]);
    const size = useSize(panel, open);
    const portal = useDialogPortal();

    const menuId = React.useId();
    const closeRef = React.useRef(close);
    closeRef.current = close;
    React.useEffect(() => {
      if (!open) return;
      // One root menu per page. Flyouts belong to the root that opened them.
      window.dispatchEvent(new CustomEvent("onno-context-menu-open", { detail: menuId }));
      const dismiss = (event: Event) => {
        if ((event as CustomEvent<string>).detail !== menuId) closeRef.current();
      };
      const dismissAny = () => closeRef.current();
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        // Consume the key (capture phase): an open menu is the topmost Esc layer — without this,
        // one press would also clear a row selection and/or close the workspace tab beneath it.
        e.preventDefault();
        closeRef.current();
      };
      window.addEventListener("onno-context-menu-open", dismiss);
      window.addEventListener("click", dismissAny);
      window.addEventListener("resize", dismissAny);
      window.addEventListener("keydown", onKey, true);
      return () => {
        window.removeEventListener("onno-context-menu-open", dismiss);
        window.removeEventListener("click", dismissAny);
        window.removeEventListener("resize", dismissAny);
        window.removeEventListener("keydown", onKey, true);
      };
    }, [open, menuId]);

    const opening = ctx?.opening;
    // A layout effect: focus is back before a dialog the chosen row opened takes it.
    useIsomorphicLayoutEffect(() => {
      if (!open) return;
      const from = opening?.current.from ?? (document.activeElement as HTMLElement | null);
      // The menu takes focus so the arrow keys work; a row is marked only when it was opened from the keyboard.
      const first = opening?.current.focusFirst ? menuItems(panel.current)[0] : undefined;
      (first ?? panel.current)?.focus({ preventScroll: true });
      const menu = panel.current;
      return () => {
        const at = document.activeElement;
        // Give focus back unless the chosen row already moved it (a dialog, a field).
        if (from?.isConnected && (!at || at === document.body || menu?.contains(at) || menuOf(at)?.dataset.menuFlyout === menuId))
          from.focus({ preventScroll: true });
      };
    }, [open, menuId, opening]);

    if (!open || !position || typeof document === "undefined") return null;
    const shownWidth = Math.max(size.width, width);

    return createPortal(
      <MenuCloseContext.Provider value={close}>
        <MenuIdContext.Provider value={menuId}>
          <div
            ref={setPanel}
            role="menu"
            tabIndex={-1}
            className={cn(
              surface,
              "fixed max-h-[calc(100dvh-16px)] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain",
              popupEntrance,
              className
            )}
            style={{
              left: within(position.end ? position.x - shownWidth : position.x, shownWidth, window.innerWidth),
              top: within(position.y, size.height, window.innerHeight),
              minWidth: width,
              ...style,
            }}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onKeyDown={(e) => { onKeyDown?.(e); onMenuKeyDown(e); }}
            {...props}
          >
            <MenuLevel>{children}</MenuLevel>
          </div>
        </MenuIdContext.Provider>
      </MenuCloseContext.Provider>,
      portal ?? document.body
    );
  }
);
ContextMenuContent.displayName = "ContextMenuContent";

/** The same menu hung from a button: a toolbar's "…", a list of things to open. `trigger` is that button. */
function DropdownMenu({ label, trigger, open: controlledOpen, onOpenChange, align = "end", side, width = 192, className, onCloseAutoFocus, children }: {
  label: string;
  trigger: React.ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  align?: "start" | "center" | "end";
  side?: "top" | "bottom" | "left" | "right";
  /** The least width; a menu grows with its rows. A width in `className` fixes it. */
  width?: number;
  className?: string;
  /** The closing menu hands the focus back to its button; `preventDefault` leaves it where the choice put it. */
  onCloseAutoFocus?: (event: Event) => void;
  children: React.ReactNode;
}) {
  const [localOpen, setLocalOpen] = React.useState(false);
  const open = controlledOpen ?? localOpen;
  const setOpen = (next: boolean) => { setLocalOpen(next); onOpenChange?.(next); };
  const byKeyboard = React.useRef(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild aria-haspopup="menu" onClick={(e) => { byKeyboard.current = e.detail === 0; }}>
        {trigger}
      </PopoverTrigger>
      <PopoverContent
        role="menu"
        aria-label={label}
        align={align}
        side={side}
        collisionPadding={EDGE}
        motion="none"
        className={cn(
          popupEntrance,
          "max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain p-1",
          className
        )}
        style={{ minWidth: width }}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          const menu = e.target as HTMLElement;
          // A field takes the focus where a keyboard is at hand; on a touch screen that would cover the menu with one.
          const field = window.matchMedia?.("(pointer: coarse)").matches ? null : menu.querySelector<HTMLElement>("[data-menu-search], input");
          (field ?? (byKeyboard.current ? menuItems(menu)[0] : undefined) ?? menu).focus({ preventScroll: true });
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        onKeyDown={onMenuKeyDown}
      >
        <MenuCloseContext.Provider value={() => setOpen(false)}><MenuLevel>{children}</MenuLevel></MenuCloseContext.Provider>
      </PopoverContent>
    </Popover>
  );
}

const ContextMenuGroup = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} role="group" className={cn("py-1", className)} {...props} />
  )
);
ContextMenuGroup.displayName = "ContextMenuGroup";

const ContextMenuLabel = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { inset?: boolean }
>(({ className, inset, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("px-2 py-1.5 text-xs font-medium text-muted-foreground", inset && "pl-8", className)}
    {...props}
  />
));
ContextMenuLabel.displayName = "ContextMenuLabel";

const ContextMenuSeparator = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} role="separator" className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />
  )
);
ContextMenuSeparator.displayName = "ContextMenuSeparator";

type ContextMenuItemProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  inset?: boolean;
  variant?: "default" | "destructive";
  onSelect?: () => void;
  /** Choosing a row closes its menu. False keeps it open: a toggle, or a row that shows its own progress or error. */
  closeOnSelect?: boolean;
};

const ContextMenuItem = React.forwardRef<HTMLButtonElement, ContextMenuItemProps>(
  ({ className, inset, variant = "default", onClick, onSelect, closeOnSelect = true, disabled, ...props }, ref) => {
    const close = React.useContext(MenuCloseContext);
    return (
      <button
        ref={ref}
        type="button"
        role="menuitem"
        disabled={disabled}
        className={cn(
          // rounded-field (not rounded-control): the control token is a full pill by default, which
          // reads as a lozenge on a hovered menu row — menus share the moderate field radius the
          // filter/select dropdowns use.
          "relative flex w-full select-none items-center gap-2 rounded-field px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [@media(pointer:coarse)]:min-h-10",
          inset && "pl-8",
          variant === "destructive" && "text-destructive-text hover:text-destructive-text focus:text-destructive-text",
          className
        )}
        onClick={(e) => {
          onClick?.(e);
          if (e.defaultPrevented || !onSelect) return;
          onSelect();
          if (closeOnSelect) close?.();
        }}
        {...props}
      />
    );
  }
);
ContextMenuItem.displayName = "ContextMenuItem";

/** A row that is on or off. It keeps the menu open, so several can be set at once. */
const ContextMenuCheckboxItem = React.forwardRef<
  HTMLButtonElement,
  ContextMenuItemProps & { checked?: boolean }
>(({ checked, children, className, ...props }, ref) => (
  <ContextMenuItem ref={ref} role="menuitemcheckbox" aria-checked={!!checked} closeOnSelect={false} className={className} {...props}>
    {children}
    <span className="ml-auto flex size-4 shrink-0 items-center justify-center">
      <CheckMark checked={!!checked} />
    </span>
  </ContextMenuItem>
));
ContextMenuCheckboxItem.displayName = "ContextMenuCheckboxItem";

/**
 * A field at the top of a long menu or submenu, to narrow its rows. Enter takes the first row, the arrows move
 * into them. Mark what is not a result ("Clear all", a footer) with `data-menu-action`: Enter passes it by.
 */
const ContextMenuSearch = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & { value: string; onValueChange: (value: string) => void; hint?: React.ReactNode }
>(({ value, onValueChange, hint, className, onKeyDown, placeholder, ...props }, ref) => (
  <div className="sticky -top-1 z-10 -mx-1 -mt-1 mb-1 flex h-9 items-center gap-2 border-b border-border bg-popover px-3">
    <input
      ref={ref}
      type="text"
      data-menu-search=""
      aria-label={placeholder}
      placeholder={placeholder}
      autoComplete="off"
      spellCheck={false}
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || e.key !== "Enter" || e.nativeEvent.isComposing) return;
        e.preventDefault();
        if (value.trim()) menuItems(menuOf(e.currentTarget)).find((row) => !row.closest("[data-menu-action]"))?.click();
      }}
      className={cn("w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground [@media(pointer:coarse)]:text-base", className)}
      {...props}
    />
    {hint}
  </div>
));
ContextMenuSearch.displayName = "ContextMenuSearch";

/**
 * A menu row's icon. Beside rows that have one (`reserve`), a row without keeps the room for it, so
 * every label in the menu starts at the same place.
 */
function MenuIcon({ icon, reserve = false }: { icon?: IconSource; reserve?: boolean }) {
  if (icon) return <Icon name={icon} size={16} className="shrink-0 text-muted-foreground" />;
  return reserve ? <span aria-hidden="true" data-icon-slot="" className="size-4 shrink-0" /> : null;
}

const ContextMenuSubTrigger = React.forwardRef<HTMLButtonElement, ContextMenuItemProps>(
  ({ children, className, ...props }, ref) => (
    <ContextMenuItem ref={ref} className={className} {...props}>
      {children}
      <ChevronRight className="ml-auto size-4 text-muted-foreground" aria-hidden="true" />
    </ContextMenuItem>
  )
);
ContextMenuSubTrigger.displayName = "ContextMenuSubTrigger";

/**
 * A submenu. It opens beside its row on hover, click, Enter or the right arrow (left closes it), on whichever side
 * has room; the close delay bridges the diagonal mouse path to it. Where neither side has room (a phone) the
 * choices unfold under the row instead.
 */
function ContextMenuSub({
  label,
  icon,
  className,
  style,
  width = 200,
  children,
}: {
  label: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
  /** Panel style override (e.g. themed background/border to match the parent menu). */
  style?: React.CSSProperties;
  width?: number;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState<"beside" | "under" | null>(null);
  const [row, setRow] = React.useState<{ left: number; right: number; top: number } | null>(null);
  const rowRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const closeTimer = React.useRef<number | null>(null);
  const focusFirst = React.useRef(false);
  const rootId = React.useContext(MenuIdContext);
  const siblings = React.useContext(OpenSubContext);
  const size = useSize(panelRef, open === "beside");
  const panelId = React.useId();
  const portal = useDialogPortal();

  const cancelClose = () => {
    if (closeTimer.current != null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  /** Where the submenu can go, or null before the row is on screen. */
  const place = () => {
    // The menu's edges, not the row's: the panel sits against the menu.
    const box = (menuOf(rowRef.current) ?? rowRef.current)?.getBoundingClientRect();
    const own = rowRef.current?.getBoundingClientRect();
    if (!box || !own) return null;
    setRow({ left: box.left, right: box.right, top: own.top });
    return box.right + width + EDGE <= window.innerWidth || box.left - width >= EDGE ? "beside" : "under";
  };
  const close = () => {
    cancelClose();
    setOpen(null);
    if (siblings?.current?.id === panelId) siblings.current = null;
  };
  const show = (keyboard = false) => {
    cancelClose();
    focusFirst.current = keyboard;
    const at = place();
    if (siblings) {
      if (siblings.current && siblings.current.id !== panelId) siblings.current.close();
      const box = menuOf(rowRef.current)?.getBoundingClientRect();
      siblings.current = { id: panelId, close, side: at === "beside" && box ? (box.right + width + EDGE <= window.innerWidth ? "right" : "left") : null };
    }
    setOpen(at);
  };
  /** Opens at once, unless the pointer is only crossing this row on its way to the submenu already open. */
  const enterRow = (event: React.MouseEvent) => {
    cancelClose();
    if (open || place() !== "beside") return;
    const other = siblings?.current;
    const across = other?.side === "right" ? event.movementX : other?.side === "left" ? -event.movementX : 0;
    if (other && across > 0 && across >= Math.abs(event.movementY) / 2) closeTimer.current = window.setTimeout(() => show(), 160);
    else show();
  };
  const scheduleClose = () => {
    cancelClose();
    if (open === "beside") closeTimer.current = window.setTimeout(close, 180);
  };
  React.useEffect(() => cancelClose, []);
  React.useEffect(() => {
    if (!open || !focusFirst.current) return;
    focusFirst.current = false;
    menuItems(panelRef.current)[0]?.focus({ preventScroll: true });
  }, [open]);
  // On a second opening the panel is already there; the effect above only follows a change.
  const enter = () => {
    if (open === "beside") menuItems(panelRef.current)[0]?.focus({ preventScroll: true });
    else show(true);
  };

  const shownWidth = Math.max(size.width, width);
  const fitsRight = row ? row.right + shownWidth + EDGE <= window.innerWidth : true;
  return (
    <div ref={rowRef}
      onMouseEnter={enterRow}
      onMouseLeave={scheduleClose}>
      <ContextMenuSubTrigger
        ref={triggerRef}
        aria-expanded={!!open}
        aria-haspopup="menu"
        aria-controls={open ? panelId : undefined}
        className={cn(open === "beside" && "bg-accent text-accent-foreground", open === "under" && "[&>svg:last-child]:rotate-90")}
        onClick={(e) => {
          if (open === "under") close();
          else if (e.detail === 0) enter();
          else show();
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowRight") return;
          e.preventDefault();
          e.stopPropagation();
          enter();
        }}
      >
        {icon}
        {label}
      </ContextMenuSubTrigger>
      {open === "under" ? <div id={panelId} role="group" className="pl-3"><MenuLevel>{children}</MenuLevel></div> : null}
      {open === "beside" && row ? createPortal(
        <div
          ref={panelRef}
          id={panelId}
          role="menu"
          tabIndex={-1}
          data-menu-flyout={rootId ?? ""}
          className={cn(
            surface,
            "pointer-events-auto fixed max-h-[calc(100dvh-16px)] overflow-y-auto overscroll-contain",
              popupEntrance,
            className
          )}
          style={{
            left: Math.max(EDGE, fitsRight ? row.right - 2 : row.left - shownWidth + 2),
            top: within(row.top - 5, size.height, window.innerHeight),
            minWidth: width,
            ...style,
          }}
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" || (e.target as HTMLElement).closest<HTMLInputElement>("input, textarea")?.value) return;
            e.preventDefault();
            e.stopPropagation();
            triggerRef.current?.focus({ preventScroll: true });
            close();
          }}
        >
          <MenuLevel>{children}</MenuLevel>
        </div>,
        portal ?? document.body
      ) : null}
    </div>
  );
}

const ContextMenuShortcut = ({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) => (
  <span
    className={cn("ml-auto pl-4 text-xs tracking-normal text-muted-foreground", className)}
    {...props}
  />
);
ContextMenuShortcut.displayName = "ContextMenuShortcut";

export {
  MenuIcon,
  ContextMenu,
  ContextMenuButton,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSearch,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  DropdownMenu,
};
