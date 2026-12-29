/**
 * What this browser tab can take back. The server answers a record write with opaque steps
 * (`@undo`); each entry keeps the steps of one user action. The api layer adds to it, `undo.ts`
 * works through it. It lives as long as the tab's session: a reload or sign-out empties it.
 */

/** What a write did to one record. */
export type RecordChange = {
  change: "created" | "updated" | "deleted" | "restored" | "posted" | "unposted";
  kind: "catalogs" | "documents";
  name: string;
  id: string;
  title: string;
};

/** The `@undo` member of a write's answer. Without `steps` the change cannot be taken back. */
export type UndoSteps = { steps?: string; records: RecordChange[] };

/** One user action: what its writes were answered with. {@link undoTogether} makes one for several writes. */
export class UndoEntry {
  /** The latest write first, the order the server undoes them in. */
  steps: string[] = [];
  records: RecordChange[] = [];
  /** One of its writes cannot be taken back, so none is: ⌘Z says so instead of passing it over. */
  blocked = false;
  at = 0;
  /** Whose it is: see {@link undoHistory.session}. */
  readonly session = session;
}

const LIMIT = 100;
let past: UndoEntry[] = [];
let future: UndoEntry[] = [];
/** Counts sign-outs, so an answer that comes after one is not kept. */
let session = 0;
/** Counts writes, so an undo that a write overtook leaves nothing to redo. */
let writes = 0;
/** Actions still writing. They join the history once their function and every write of theirs is over. */
type OpenAction = { over: boolean; writing: number; active: number; done: Promise<void>; finish: () => void };
const open = new Map<UndoEntry, OpenAction>();
/** How long ⌘Z waits for an action, and when one that does nothing any more is given up. */
const WAIT = 10_000;
const STALLED = 60_000;

function publish(entry: UndoEntry): void {
  if (!entry.blocked && !entry.steps.length) return;
  entry.at = Date.now();
  past = [...past, entry].slice(-LIMIT);
}

function finish(entry: UndoEntry, action: OpenAction): void {
  if (!action.over || action.writing) return;
  open.delete(entry);
  publish(entry);
  action.finish();
}

function record(change: UndoSteps, entry: UndoEntry): void {
  entry.records.push(...change.records);
  if (change.steps) entry.steps.unshift(change.steps);
  else entry.blocked = true;
}

export const undoHistory = {
  session: () => session,
  writes: () => writes,

  /** Start an action of several writes. {@link undoTogether} closes it for you. */
  open(): UndoEntry {
    const entry = new UndoEntry();
    let resolveDone = () => {};
    const done = new Promise<void>((resolve) => { resolveDone = resolve; });
    open.set(entry, { over: false, writing: 0, active: Date.now(), done, finish: resolveDone });
    return entry;
  },

  /**
   * The action starts no more writes. It can be taken back once those it started are answered.
   * Closing twice is fine.
   */
  close(entry: UndoEntry): void {
    const action = open.get(entry);
    if (!action) return;
    action.over = true;
    finish(entry, action);
  },

  /**
   * A write starts, as part of `entry` or as an action of its own. Call the result when it is over: with
   * its answer's `@undo`, or with "failed" when nothing was written, or with "unknown". It also keeps the action open, so holding one over several
   * writes in a row keeps them together.
   */
  write(entry?: UndoEntry): (answer: UndoSteps | undefined | "failed" | "unknown") => void {
    const target = entry ?? undoHistory.open();
    const action = open.get(target);
    if (action) {
      action.writing++;
      action.active = Date.now();
    } else if (target.session === session) {
      // Closed or given up: what it still writes would be left out, so ⌘Z offers none of it from here on.
      target.blocked = true;
    }
    return (answer) => {
      // Signed out meanwhile: not the next user's to undo.
      if (target.session !== session) return;
      if (answer !== "failed") {
        writes++;
        future = [];
        // It may have been written, so the rest of the action must not be taken back without it.
        if (answer === "unknown") target.blocked = true;
        else if (answer) record(answer, target);
        // Given up while this was under way, or undone before it began.
        if (answer && !open.has(target)) {
          target.blocked = true;
          if (!past.includes(target)) publish(target);
        }
      }
      if (!action) return;
      action.writing--;
      action.active = Date.now();
      if (!entry) action.over = true;
      if (open.has(target)) finish(target, action);
    };
  },

  /** Resolves when no action is in the middle of its writes; to false when that takes too long. */
  async settled(): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<true>((resolve) => { timer = setTimeout(() => resolve(true), WAIT); });
    try {
      for (;;) {
        for (const [entry, action] of open) {
          if (Date.now() - action.active < STALLED) continue;
          // Half of it is known at most, so nothing of it is offered.
          open.delete(entry);
          entry.blocked = entry.records.length > 0 || action.writing > 0;
          publish(entry);
          action.finish();
        }
        if (!open.size) return true;
        if (await Promise.race([late, Promise.all([...open.values()].map(({ done }) => done))]) === true) return false;
      }
    } finally {
      clearTimeout(timer);
    }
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
    // Whoever waits for them goes on, and finds nothing.
    const waiting = [...open.values()];
    open.clear();
    for (const action of waiting) action.finish();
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
 * The action joins the history when it is over and every write it started is answered, also when it
 * fails halfway: what was written can be taken back. ⌘Z pressed in the middle waits for it. When one
 * of the writes cannot be taken back, the action as a whole cannot.
 */
export async function undoTogether<T>(action: (undo: UndoEntry) => Promise<T>): Promise<T> {
  const entry = undoHistory.open();
  try {
    return await action(entry);
  } finally {
    undoHistory.close(entry);
  }
}
