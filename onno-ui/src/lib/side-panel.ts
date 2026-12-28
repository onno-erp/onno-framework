import { createContext } from "react";

/**
 * The width, in pixels, a panel beside the workspace takes from it (0: none). The workspace shrinks by
 * that much, and opens a record in place of the list instead of beside it when both would be cramped.
 */
export const SidePanelWidth = createContext(0);
/** The narrowest shell, sidebar included, that still fits a list and a record side by side. */
export const TWO_COLUMN_WIDTH = 1100;
