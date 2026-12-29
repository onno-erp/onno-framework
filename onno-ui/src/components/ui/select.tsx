import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { ChevronDown, ChevronUp } from "lucide-react";
import { CheckMark } from "./checkbox";
import { ClearButton } from "./field-button";
import { fieldFrameClass } from "./field-frame";
import { optionRowClass } from "./option";
import { Drawer } from "vaul";
import { popupEntrance } from "./popup-motion";
import { cn } from "../../lib/utils";
import { useFacetOverlay } from "./facet-sheet";
import { useMessages } from "../../providers/messages-provider";
import { dialogBackdropClass, useDialogPortal } from "./dialog-portal";

const SelectOpenContext = React.createContext<{
  drawerOpen: boolean;
  setOpen: (open: boolean) => void;
  disabled: boolean;
}>({ drawerOpen: false, setOpen: () => {}, disabled: false });

const Select = ({ open: openProp, defaultOpen, onOpenChange, ...props }: React.ComponentPropsWithoutRef<typeof SelectPrimitive.Root>) => {
  const overlay = useFacetOverlay();
  const framedOverlay = overlay !== "popover";
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen ?? false);
  const requestedOpen = openProp ?? uncontrolledOpen;
  const [mountedOpen, setMountedOpen] = React.useState(requestedOpen);
  const [drawerOpen, setDrawerOpen] = React.useState(requestedOpen);
  const closeTimer = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (!framedOverlay) {
      setMountedOpen(requestedOpen);
      setDrawerOpen(requestedOpen);
      return;
    }
    if (requestedOpen) {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
      setMountedOpen(true);
      requestAnimationFrame(() => setDrawerOpen(true));
      return;
    }
    setDrawerOpen(false);
    closeTimer.current = window.setTimeout(() => {
      setMountedOpen(false);
      closeTimer.current = null;
    }, 260);
    return () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    };
  }, [requestedOpen, framedOverlay]);

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (openProp === undefined) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange, openProp]
  );

  return (
    <SelectOpenContext.Provider value={{ drawerOpen, setOpen, disabled: !!props.disabled }}>
      <SelectPrimitive.Root open={framedOverlay ? mountedOpen : requestedOpen} onOpenChange={setOpen} {...props} />
    </SelectOpenContext.Provider>
  );
};
const SelectGroup = SelectPrimitive.Group;
const SelectValue = SelectPrimitive.Value;

/** Shared closed-trigger geometry for enum selects and searchable reference pickers. */
export const selectTriggerClassName =
  cn(fieldFrameClass, "flex h-9 w-full items-center justify-between gap-2 whitespace-nowrap px-3 py-2");

const SelectTrigger = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger> & {
    /** Shows a clear button in the field; null while a clearable field has no value to clear. */
    onClear?: (() => void) | null;
  }
>(({ className, children, onClear, ...props }, ref) => {
  const own = React.useRef<HTMLButtonElement | null>(null);
  // `disabled` may sit on the Select as well as on its trigger.
  const { disabled } = React.useContext(SelectOpenContext);
  const clearable = !!onClear && !props.disabled && !disabled;
  React.useImperativeHandle(ref, () => own.current!, []);
  const trigger = (
    <SelectPrimitive.Trigger
      ref={own}
      className={cn(
        selectTriggerClassName,
        "[&>span]:line-clamp-1",
        className
      )}
      {...props}
    >
      {children}
      {/* Keeps the label clear of the button laid over the field: a button may not hold another. */}
      {clearable ? <i aria-hidden="true" className="ml-auto w-6 shrink-0" /> : null}
      <SelectPrimitive.Icon asChild>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
  // A field that can be cleared keeps its wrapper while empty, so clearing never remounts the trigger.
  return onClear === undefined ? trigger : (
    <div className="relative min-w-0">
      {trigger}
      {clearable ? (
        <span className="absolute inset-y-0 right-8 flex items-center">
          <ClearButton onClick={() => { onClear(); own.current?.focus(); }} />
        </span>
      ) : null}
    </div>
  );
});
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

const SelectScrollUpButton = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.ScrollUpButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollUpButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollUpButton
    ref={ref}
    className={cn("flex cursor-default items-center justify-center py-1", className)}
    {...props}
  >
    <ChevronUp className="h-4 w-4" />
  </SelectPrimitive.ScrollUpButton>
));
SelectScrollUpButton.displayName = SelectPrimitive.ScrollUpButton.displayName;

const SelectScrollDownButton = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.ScrollDownButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollDownButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollDownButton
    ref={ref}
    className={cn("flex cursor-default items-center justify-center py-1", className)}
    {...props}
  >
    <ChevronDown className="h-4 w-4" />
  </SelectPrimitive.ScrollDownButton>
));
SelectScrollDownButton.displayName = SelectPrimitive.ScrollDownButton.displayName;

const SelectContent = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ className, children, position = "popper", ...props }, ref) => {
  const t = useMessages();
  const overlay = useFacetOverlay();
  const dialogPortal = useDialogPortal();
  const { drawerOpen, setOpen } = React.useContext(SelectOpenContext);
  if (overlay === "sheet") {
    return (
      <Drawer.Root open={drawerOpen} onOpenChange={setOpen} direction="bottom" closeThreshold={0.32}>
        <Drawer.Portal container={dialogPortal ?? undefined}>
          <Drawer.Overlay className={cn("fixed inset-0 z-50", dialogBackdropClass)} />
          <Drawer.Content asChild>
            <SelectPrimitive.Content
              ref={ref}
              className={cn(
                "fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] w-full min-w-0 overflow-hidden rounded-b-none rounded-t-2xl border border-x-0 border-b-0 bg-popover pb-[max(env(safe-area-inset-bottom),0.75rem)] text-popover-foreground shadow-raised outline-none",
                className
              )}
              position="item-aligned"
              {...props}
            >
              <Drawer.Handle className="mx-auto mt-2 h-1 w-10 rounded-full bg-border" />
              <Drawer.Title className="sr-only">{t("select.option")}</Drawer.Title>
              <SelectScrollUpButton />
              <SelectPrimitive.Viewport className="max-h-[calc(85dvh-3rem)] p-2">
                {children}
              </SelectPrimitive.Viewport>
              <SelectScrollDownButton />
            </SelectPrimitive.Content>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    );
  }
  if (overlay === "modal") {
    // Radix's Select.Portal renders its child asChild, so the backdrop and the content need one
    // wrapper: two children throw React.Children.only and take down the whole island. The portal
    // stays mounted while the select is closed, so the backdrop must follow the open state itself
    // or it would cover the page (or the dialog) and swallow every press.
    return (
      <SelectPrimitive.Portal container={dialogPortal ?? undefined}>
        <div>
          {drawerOpen ? (
            <button
              type="button"
              aria-label={t("action.close")}
              className={cn("fixed inset-0 z-50", dialogBackdropClass)}
              onClick={() => setOpen(false)}
            />
          ) : null}
          <SelectPrimitive.Content
            ref={ref}
            className={cn(
              "fixed left-1/2 top-1/2 z-50 max-h-[82dvh] w-[min(28rem,calc(100vw-3rem))] min-w-0 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-card border bg-popover text-popover-foreground shadow-raised outline-none",
              className
            )}
            position="item-aligned"
            {...props}
          >
            <SelectScrollUpButton />
            <SelectPrimitive.Viewport className="max-h-[calc(82dvh-2rem)] p-2">
              {children}
            </SelectPrimitive.Viewport>
            <SelectScrollDownButton />
          </SelectPrimitive.Content>
        </div>
      </SelectPrimitive.Portal>
    );
  }
  return (
    <SelectPrimitive.Portal container={dialogPortal ?? undefined}>
      <SelectPrimitive.Content
        ref={ref}
        className={cn(
          "relative z-50 max-h-[min(24rem,var(--radix-select-content-available-height))] min-w-[8rem] max-w-[calc(100vw-1rem)] overflow-hidden rounded-card border bg-popover text-popover-foreground shadow-raised",
          popupEntrance,
          position === "popper" &&
            "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
          className
        )}
        position={position}
        {...props}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.Viewport
          className={cn(
            "p-1",
            position === "popper" &&
              "h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)]"
          )}
        >
          {children}
        </SelectPrimitive.Viewport>
        <SelectScrollDownButton />
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
});
SelectContent.displayName = SelectPrimitive.Content.displayName;

const SelectItem = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    className={cn(
      optionRowClass,
      "focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
      className
    )}
    {...props}
  >
    <SelectPrimitive.ItemText className="flex min-w-0 items-center">{children}</SelectPrimitive.ItemText>
    <SelectPrimitive.ItemIndicator aria-hidden="true" className="ml-auto shrink-0 pl-2"><CheckMark checked /></SelectPrimitive.ItemIndicator>
  </SelectPrimitive.Item>
));
SelectItem.displayName = SelectPrimitive.Item.displayName;

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectTrigger,
  SelectValue,
};
