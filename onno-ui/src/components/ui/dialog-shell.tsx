import { SectionVariantContext } from "../../lib/section-variant";
import { useCallback, useId, useState, type ReactNode } from "react";
import { CheckCircle2, CircleX, Info, TriangleAlert, X } from "lucide-react";
import {
  Dialog,
  Heading,
  Modal,
  ModalOverlay,
} from "react-aria-components";
import { cn } from "../../lib/utils";
import { Button } from "./button";
import { dialogBackdropClass, DialogPortalContext, useOutsidePressGuard } from "./dialog-portal";
import type { FeedbackSeverity } from "../../lib/types";
import { useMessages } from "../../providers/messages-provider";

export type DialogShellSize = "sm" | "md" | "lg" | "xl";

const sizeClass: Record<DialogShellSize, string> = {
  sm: "sm:max-w-md",
  md: "sm:max-w-xl",
  lg: "sm:max-w-3xl",
  xl: "sm:max-w-5xl",
};

const toneClass: Record<FeedbackSeverity, string> = {
  info: "text-muted-foreground",
  success: "text-success-text",
  warning: "text-warning-text",
  error: "text-destructive-text",
};

const toneIcon = {
  info: Info,
  success: CheckCircle2,
  warning: TriangleAlert,
  error: CircleX,
};

/**
 * Whether content is scrolled out of view above or below. The header and the footer draw their
 * hairline only then: a dialog whose content fits is one uninterrupted surface.
 */
function useHiddenEdges() {
  const [edges, setEdges] = useState({ above: false, below: false });
  const ref = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const measure = () => {
      const above = element.scrollTop > 0;
      const below = element.scrollTop + element.clientHeight < element.scrollHeight - 1;
      setEdges((prev) => prev.above === above && prev.below === below ? prev : { above, below });
    };
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    // The body changes size with the window, its content with what is loaded or typed.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    if (element.firstElementChild) observer?.observe(element.firstElementChild);
    return () => {
      element.removeEventListener("scroll", measure);
      observer?.disconnect();
      setEdges({ above: false, below: false });
    };
  }, []);
  return [ref, edges] as const;
}

/**
 * Canonical accessible modal shell for action forms, confirmations, and action feedback.
 * React Aria owns focus containment, focus restoration, Escape and backdrop dismissal.
 *
 * One flat surface: an optional glyph, the title and its description, the content, then the actions
 * at the bottom right. The glyph shows for a success, warning or error `tone`, or when `icon` is
 * given; a plain form has none. Give the secondary action `variant="ghost"`.
 */
export function DialogShell({
  open = true,
  onOpenChange,
  title,
  description,
  tone = "info",
  size = "md",
  icon,
  dismissable = true,
  footer,
  children,
  fill = false,
  role = "dialog",
}: {
  open?: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string | null;
  tone?: FeedbackSeverity;
  size?: DialogShellSize;
  icon?: ReactNode;
  dismissable?: boolean;
  footer?: ReactNode;
  children?: ReactNode;
  /**
   * The body is a pane of its own (a list that scrolls itself, edge to edge) in a dialog of fixed
   * height, the whole screen on a phone. The content lays itself out in a column.
   */
  fill?: boolean;
  role?: "dialog" | "alertdialog";
}) {
  const t = useMessages();
  const titleId = useId();
  const descriptionId = useId();
  const ToneIcon = toneIcon[tone];
  const glyph = icon ?? (tone === "info" ? null : <ToneIcon aria-hidden="true" />);
  const [bodyRef, hidden] = useHiddenEdges();
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);
  const shouldCloseOnInteractOutside = useOutsidePressGuard(open, portalContainer);

  return (
    <ModalOverlay
      isOpen={open}
      onOpenChange={onOpenChange}
      isDismissable={dismissable}
      shouldCloseOnInteractOutside={shouldCloseOnInteractOutside}
      className={({ isEntering, isExiting }) =>
        cn(
          "fixed inset-0 z-[70] flex items-center justify-center p-4",
          dialogBackdropClass,
          fill && "max-md:p-0",
          "motion-reduce:transition-none",
          isEntering && "animate-in fade-in duration-150 motion-reduce:animate-none",
          isExiting && "animate-out fade-out duration-100 motion-reduce:animate-none"
        )
      }
    >
      <Modal
        className={({ isEntering, isExiting }) =>
          cn(
            "flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-visible text-card-foreground outline-none sm:max-h-[88dvh]",
            sizeClass[size],
            fill && "h-[min(46rem,88dvh)] max-md:h-dvh max-md:max-h-none max-md:max-w-none",
            "motion-reduce:transition-none",
            isEntering && "animate-in slide-in-from-bottom-3 zoom-in-95 duration-150 motion-reduce:animate-none",
            isExiting && "animate-out slide-out-to-bottom-2 zoom-out-95 duration-100 motion-reduce:animate-none"
          )
        }
      >
        <DialogPortalContext.Provider value={portalContainer}>
          {/* A dialog is its own surface: a section in it does not inherit the outlet it was opened from. */}
          <SectionVariantContext.Provider value="card">
          <Dialog
            role={role}
            aria-labelledby={titleId}
            aria-describedby={description ? descriptionId : undefined}
            className={cn("flex min-h-0 flex-1 flex-col overflow-hidden rounded-card border border-border bg-popover shadow-raised outline-none",
              fill && "max-md:rounded-none max-md:border-0")}
          >
            {({ close }) => (
              <>
              <header className={cn(
                "relative shrink-0 border-b px-6 pt-6 transition-colors",
                children || footer ? "pb-4" : "pb-6",
                hidden.above ? "border-border" : "border-transparent"
              )}>
                {glyph ? (
                  <div className={cn("mb-4 flex [&_svg]:size-6 [&_svg]:stroke-[1.75]", toneClass[tone])}>{glyph}</div>
                ) : null}
                <Heading id={titleId} slot="title"
                  className={`break-words text-dialog font-medium text-foreground ${dismissable && !glyph ? "pr-8" : ""}`}>
                  {title}
                </Heading>
                {description ? (
                  <p id={descriptionId} className="mt-1.5 break-words text-sm leading-relaxed text-muted-foreground">
                    {description}
                  </p>
                ) : null}
                {dismissable ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={close}
                    tooltip={t("action.close")}
                    aria-label={t("action.close")}
                    className="absolute right-4 top-5 size-8 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                ) : null}
              </header>
              {children && fill ? (
                <div className="flex min-h-0 flex-1 flex-col">{children}</div>
              ) : children ? (
                <div ref={bodyRef} className={cn("min-h-0 flex-1 overflow-y-auto px-6 pt-1", footer ? "pb-3" : "pb-6")}>
                  <div>{children}</div>
                </div>
              ) : null}
              {footer ? (
                <footer className={cn(
                  "flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-6 pb-5 pt-3 transition-colors",
                  hidden.below || fill ? "border-border" : "border-transparent"
                )}>
                  {footer}
                </footer>
              ) : null}
              </>
            )}
          </Dialog>
          </SectionVariantContext.Provider>
          <div ref={setPortalContainer} className="contents" />
        </DialogPortalContext.Provider>
      </Modal>
    </ModalOverlay>
  );
}
