/**
 * What a user typed and left in this browser (unsent CRM replies), and whose it is. It must reach
 * nobody else: a sign-out drops it, and so does the next sign-in when that is another user. The CRM's
 * draft store reads the owner key too, so that a page left over from the previous user writes nothing.
 */
const DRAFT_PREFIXES = ["onno.crm.draft."];
const OWNER_KEY = "onno.session.owner";

/** Tells two users of one browser apart without leaving a name behind (FNV-1a). */
export function userMark(username: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < username.length; i++) hash = Math.imul(hash ^ username.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(36);
}

const draftKeys = () => Object.keys(localStorage).filter((key) => DRAFT_PREFIXES.some((prefix) => key.startsWith(prefix)));

/** Storage may be unavailable; then nothing was kept. */
function guarded<T>(work: () => T, otherwise: T): T {
  try { return work(); } catch { return otherwise; }
}

export function hasStoredDrafts(): boolean {
  return guarded(() => draftKeys().length > 0, false);
}

/**
 * Whose page this is, for the CRM's draft store: the stored owner may already be the next user, whom
 * another tab signed in.
 */
export function setPageOwner(username: string): void {
  (window as Window & { __onnoPageOwner?: string }).__onnoPageOwner = userMark(username);
}

/** The signed-in user owns this browser's drafts from here on; anyone else's, or nobody's, go. */
export function claimStoredDrafts(username: string): void {
  guarded(() => {
    if (localStorage.getItem(OWNER_KEY) === userMark(username)) return;
    dropStoredDrafts();
    localStorage.setItem(OWNER_KEY, userMark(username));
  }, undefined);
}

export function dropStoredDrafts(): void {
  guarded(() => {
    draftKeys().forEach((key) => localStorage.removeItem(key));
    localStorage.removeItem(OWNER_KEY);
  }, undefined);
}
