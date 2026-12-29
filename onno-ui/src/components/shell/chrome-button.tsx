import * as React from "react";
import { cn } from "../../lib/utils";
import { Button, type ButtonProps } from "../ui/button";

/**
 * An icon button that lies on the canvas (the sidebar toggle, Back and Forward, the "+" after the
 * tabs, the bell): 28px, the workspace tabs' radius and hover. Its tooltip names it.
 */
export const ChromeButton = React.forwardRef<HTMLButtonElement, Omit<ButtonProps, "size" | "variant" | "tooltip"> & { label: string; tooltip?: string }>(
  ({ label, tooltip = label, className, ...props }, ref) => (
    <Button ref={ref} type="button" variant="ghost" size="icon" aria-label={label} tooltip={tooltip} tooltipSide="bottom"
      className={cn("size-7 shrink-0 rounded-field text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:ring-offset-0 data-[state=open]:bg-foreground/5 data-[state=open]:text-foreground", className)}
      {...props} />
  )
);
ChromeButton.displayName = "ChromeButton";
