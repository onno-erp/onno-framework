import { useMemo, useRef, type MouseEvent, type PointerEvent } from "react";

const HOLD_MS = 450;
/** A finger drifting further than this is scrolling. */
const SLOP_PX = 10;

/**
 * Touch-and-hold on list rows: `props(run)` are the handlers of one row. iOS sends no `contextmenu` for
 * a hold, so it is timed here, and the click that follows the lifted finger is swallowed.
 */
export function useLongPress(enabled: boolean) {
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const fired = useRef(false);
  return useMemo(() => {
    const cancel = () => {
      if (press.current) window.clearTimeout(press.current.timer);
      press.current = null;
    };
    return (run: () => void) => enabled ? {
      onPointerDown: (event: PointerEvent) => {
        cancel();
        fired.current = false;
        if (event.pointerType !== "touch" || !event.isPrimary) return;
        press.current = { x: event.clientX, y: event.clientY, timer: window.setTimeout(() => {
          press.current = null;
          fired.current = true;
          navigator.vibrate?.(10);
          run();
        }, HOLD_MS) };
      },
      onPointerMove: (event: PointerEvent) => {
        const at = press.current;
        if (at && Math.hypot(event.clientX - at.x, event.clientY - at.y) > SLOP_PX) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onClickCapture: (event: MouseEvent) => {
        if (!fired.current) return;
        fired.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
    } : {};
  }, [enabled]);
}
