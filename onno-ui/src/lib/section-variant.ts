import { createContext } from "react";

/** `card` is a bordered island on a page; `plain` is a titled block on the surface it sits on. */
export type SectionVariant = "card" | "plain";

/** The variant a `Section` takes where it does not say: a stacked outlet makes its sections plain. */
export const SectionVariantContext = createContext<SectionVariant>("card");
