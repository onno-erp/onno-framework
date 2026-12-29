import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * The pill behind the selected option of a row of choices (`Segmented`, the phone's tab bar): it glides to
 * the option's measured place when the selection changes, and snaps on first paint, on resize and under
 * reduced motion. The pill is an element with the `t-tabs-pill` class inside the options' positioned parent.
 */
export function useSlidingPill<T extends string>(value: T, count: number) {
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const optionRefs = useRef(new Map<T, HTMLButtonElement>());
  const valueRef = useRef(value);
  const positionedRef = useRef(false);
  valueRef.current = value;

  const movePill = useCallback((next: T, animate: boolean) => {
    const option = optionRefs.current.get(next);
    const pill = pillRef.current;
    if (!option || !pill) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!animate || reduceMotion) {
      const previousTransition = pill.style.transition;
      pill.style.transition = "none";
      pill.style.transform = `translateX(${option.offsetLeft}px)`;
      pill.style.width = `${option.offsetWidth}px`;
      void pill.offsetWidth;
      pill.style.transition = previousTransition;
      return;
    }
    pill.style.transform = `translateX(${option.offsetLeft}px)`;
    pill.style.width = `${option.offsetWidth}px`;
  }, []);

  // The first position must snap into place; later controlled value changes animate. Keeping the
  // selected value controlled means SDK consumers retain exactly the same public API.
  useLayoutEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      movePill(value, positionedRef.current);
      positionedRef.current = true;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [movePill, value]);

  // Labels can change width independently of selection (for example "All 12" → "All 13").
  // Re-snap on geometry changes so the pill never drifts or performs an incidental resize tween.
  useLayoutEffect(() => {
    const snap = () => movePill(valueRef.current, false);
    window.addEventListener("resize", snap);
    if (typeof ResizeObserver === "undefined") {
      return () => window.removeEventListener("resize", snap);
    }
    const observer = new ResizeObserver(snap);
    for (const option of optionRefs.current.values()) observer.observe(option);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", snap);
    };
  }, [movePill, count]);

  const optionRef = useCallback((option: T) => (element: HTMLButtonElement | null) => {
    if (element) optionRefs.current.set(option, element);
    else optionRefs.current.delete(option);
  }, []);
  return { pillRef, optionRef, movePill };
}
