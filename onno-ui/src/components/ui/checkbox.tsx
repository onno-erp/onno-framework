import * as React from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { Check, Minus } from "lucide-react";
import { cn } from "../../lib/utils";

const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>
>(({ className, ...props }, ref) => (
  <CheckboxPrimitive.Root
    ref={ref}
    data-slot="checkbox"
    className={cn(
      "peer h-4 w-4 shrink-0 rounded-[4px] border border-input shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground dark:bg-input/30 dark:aria-invalid:ring-destructive/40 dark:data-[state=checked]:bg-primary dark:data-[state=indeterminate]:bg-primary",
      className
    )}
    {...props}
  >
    <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="grid place-content-center text-current">
      {props.checked === "indeterminate" ? <Minus className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
    </CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
));
Checkbox.displayName = CheckboxPrimitive.Root.displayName;

/**
 * The Checkbox's mark on its own, for menu rows and option lists that draw their own box or none:
 * it draws itself in when set and fades out when cleared, exactly like the Checkbox; one already set
 * when its menu opens is simply there. Decorative; the row carries the state (`aria-checked`, `aria-pressed`, `aria-selected`).
 */
function CheckMark({ checked, className }: { checked: boolean; className?: string }) {
  // Stay mounted once drawn, so clearing can animate; a row never checked renders nothing.
  const [initial] = React.useState(checked);
  const [changed, setChanged] = React.useState(false);
  if (checked !== initial && !changed) setChanged(true);
  if (!checked && !initial && !changed) return null;
  return (
    <span
      aria-hidden="true"
      data-slot="checkbox-indicator"
      data-state={checked ? "checked" : "unchecked"}
      data-initial={changed ? undefined : ""}
      className={cn("grid size-4 shrink-0 place-content-center", className)}
    >
      <Check className="size-full" />
    </span>
  );
}

export { Checkbox, CheckMark };
