import { useEffect, useMemo } from "react";
import { toast, type ToastOptions } from "../components/ui/toast";
import { api, ApiError } from "./api";
import { hasUnsavedEdits } from "./dirty-forms";
import { isEditableTarget, isInteractiveLayerOpen, useGlobalKeybindings, type Keybinding } from "./keybindings";
import { translateOutsideReact } from "./messages-outside-react";
import { closeRoute } from "./navigation";
import { notifyError } from "./notify-error";
import { invalidateEntity } from "./query";
import { shortRecordNumber } from "./record-number";
import { UndoEntry, undoHistory, type RecordChange, type UndoSteps } from "./undo-history";

/** Every toast about an undoable action, so a later one replaces it with its button. */
const TOAST = "onno-undo";

// One at a time: ⌘Z pressed three times takes back three actions, in order.
let queue: Promise<void> = Promise.resolve();
let queued = undoHistory.session();

function run(redo: boolean, pick: () => UndoEntry | undefined): Promise<void> {
  const session = undoHistory.session();
  // An undo the last session never got an answer to is not waited for.
  if (queued !== session) queue = Promise.resolve();
  queued = session;
  queue = queue.then(async () => {
    // Half an action is nobody's to undo: one that is still writing goes first, whole.
    const settled = await undoHistory.settled();
    if (session !== undoHistory.session()) return;
    if (!settled) {
      toast.warning(translateOutsideReact()("undo.busy"), { id: TOAST });
      return;
    }
    const entry = pick();
    if (entry && !entry.blocked && undoHistory.has(entry, redo) && entry.records.some((record) => hasUnsavedEdits(pathOf(record)))) {
      toast.warning(translateOutsideReact()("undo.unsaved"), { id: TOAST, description: subject(entry.records) });
      return;
    }
    if (entry && undoHistory.take(entry, redo)) await carryOut(entry, redo);
  });
  return queue;
}

const pathOf = ({ kind, name, id }: RecordChange) => `/${kind}/${name}/${id}`;

async function carryOut(entry: UndoEntry, redo: boolean): Promise<void> {
  const t = translateOutsideReact();
  if (entry.blocked) {
    toast.warning(t("undo.blocked"), { id: TOAST, description: subject(entry.records) });
    return;
  }
  const session = undoHistory.session();
  const since = { writes: undoHistory.writes(), at: Date.now() };
  /** Offers to take back what the server did, and shows it. */
  const done = (answer: UndoSteps | undefined) => {
    const back = new UndoEntry();
    if (answer) {
      back.steps = answer.steps ? [answer.steps] : [];
      back.records = answer.records;
      back.blocked = !answer.steps;
      // There is simply nothing to redo; on the undo side it keeps ⌘Z from reaching past it.
      if (!back.blocked || redo) undoHistory.put(back, !redo, since);
    }
    const records = back.records.length ? back.records : entry.records;
    for (const route of new Set(records.map(({ kind, name }) => `/${kind}/${name}`))) invalidateEntity(route);
    // A record that is gone again has no screen to stay on, unless someone began to type there meanwhile.
    for (const record of back.records) if (record.change === "deleted" && !hasUnsavedEdits(pathOf(record))) closeRoute(pathOf(record));
    return { description: subject(records), action: !back.blocked && undoHistory.has(back, !redo) ? button(back, !redo) : undefined };
  };
  try {
    const answer = await api.applyUndo(entry.steps);
    if (session !== undoHistory.session()) return;
    toast.success(t(redo ? "undo.redone" : "undo.undone"), { id: TOAST, ...done(answer) });
  } catch (error) {
    if (session !== undoHistory.session()) return;
    if (error instanceof ApiError && error.code === "undo_stale") {
      toast.warning(t("undo.stale"), { id: TOAST, description: subject(entry.records) });
      return;
    }
    if (error instanceof ApiError && error.code === "undo_busy") {
      undoHistory.put(entry, redo, since);
      toast.warning(t("undo.busy"), { id: TOAST, description: subject(entry.records) });
      return;
    }
    if (error instanceof ApiError && error.code === "undo_protected") {
      toast.warning(t("undo.protected"), { id: TOAST, description: subject(entry.records) });
      return;
    }
    if (error instanceof ApiError && error.code === "undo_partial") {
      toast.warning(t("undo.partial"), { id: TOAST, ...done(error.undo), description: error.detail });
      return;
    }
    // Refused for good, unless the server never answered.
    if (!(error instanceof ApiError) || error.status >= 500 || error.status === 401) undoHistory.put(entry, redo, since);
    toast.dismiss(TOAST);
    notifyError(error);
  }
}

/** The one record's name, or how many there are. */
function subject(records: UndoEntry["records"]): string | undefined {
  const ids = new Set(records.map((record) => record.id));
  if (ids.size > 1) return translateOutsideReact()("undo.records", { n: ids.size });
  // The last title is the current one: a save may have renamed the record.
  const record: UndoEntry["records"][number] | undefined = records[records.length - 1];
  return (record?.kind === "documents" ? shortRecordNumber(record.title) : record?.title) || undefined;
}

function button(entry: UndoEntry, redo: boolean) {
  const t = translateOutsideReact();
  return { label: t(redo ? "action.redo" : "action.undo"), onClick: () => void run(redo, () => entry) };
}

/**
 * Report a finished action, with an Undo button when `entry` holds something to take back:
 *
 *   await undoTogether(async (undo) => {
 *     await api.deleteDocument("orders", id, { undo });
 *     toastUndoable("Order deleted", undo);
 *   });
 */
export function toastUndoable(title: string, entry: UndoEntry, options?: ToastOptions): void {
  if (entry.steps.length && !entry.blocked) toast.success(title, { ...options, id: TOAST, action: button(entry, false) });
  else if (options) toast.success(title, options);
  else toast.success(title);
}

/** Take back the last record change made in this tab. */
export const undo = () => run(false, () => undoHistory.top());
/** Do again what {@link undo} last took back. */
export const redo = () => run(true, () => undoHistory.top(true));

// ---- unsaved edits -------------------------------------------------------------------------------

/** Edits a form has not saved yet: they come before saved changes that are older. */
export type DraftHistory = {
  /** When the last edit to undo (or redo) was made; undefined when there is none, or the form is out of sight. */
  at: (redo: boolean) => number | undefined;
  step: (redo: boolean) => void;
};

const drafts = new Set<DraftHistory>();

export function registerDraft(draft: DraftHistory): () => void {
  drafts.add(draft);
  return () => void drafts.delete(draft);
}

/** The latest of the open forms' edits and the saved changes. */
function step(redoing: boolean): void {
  let latest: DraftHistory | undefined;
  let at = undoHistory.top(redoing)?.at ?? -1;
  for (const draft of drafts) {
    const edited = draft.at(redoing);
    if (edited !== undefined && edited >= at) { latest = draft; at = edited; }
  }
  if (latest) latest.step(redoing);
  else void (redoing ? redo() : undo());
}

/** Whether the browser's own undo works where the key was pressed: text, not a checkbox or a button. */
function editsText(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement && /^(checkbox|radio|button|submit|reset|file|range|color)$/.test(target.type)) return false;
  return isEditableTarget(target);
}

/** ⌘Z / Ctrl+Z, ⇧⌘Z / Ctrl+Shift+Z and Ctrl+Y for the workspace. A focused text field keeps its own. */
export function useUndoShortcuts(): void {
  const bindings = useMemo<Keybinding[]>(() => {
    const run = (redoing: boolean) => (event: KeyboardEvent) => {
      if (event.defaultPrevented || editsText(event.target) || isInteractiveLayerOpen()) return;
      event.preventDefault();
      step(redoing);
    };
    return [
      { key: "z", mod: true, shift: false, allowInEditable: true, preventDefault: false, run: run(false) },
      { key: "z", mod: true, shift: true, allowInEditable: true, preventDefault: false, run: run(true) },
      { key: "y", mod: true, ctrl: true, meta: false, shift: false, allowInEditable: true, preventDefault: false, run: run(true) },
    ];
  }, []);
  useGlobalKeybindings(bindings);
  // What one user did is not the next one's to undo.
  useEffect(() => () => undoHistory.clear(), []);
}
