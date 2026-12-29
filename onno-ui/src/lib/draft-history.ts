import { useEffect, useRef, type RefObject } from "react";
import type { useFormDirty } from "./dirty-forms";
import { registerDraft } from "./undo";

/** Keystrokes in one field closer together than this are one step. */
const TYPING_MS = 1000;
const LIMIT = 100;

type Part = Record<string, unknown>;

/** The one key whose value differs, "" when nothing does, undefined when several do. */
function changedKey(before: readonly Part[], after: readonly Part[]): string | undefined {
  const changed = before.flatMap((part, i) => [...new Set([...Object.keys(part), ...Object.keys(after[i])])]
    .filter((key) => part[key] !== after[i][key]).map((key) => `${i}.${key}`));
  return changed.length > 1 ? undefined : changed[0] ?? "";
}

/** Whether `after` is `before` with one value typed over: rows added or removed are never typing. */
function isTyping(before: readonly Part[], after: readonly Part[]): boolean {
  return before.every((part, i) => Object.keys(part).every((key) => {
    const [a, b] = [part[key], after[i][key]];
    return !Array.isArray(a) || !Array.isArray(b) || a.length === b.length;
  }));
}

/**
 * Undo for a form's edits before they are saved. `state` is what the form edits, as objects replaced on
 * every change. Edits count from the moment the form is dirty; saving or reloading starts over.
 */
export function useDraftHistory<T extends readonly [Part, ...Part[]]>({ state, enabled, root, dirty, restore }: {
  state: T;
  enabled: boolean;
  root: RefObject<HTMLElement | null>;
  dirty: ReturnType<typeof useFormDirty>;
  restore: (state: T) => void;
}): void {
  const history = useRef({ now: state, past: [] as T[], future: [] as T[], at: 0, undoneAt: 0, typed: "", restoring: false, full: false });
  const latest = useRef({ enabled, restore });
  useEffect(() => { latest.current = { enabled, restore }; });

  useEffect(() => {
    const h = history.current;
    const before = h.now;
    if (before.every((part, i) => part === state[i])) return;
    h.now = state;
    if (h.restoring) {
      h.restoring = false;
      return;
    }
    if (!dirty.isDirty()) {
      h.past = [];
      h.future = [];
      h.full = false;
      h.typed = "";
      return;
    }
    const key = changedKey(before, state);
    if (key === "") return;
    const at = Date.now();
    const typed = key && isTyping(before, state) ? key : "";
    if (!typed || typed !== h.typed || at - h.at > TYPING_MS || !h.past.length) {
      h.full ||= h.past.length === LIMIT;
      h.past = [...h.past, before].slice(-LIMIT);
    }
    h.typed = typed;
    h.at = at;
    h.future = [];
  });

  useEffect(() => registerDraft({
    at: (redo) => {
      const h = history.current;
      // A form in a background tab keeps its edits to itself. Workspace tabs stay laid out while hidden.
      if (!latest.current.enabled || !root.current?.getClientRects().length
        || getComputedStyle(root.current).visibility === "hidden" || !(redo ? h.future : h.past).length) return undefined;
      return redo ? h.undoneAt : h.at;
    },
    step: (redo) => {
      const h = history.current;
      const from = redo ? h.future : h.past;
      const next = from[from.length - 1];
      if (!next) return;
      if (redo) {
        h.future = h.future.slice(0, -1);
        h.past = [...h.past, h.now];
        h.at = Date.now();
      } else {
        h.past = h.past.slice(0, -1);
        h.future = [...h.future, h.now];
        h.undoneAt = Date.now();
      }
      h.typed = "";
      h.restoring = true;
      // Back at the first edit, there is nothing left to save or to lose.
      if (h.past.length || h.full) dirty.mark();
      else dirty.clear();
      latest.current.restore(next);
    },
  }), [dirty, root]);
}
