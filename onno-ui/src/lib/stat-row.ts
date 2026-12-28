import { createContext } from "react";

/** True inside a `StatRow`: headline-only tiles start at the label's edge, so a row reads as one line of figures. */
export const StatRowContext = createContext(false);
