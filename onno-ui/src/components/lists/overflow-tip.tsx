import { useEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";

const DELAY_MS = 450;

/**
 * Gives every cut-off text inside it (a `.truncate` that does not fit) its full text on hover, without
 * a tooltip per cell, and a `data-tip` element the text it names. A control that explains itself keeps
 * its own tooltip.
 */
export function OverflowTip({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<{ text: string; left: number; top: number; width: number; height: number } | null>(null);
  const timer = useRef(0);
  const over = useRef<Element | null>(null);
  const hide = () => {
    window.clearTimeout(timer.current);
    over.current = null;
    setTip(null);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!tip) return;
    // The text moves away under a scroll; the tooltip would stay behind.
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [tip]);
  const onPointerOver = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    const target = event.target instanceof Element ? event.target.closest("[data-tip], .truncate") : null;
    if (target === over.current) return;
    hide();
    if (!(target instanceof HTMLElement)) return;
    if (!target.dataset.tip && (target.scrollWidth <= target.clientWidth || target.closest("button, [title]"))) return;
    over.current = target;
    timer.current = window.setTimeout(() => {
      const text = target.dataset.tip || target.textContent?.trim();
      if (!text || !target.isConnected) return;
      const { left, top, width, height } = target.getBoundingClientRect();
      setTip({ text, left, top, width, height });
    }, DELAY_MS);
  };
  return (
    <div className="contents" onPointerOver={onPointerOver} onPointerLeave={hide} onPointerDown={hide} onFocus={(event: FocusEvent) => { if (tip && event.target !== over.current) hide(); }}>
      {children}
      {tip ? (
        <TooltipProvider>
          <Tooltip open>
            <TooltipTrigger asChild>
              <span aria-hidden="true" className="pointer-events-none fixed" style={{ left: tip.left, top: tip.top, width: tip.width, height: tip.height }} />
            </TooltipTrigger>
            <TooltipContent side="top" align="start" className="pointer-events-none max-w-sm whitespace-pre-wrap break-words">{tip.text}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : null}
    </div>
  );
}
