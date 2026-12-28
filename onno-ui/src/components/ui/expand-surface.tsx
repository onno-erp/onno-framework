import { useEffect, useRef, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "../../lib/utils";

export interface ExpandSurfaceProps extends Omit<HTMLAttributes<HTMLDivElement>, "hidden"> {
  open: boolean;
  /** `x`: a column that gives its width away (needs `size`); `y`: a row as tall as its content. */
  axis?: "x" | "y";
  /** `x` only: the open width in px. The content always keeps it, so nothing inside reflows or resizes. */
  size?: number;
  /** `x` only: the width left while closed, in px (a gutter). */
  closedSize?: number;
  children: ReactNode;
}

/**
 * A surface that opens and closes in place. Its content never moves or changes size: the room it
 * takes does, so what is beside it slides over it. While closed the content stays mounted (its
 * scroll position and state survive) but cannot be reached or seen.
 *
 * Timing is the theme's: `--resize-dur` and `--resize-ease`, on the surface or any ancestor.
 */
export function ExpandSurface({ open, axis = "x", size, closedSize = 0, className, style, children, ...rest }: ExpandSurfaceProps) {
  const room: CSSProperties = axis === "x"
    ? { width: open ? size : closedSize }
    : { gridTemplateRows: open ? "1fr" : "0fr" };
  return (
    <div {...rest} data-expand-surface={axis} data-state={open ? "open" : "closed"} inert={!open} aria-hidden={!open}
      className={cn("onno-expand-surface", className)} style={{ ...style, ...room }}>
      <div className="onno-expand-surface-content" style={axis === "x" ? { width: size } : undefined}>{children}</div>
    </div>
  );
}

/** The last value that was not empty: what a closing surface keeps showing until it is shut. */
export function useLastPresent<T>(value: T, present: boolean): T {
  const last = useRef(value);
  useEffect(() => { if (present) last.current = value; });
  return present ? value : last.current;
}
