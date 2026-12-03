import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control text-sm font-medium ring-offset-background transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: "border border-input bg-background hover:bg-accent hover:text-accent-foreground",
        subtle: "border border-input bg-transparent text-muted-foreground hover:border-solid hover:bg-accent hover:text-foreground",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      outlineStyle: {
        auto: "",
        solid: "border border-solid hover:border-solid",
        dashed: "border border-dashed hover:border-dashed",
        dotted: "border border-dotted hover:border-dotted",
        none: "border-0",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 rounded-control px-3",
        toolbar: "h-8 shrink-0 gap-1.5 rounded-control px-3 text-xs",
        lg: "h-11 rounded-control px-8",
        icon: "h-10 w-10",
      },
    },
    compoundVariants: [{ variant: "subtle", outlineStyle: "auto", className: "border-solid" }],
    defaultVariants: { variant: "default", size: "default", outlineStyle: "auto" },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /**
   * What the button does, shown on hover and keyboard focus (the same bubble as the "?" hint).
   * Say the effect, not the label again: "Post the order and write its stock movements". It also
   * shows on a disabled button, so it can say why. An icon-only button with no `aria-label` uses a
   * text tooltip as its accessible name. Pass `false` when the label already says everything
   * (Cancel, Close): `onno/button-tooltip` warns on a Button with neither.
   */
  tooltip?: React.ReactNode | false;
  /** Which side of the button the tooltip opens on (default top). */
  tooltipSide?: "top" | "right" | "bottom" | "left";
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, outlineStyle, asChild = false, tooltip, tooltipSide, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    const hasTooltip = tooltip != null && tooltip !== false && tooltip !== "";
    const label = hasTooltip && typeof tooltip === "string" && size === "icon" && !props["aria-label"] && !props["aria-labelledby"]
      ? tooltip : undefined;
    const button = (
      <Comp
        aria-label={label}
        // A disabled button normally takes no pointer events; with a tooltip it keeps hover (a
        // disabled control still swallows clicks), because that is when "why can't I?" matters.
        // No wrapper element: one would remount the button whenever `disabled` flips.
        className={cn(buttonVariants({ variant, size, outlineStyle, className }),
          hasTooltip && "disabled:pointer-events-auto disabled:cursor-not-allowed")}
        ref={ref}
        {...props}
      />
    );
    if (!hasTooltip) return button;
    return (
      <TooltipProvider delayDuration={400}>
        <Tooltip>
          <TooltipTrigger asChild>
            {button}
          </TooltipTrigger>
          <TooltipContent side={tooltipSide}>{tooltip}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
