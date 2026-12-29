/**
 * What this browser tab can take back. The server answers a record write with opaque steps
 * (`@undo`); each entry keeps the steps of one user action. The api layer adds to it, `undo.ts`
 * works through it. It lives as long as the tab's session: a reload or sign-out empties it.
 */

/** What a write did to one record. */
export type RecordChange = {
  change: "created" | "updated" | "deleted" | "restored" | "posted" | "unposted" | "reposted";
  kind: "catalogs" | "documents";
  name: string;
  id: string;
  title: string;
};

/** The `@undo` member of a write's answer. */
export type UndoSteps = { steps: string; records: RecordChange[] };

/**
 * One user action. Pass the same entry to every api call the action makes (`{ undo: entry }`), and
 * ⌘Z takes them back together.
 */
export class UndoEntry {
  /** The latest write first, the order the server undoes them in. */
  steps: string[] = [];
  records: RecordChange[] = [];
  at = 0;
}

const LIMIT = 100;
let past: UndoEntry[] = [];
let future: UndoEntry[] = [];
/** Counts sign-outs, so an answer that comes after one is not kept. */
let session = 0;

export const undoHistory = {
  session: () => session,

  /** Add a write to its action's entry; the first write puts the entry on top and ends any redo. */
  add(change: UndoSteps, entry: UndoEntry = new UndoEntry()): void {
    // Posting again only matters as the end of a save: alone it has nothing to take back.
    if (!entry.steps.length && change.records.every((record) => record.change === "reposted")) return;
    entry.steps.unshift(change.steps);
    entry.records.push(...change.records);
    entry.at = Date.now();
    if (!past.includes(entry)) past = [...past, entry].slice(-LIMIT);
    future = [];
  },

  top(redo = false): UndoEntry | undefined {
    const side = redo ? future : past;
    return side[side.length - 1];
  },

  /** Take an entry out to work on it; false when it is no longer there (already undone). */
  take(entry: UndoEntry, redo = false): boolean {
    const from = redo ? future : past;
    if (!from.includes(entry)) return false;
    if (redo) future = from.filter((other) => other !== entry);
    else past = from.filter((other) => other !== entry);
    return true;
  },

  /** Put an entry on the undo side, or on the redo side, leaving the other as it is. */
  put(entry: UndoEntry, redo = false): void {
    entry.at = Date.now();
    if (redo) future = [...future, entry];
    else past = [...past, entry];
  },

  clear(): void {
    past = [];
    future = [];
    session++;
  },
};
