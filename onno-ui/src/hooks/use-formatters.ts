import { useMemo } from "react";
import { createFormatters } from "../lib/format";
import { useAppLocale } from "../providers/messages-provider";

/** Display formatters bound to the configured app locale, or the runtime locale by default. */
export function useFormatters() {
  const locale = useAppLocale();
  return useMemo(() => createFormatters(locale), [locale]);
}
