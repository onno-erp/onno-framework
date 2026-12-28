import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { cn } from "../../lib/utils";
import { SectionVariantContext } from "../../lib/section-variant";
import { useDialogPortal } from "./dialog-portal";

const Popover = PopoverPrimitive.Root;
const PopoverAnchor = PopoverPrimitive.Anchor;
const PopoverTrigger = PopoverPrimitive.Trigger;

const PopoverContent = React.forwardRef<
  React.ComponentRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content> & { motion?: "default" | "none" }
>(({ className, align = "start", sideOffset = 4, motion = "default", forceMount, children, ...props }, ref) => {
  const dialogPortal = useDialogPortal();
  return (
    // Around the portal, not inside Content: `asChild` hands Content's props to its only child.
    <SectionVariantContext.Provider value="card">
    <PopoverPrimitive.Portal container={dialogPortal ?? undefined} forceMount={forceMount}>
      <PopoverPrimitive.Content
        ref={ref}
        align={align}
        sideOffset={sideOffset}
        forceMount={forceMount}
        className={cn(
          "z-50 w-auto rounded-card border bg-popover p-4 text-popover-foreground shadow-raised outline-none",
          motion === "default" &&
            "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
          className
        )}
        {...props}
      >
        {children}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
    </SectionVariantContext.Provider>
  );
});
PopoverContent.displayName = PopoverPrimitive.Content.displayName;

export { Popover, PopoverAnchor, PopoverTrigger, PopoverContent };
