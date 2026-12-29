import { createPortal } from "react-dom";
import { dialogBackdropClass, DialogPortalContext, useDialogPortal } from "./dialog-portal";
import { createContext, useContext, useRef, useState, useCallback, useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { Drawer } from "vaul";
import { FocusScope } from "@radix-ui/react-focus-scope";
import { useMessages } from "../../providers/messages-provider";
import { useViewport, type Viewport } from "../../lib/viewport";

/**
 * Responsive overlay primitives shared by every faceted control (list filter bar, dashboard time
 * range): phones get a bottom sheet, tablets get a centered modal, and laptop/desktop widths keep
 * anchored popovers/dropdowns.
 */

export type FacetOverlay = "sheet" | "modal" | "popover";

const FacetSheetContext = createContext(false);

const OVERLAY_BY_VIEWPORT: Record<Viewport, FacetOverlay> = { mobile: "sheet", tablet: "modal", desktop: "popover" };

export function useFacetOverlay(): FacetOverlay {
  return OVERLAY_BY_VIEWPORT[useViewport()];
}

export function useTouchLayout(): boolean {
  return useFacetOverlay() !== "popover";
}

/** Keeps the focus in the modal and gives it back to what had it. */
function ModalFocus({ onOpen, children }: { onOpen: () => void; children: ReactNode }) {
  // Read while rendering: an `autoFocus` input inside takes the focus before any effect could look.
  const [opener] = useState(() => document.activeElement);
  return (
    <FocusScope asChild loop trapped
      onMountAutoFocus={(event) => { event.preventDefault(); onOpen(); }}
      onUnmountAutoFocus={(event) => {
        event.preventDefault();
        if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
      }}>
      {children}
    </FocusScope>
  );
}

/**
 * The framed overlay every facet shares on compact layouts. Vaul owns the phone sheet's
 * drag/momentum behavior; tablet gets the same content in a centered modal.
 */
export function FacetSheet({
  label,
  open = true,
  onClose,
  footer,
  children,
}: {
  label: string;
  /** Keep mounted and toggle open so the drawer can finish its exit animation. */
  open?: boolean;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const t = useMessages();
  const overlay = useFacetOverlay();
  const nested = useContext(FacetSheetContext);
  const dialogPortal = useDialogPortal();
  const Root = nested ? Drawer.NestedRoot : Drawer.Root;
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);
  const setContentRef = useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node;
    setPortalContainer(node);
  }, []);
  // Read while rendering, before an `autoFocus` input inside takes the focus.
  const opener = useRef<Element | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) opener.current = document.activeElement;
  wasOpen.current = open;
  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const dialogs = document.querySelectorAll('[role="dialog"]:not([data-state="closed"])');
        if (contentRef.current && dialogs.length && dialogs[dialogs.length - 1] !== contentRef.current) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose, open]);
  if (overlay === "modal") {
    if (!open) return null;
    // Portaled like the sheet: inline, a page's own stacking context would leave its header above the backdrop.
    // The portal takes it away from its trigger in the tab order, so the focus moves in, stays in and returns.
    return createPortal(
      <ModalFocus onOpen={() => contentRef.current?.focus()}>
      <div ref={setContentRef} tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-6 outline-none" role="dialog" aria-modal="true" aria-label={label}>
        <button type="button" tabIndex={-1} aria-label={t("action.close")} className={`absolute inset-0 ${dialogBackdropClass}`} onClick={onClose} />
        <div className="relative flex max-h-[82dvh] w-full max-w-xl flex-col overflow-hidden rounded-card border bg-popover text-popover-foreground shadow-raised outline-none">
          <div className="flex shrink-0 items-center justify-between border-b px-4 py-3">
            <span className="text-sm font-medium">{label}</span>
            <button
              type="button"
              aria-label={t("action.close")}
              onClick={onClose}
              className="grid size-8 place-items-center rounded-md text-muted-foreground outline-none transition hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-4" />
            </button>
          </div>
          <DialogPortalContext.Provider value={portalContainer}><div className="min-h-0 flex-1 overflow-y-auto">{children}</div></DialogPortalContext.Provider>
          {footer ? <div className="flex shrink-0 gap-2 border-t px-4 py-3">{footer}</div> : null}
        </div>
      </div>
      </ModalFocus>,
      dialogPortal ?? document.body,
    );
  }
  return (
    <FacetSheetContext.Provider value={true}><Root open={open} onOpenChange={onOpenChange} direction="bottom" closeThreshold={0.32}>
      <Drawer.Portal>
        <Drawer.Overlay className={`fixed inset-0 z-50 ${dialogBackdropClass}`} />
        <Drawer.Content ref={setContentRef}
          // Vaul leaves the focus on the page. An `autoFocus` input inside has it already.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (!contentRef.current?.contains(document.activeElement)) contentRef.current?.focus({ preventScroll: true });
          }}
          // Back to what opened it, unless the choice made has moved the focus on.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const active = document.activeElement;
            if (active && active !== document.body && !contentRef.current?.contains(active)) return;
            if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
          }}
          className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl border-t bg-popover pb-[max(env(safe-area-inset-bottom),0.75rem)] text-popover-foreground shadow-raised outline-none">
          <Drawer.Handle className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border" />
          <Drawer.Title className="sr-only">{label}</Drawer.Title>
          <div className="flex shrink-0 items-center justify-between px-4 pt-2">
            <span className="text-sm font-medium">{label}</span>
            <button
              type="button"
              aria-label={t("action.close")}
              onClick={onClose}
              className="grid size-8 place-items-center rounded-md text-muted-foreground outline-none transition hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-4" />
            </button>
          </div>
          <DialogPortalContext.Provider value={portalContainer}><div className="min-h-0 flex-1 overflow-y-auto">{children}</div></DialogPortalContext.Provider>
          {footer ? <div className="flex shrink-0 gap-2 border-t px-4 pt-3">{footer}</div> : null}
        </Drawer.Content>
      </Drawer.Portal>
    </Root></FacetSheetContext.Provider>
  );
}

/** The sheet footer's quiet Clear button. */
export function SheetClearButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-11 flex-1 rounded-field border border-input text-sm font-medium text-foreground transition-colors active:bg-accent"
    >
      {children}
    </button>
  );
}

/** The sheet footer's primary Done button. */
export function SheetDoneButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-11 flex-1 rounded-field bg-primary text-sm font-medium text-primary-foreground transition-opacity active:opacity-90"
    >
      {children}
    </button>
  );
}
