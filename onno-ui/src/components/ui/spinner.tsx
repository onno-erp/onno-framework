import { LoaderCircle } from "lucide-react";
import { cn } from "../../lib/utils";

/** The one busy glyph. Decorative unless `label` names it; the size follows `className` (default 16px). */
export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <LoaderCircle
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("size-4 shrink-0 animate-spin motion-reduce:animate-none", className)}
    />
  );
}
