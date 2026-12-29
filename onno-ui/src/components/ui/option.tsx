import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

/**
 * A row of a dropdown list (a reference picker, a filter's choices, a palette): the same inset, height,
 * hover and chosen state as a `Select` item or a menu row. Put it on a button or a `role="option"`.
 * `data-active` is the row the keyboard is on.
 */
export const optionRowClass =
  "flex w-full cursor-pointer select-none items-center gap-2 rounded-field px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent data-[active=true]:bg-accent disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent max-md:min-h-11 max-md:gap-3 max-md:px-3";

/** The muted heading over a group of options. */
export function OptionGroupLabel({ className, children }: { className?: string; children: ReactNode }) {
  return <div role="presentation" className={cn("px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground", className)}>{children}</div>;
}

/** What an option list says instead of rows: nothing matched, nothing to choose, loading. */
export function OptionListMessage({ className, children }: { className?: string; children: ReactNode }) {
  return <div role="status" className={cn("flex items-center justify-center gap-2 px-3 py-6 text-center text-sm text-muted-foreground", className)}>{children}</div>;
}
