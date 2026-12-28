import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * Whether a record's sticky bar still has {@code min} pixels for its title (with Back in them) beside the
 * buttons. Their labels are as long as the language makes them. Once the title is short of room the answer
 * stays "no" until the bar itself is wide enough, so taking a button away cannot bring it straight back.
 */
export function useRoomForTitle(root: RefObject<HTMLElement | null>, enabled: boolean, min = 120): boolean {
  const [room, setRoom] = useState(true);
  const needed = useRef(0);
  useLayoutEffect(() => {
    const title = enabled ? root.current?.querySelector<HTMLElement>("[data-record-header] [data-onno-page-header]") : null;
    const bar = title?.parentElement;
    if (!title || !bar) return;
    const measure = () => {
      // A hidden page (another tab) measures nothing.
      if (!bar.clientWidth) return;
      setRoom((now) => {
        if (!now) return bar.clientWidth >= needed.current;
        if (title.offsetWidth >= min) return true;
        needed.current = bar.clientWidth + min - title.offsetWidth;
        return false;
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(title);
    return () => observer.disconnect();
  }, [root, enabled, min]);
  return room;
}
