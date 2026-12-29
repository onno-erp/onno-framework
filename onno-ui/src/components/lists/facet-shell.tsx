import { useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn, enumPillStyle } from "../../lib/utils";
import { useMessages } from "../../providers/messages-provider";
import { Badge } from "../ui/badge";
import { buttonVariants } from "../ui/button";
import { FacetSheet, SheetClearButton, SheetDoneButton, useTouchLayout } from "../ui/facet-sheet";
import { optionRowClass } from "../ui/option";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";

/**
 * The chip every filter, the group-by control and the dashboard's time range open from. It is quiet
 * while empty and shows its picked values once it narrows something. Keep this module light: the
 * dashboard loads it without the list.
 */
export const facetTriggerCls = (active: boolean) =>
  cn("onno-facet-trigger", buttonVariants({ variant: "subtle", size: "toolbar" }), active && "border-solid border-input bg-accent text-foreground");

/** A thin rule between a chip's label and its values. */
export function FacetDivider() {
  return <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-border" />;
}

/** A selected value inside a facet trigger; an enum option's color tints it like the pills. */
export function FacetValueBadge({ color, children }: { color?: string; children: ReactNode }) {
  return (
    <Badge variant="secondary" className="rounded-control border-transparent bg-accent px-1 font-normal text-foreground" style={enumPillStyle(color) ?? undefined}>
      {children}
    </Badge>
  );
}

/** Hover hint for a chip; without a hint the chip is left as it is. */
export function FacetTip({ hint, children }: { hint?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip open={!!hint && open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side="bottom">{hint}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** What every facet shares: the chip with its picked values, and the popover or sheet it opens. */
export function FacetShell({ icon: Glyph, label, hint, values, open, onOpenChange, onClear, onDone, panelClear, align = "start", footerLeading, wide, className, children }: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  /** The picked values as badges; null while the facet is empty. */
  values: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onClear?: () => void;
  /** The sheet's Done (it closes the facet afterwards). */
  onDone?: () => void;
  /** The panel has a Clear of its own in the popover. */
  panelClear?: boolean;
  align?: "start" | "end";
  /** A control at the start of the sheet's footer. */
  footerLeading?: ReactNode;
  /** A panel that needs the wider tablet modal. */
  wide?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const t = useMessages();
  const touch = useTouchLayout();
  const trigger = (
    <button type="button" className={facetTriggerCls(values != null)} onClick={touch ? () => onOpenChange(true) : undefined}>
      <Glyph className="size-3.5 shrink-0 opacity-60" />
      <span className="whitespace-nowrap">{label}</span>
      {values != null ? <><FacetDivider />{values}</> : null}
    </button>
  );
  if (touch) {
    return (
      <>
        {trigger}
        <FacetSheet open={open} label={label} wide={wide} onClose={() => onOpenChange(false)} footer={
          <>
            {footerLeading}
            {onClear ? <SheetClearButton onClick={() => { onClear(); onOpenChange(false); }}>{t("list.clear")}</SheetClearButton> : null}
            <SheetDoneButton onClick={() => { onDone?.(); onOpenChange(false); }}>{t("list.done")}</SheetDoneButton>
          </>}>
          {children}
        </FacetSheet>
      </>
    );
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <FacetTip hint={hint}><PopoverTrigger asChild>{trigger}</PopoverTrigger></FacetTip>
      <PopoverContent align={align} className={className}>
        {children}
        {values != null && onClear && !panelClear ? (
          <div className="-mx-1 -mb-1 mt-1 border-t border-border p-1">
            <button type="button" onClick={onClear} className={cn(optionRowClass, "justify-center text-xs text-muted-foreground")}>{t("list.clear")}</button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
