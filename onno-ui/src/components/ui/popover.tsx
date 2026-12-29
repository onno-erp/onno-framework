import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { popupEntrance } from "./popup-motion";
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
        // Never flush with the window's edge.
        collisionPadding={8}
        forceMount={forceMount}
        className={cn(
          "z-50 w-auto rounded-card border bg-popover p-4 text-popover-foreground shadow-raised outline-none",
          motion === "default" &&
            popupEntrance,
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
