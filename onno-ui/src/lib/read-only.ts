import { createContext, useContext } from "react";

/** Application policy, independent of the current user's per-record permissions. */
export const ReadOnlyContext = createContext(false);
export const useAppReadOnly = () => useContext(ReadOnlyContext);
