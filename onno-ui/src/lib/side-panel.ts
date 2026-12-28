import { createContext, type ReactNode } from "react";

/** A panel beside the workspace (the agent chat) and the workspace itself, sharing the screen's width. */
export const SidePanel = createContext<{
  /**
   * The width, in pixels, the panel takes (0: none). The workspace shrinks by that much, and opens a
   * record in place of the list instead of beside it when both would be cramped.
   */
  width: number;
  /** The workspace reports how many columns it shows; the panel floats when they need the room. */
  onColumns: (count: number) => void;
  /** The agent strip; the desktop shell draws it on the canvas under the content panels. */
  strip?: ReactNode;
}>({ width: 0, onColumns: () => {} });
/** The narrowest shell, sidebar included, that still fits a list and a record side by side. */
export const TWO_COLUMN_WIDTH = 1100;
