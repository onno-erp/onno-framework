import type { EntityRecord } from "./types";
import { hasUnsavedEdits } from "./dirty-forms";
import { closeRoute } from "./navigation";

/**
 * Whether a posting took the document out of the caller's sight: it succeeded, and its answer holds no
 * record. There is nothing to show or to edit then, and the answer must not be taken for a blank record.
 */
export const isHidden = (answer: EntityRecord | undefined): boolean => answer?.id == null;

/** After a Post or Unpost action: closes the document's screen when it is hidden now, unless it holds unsaved edits. */
export function closeIfHidden(answer: EntityRecord | undefined, name: string, id: string): void {
  if (isHidden(answer) && !hasUnsavedEdits({ kind: "documents", name, id })) closeRoute(`/documents/${name}/${id}`);
}
