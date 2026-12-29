import * as React from "react";
import { X } from "lucide-react";
import { cn } from "../../lib/utils";
import { useMessages } from "../../providers/messages-provider";

/**
 * A small icon button inside a field's right edge (clear, open, calendar). Every field uses this one,
 * so the glyph, its hit area and its hover are the same in a date, a reference and a search box.
 */
const FieldButton = React.forwardRef<
  HTMLButtonElement,
  Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "title"> & { label: string }
>(({ label, className, onClick, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    aria-label={label}
    title={label}
    onClick={(event) => {
      // The field itself may be a trigger: its button must not open it as well.
      event.stopPropagation();
      onClick?.(event);
    }}
    className={cn(fieldButtonClass, className)}
    {...props}
  />
));
FieldButton.displayName = "FieldButton";

/** For a control that cannot be a `FieldButton` itself (react-aria's own button). */
export const fieldButtonClass =
  // On a touch screen the target fills the field's height; the glyph stays where it is.
  "relative inline-flex size-6 shrink-0 items-center justify-center rounded-field text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5 [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-x-px [@media(pointer:coarse)]:after:-inset-y-1.5 [@media(pointer:coarse)]:after:content-['']";

/** The "×" that empties a field. Render it only while there is a value to clear. */
const ClearButton = React.forwardRef<
  HTMLButtonElement,
  Omit<React.ComponentProps<typeof FieldButton>, "label" | "children"> & { label?: string }
>(({ label, ...props }, ref) => {
  const t = useMessages();
  return (
    <FieldButton ref={ref} label={label ?? t("ref.clearValue")} data-field-clear="" {...props}>
      <X aria-hidden="true" />
    </FieldButton>
  );
});
ClearButton.displayName = "ClearButton";

export { FieldButton, ClearButton };
