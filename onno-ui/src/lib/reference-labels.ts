import { createContext, useContext } from "react";
import type { EntityRecord } from "./types";

const ReferenceLabelsContext = createContext<ReadonlyMap<string, string>>(new Map());
/** Hands a record's own reference labels to the pickers drawn from it. */
export const ReferenceLabelsProvider = ReferenceLabelsContext.Provider;

/** The label of `id` when the record on screen came with it, so a picker need not wait for its own read. */
export function useReferenceLabel(id: string | null | undefined): string | undefined {
  const labels = useContext(ReferenceLabelsContext);
  return id ? labels.get(id) : undefined;
}

/** `customer` + `customerDisplay` pairs of a record and of its lines, by referenced id. */
export function referenceLabels(record: EntityRecord | null | undefined): Map<string, string> {
  const labels = new Map<string, string>();
  const read = (row: EntityRecord) => {
    for (const [key, value] of Object.entries(row)) {
      if (Array.isArray(value)) {
        for (const line of value) if (line && typeof line === "object") read(line as EntityRecord);
        continue;
      }
      const label = row[`${key}Display`];
      if (typeof value === "string" && typeof label === "string" && label) labels.set(value, label);
    }
  };
  if (record) read(record);
  return labels;
}
