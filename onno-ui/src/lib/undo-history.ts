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

/** One user action: what its writes were answered with. {@link undoTogether} makes one for several writes. */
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
/** Counts writes, so an undo that a write overtook leaves nothing to redo. */
let writes = 0;
/** Actions still writing. They join the history when they are done, whole. */
const open = new Map<UndoEntry, { session: number; done: Promise<void>; finish: () => void }>();

function publish(entry: UndoEntry): void {
  // Posting again only matters as the end of a save: alone it has nothing to take back.
  if (entry.records.every((record) => record.change === "reposted")) return;
  entry.at = Date.now();
  past = [...past, entry].slice(-LIMIT);
}

export const undoHistory = {
  session: () => session,
  writes: () => writes,

  /** Start an action of several writes. {@link undoTogether} closes it for you. */
  open(): UndoEntry {
    const entry = new UndoEntry();
    let finish = () => {};
    const done = new Promise<void>((resolve) => { finish = resolve; });
    open.set(entry, { session, done, finish });
    return entry;
  },

  /** The action is over: what it wrote can now be taken back. Closing twice is fine. */
  close(entry: UndoEntry): void {
    const action = open.get(entry);
    if (!action) return;
    open.delete(entry);
    if (action.session === session) publish(entry);
    action.finish();
  },

  /** Resolves when no action is in the middle of its writes. */
  async settled(): Promise<void> {
    while (open.size) await Promise.all([...open.values()].map(({ done }) => done));
  },

  /** A write succeeded: this ends any redo. `change` is absent when it cannot be taken back. */
  add(change: UndoSteps | undefined, entry: UndoEntry = new UndoEntry()): void {
    writes++;
    future = [];
    if (!change) return;
    entry.steps.unshift(change.steps);
    entry.records.push(...change.records);
    if (!open.has(entry) && !past.includes(entry)) publish(entry);
  },

  top(redo = false): UndoEntry | undefined {
    const side = redo ? future : past;
    return side[side.length - 1];
  },

  has: (entry: UndoEntry, redo: boolean): boolean => (redo ? future : past).includes(entry),

  /** Take an entry out to work on it; false when it is no longer there (already undone). */
  take(entry: UndoEntry, redo = false): boolean {
    const from = redo ? future : past;
    if (!from.includes(entry)) return false;
    if (redo) future = from.filter((other) => other !== entry);
    else past = from.filter((other) => other !== entry);
    return true;
  },

  /**
   * Put back what an undo or redo that began at `since` (its {@link writes} then) leaves to do. Writes made
   * meanwhile end the redo, and stay above an entry on the undo side.
   */
  put(entry: UndoEntry, redo: boolean, since: { writes: number; at: number }): void {
    if (redo) {
      if (since.writes !== writes) return;
      entry.at = Date.now();
      future = [...future, entry];
      return;
    }
    const newer = since.writes === writes ? -1 : past.findIndex(({ at }) => at >= since.at);
    entry.at = newer < 0 ? Date.now() : since.at;
    past = newer < 0 ? [...past, entry] : [...past.slice(0, newer), entry, ...past.slice(newer)];
  },

  clear(): void {
    past = [];
    future = [];
    session++;
  },
};

/**
 * Make several writes one action, taken back by one ⌘Z. Pass the entry to every api call:
 *
 *   await undoTogether(async (undo) => {
 *     for (const id of ids) await api.deleteDocument("orders", id, { undo });
 *     toastUndoable("Orders deleted", undo);
 *   });
 *
 * The action joins the history when it is over, also when it fails halfway: what was written until
 * then can be taken back. ⌘Z pressed in the middle waits for it.
 */
export async function undoTogether<T>(action: (undo: UndoEntry) => Promise<T>): Promise<T> {
  const entry = undoHistory.open();
  try {
    return await action(entry);
  } finally {
    undoHistory.close(entry);
  }
}
