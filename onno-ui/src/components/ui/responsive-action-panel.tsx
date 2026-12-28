import { useState, cloneElement, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { Popover, PopoverTrigger, PopoverContent } from "./popover";
import { FacetSheet, SheetDoneButton, useFacetOverlay } from "./facet-sheet";
import { useMessages } from "../../providers/messages-provider";
import { cn } from "../../lib/utils";

/** One action surface: anchored on desktop, modal on tablet, sheet on phone. */
export function ResponsiveActionPanel({label, trigger, children, open: controlledOpen, onOpenChange, align = "end", presentation = "controls"}: {
  presentation?: "controls" | "actions";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- any element that accepts trigger props
  label: string; trigger: ReactElement<any>; children: ReactNode;
  open?: boolean; onOpenChange?: (open: boolean) => void; align?: "start" | "center" | "end";
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  const setOpen = (next: boolean) => {setLocalOpen(next);onOpenChange?.(next);};
  const overlay = useFacetOverlay();
  const t = useMessages();
  const actions = presentation === "actions";
  const content = actions ? (
    <div className={cn(
      "flex flex-col [&>button]:h-auto [&>button]:w-full [&>button]:justify-start [&>button]:gap-2 [&>button]:px-2 [&>button]:py-1.5 [&>button_svg]:size-4",
      "[&>button]:rounded-field [&>button]:border-0 [&>button]:bg-transparent [&>button]:text-left [&>button]:text-sm [&>button]:font-normal [&>button]:text-popover-foreground",
      "[&>button:hover]:bg-accent [&>button:hover]:text-accent-foreground [&>button:focus-visible]:bg-accent [&>button:focus-visible]:text-accent-foreground [&>button:focus-visible]:ring-0",
      overlay !== "popover" && "[&>button]:min-h-11"
    )}>
      {children}
    </div>
  ) : children;
  if (overlay === "popover") return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>{trigger}</PopoverTrigger>
    <PopoverContent align={align} aria-label={label} className={cn(
      "flex w-auto max-w-[calc(100vw-2rem)] flex-col",
      actions ? "min-w-48 p-1 shadow-lg" : "gap-2 p-2"
    )}>{content}</PopoverContent>
  </Popover>;
  return <>
    {cloneElement(trigger, {
      // Compose with the trigger's own handler (as Radix's asChild trigger does on desktop).
      onClick: (e: MouseEvent) => { trigger.props.onClick?.(e); if (!e.defaultPrevented) setOpen(true); },
      "aria-expanded": open, "aria-haspopup": "dialog",
    })}
    <FacetSheet label={label} open={open} onClose={()=>setOpen(false)} footer={!actions ? <SheetDoneButton onClick={()=>setOpen(false)}>{t("list.done")}</SheetDoneButton> : undefined}>
      <div className="flex flex-col gap-2 p-3">{content}</div>
    </FacetSheet>
  </>;
}
