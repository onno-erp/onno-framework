import { HelpCircle } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip";
import { cn } from "../../lib/utils";

/**
 * A muted "?" glyph that reveals help text in a tooltip on hover or keyboard focus. Used next to
 * field labels, list column headers, and widget titles to surface an author-supplied hint. Renders
 * nothing when {@code text} is blank, so callers can pass an optional hint unconditionally.
 *
 * <p>It carries its own {@link TooltipProvider} so it works wherever it's mounted — inside a React
 * list, a page, or the form — without depending on a provider higher in the tree.</p>
 */
export function HintIcon({
  text,
  size = 14,
  color,
  className,
}: {
  text?: string | null;
  size?: number;
  color?: string;
  className?: string;
}) {
  if (!text || !text.trim()) return null;
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-onno-hint=""
            aria-label={text}
            // A help affordance, not a form action: never submit, never tab-trap focus styling away.
            // pointer-events-auto: the icon may sit under a wrapper with pointer-events:none (taps
            // falling through to a row's actions); without it the tooltip would never open.
            className={cn(
              "pointer-events-auto inline-flex shrink-0 cursor-help items-center justify-center rounded-full text-muted-foreground/70 outline-none transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
              className
            )}
            style={color ? { color } : undefined}
            onClick={(e) => e.preventDefault()}
          >
            <HelpCircle size={size} aria-hidden="true" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
