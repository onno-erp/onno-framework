/**
 * Leaving the page as a whole: the browser's "unsaved changes" prompt, and the full-page load that
 * ends a session. A load is the only thing that empties everything a user leaves in memory (query
 * cache, module state, an app's own stores), so sign-out and a change of user go through it.
 */

const unsaved = new Set<object>();
let bypass = false;

function onBeforeUnload(event: BeforeUnloadEvent) {
  if (bypass) {
    // Registered before any app's own guard: this departure is not a question.
    event.stopImmediatePropagation();
    return;
  }
  if (!unsaved.size) return;
  event.preventDefault();
  event.returnValue = "";
}

let listening = false;
/** Listen only while there is something to ask about: a standing listener can cost the back/forward cache. */
function sync() {
  const wanted = bypass || unsaved.size > 0;
  if (wanted === listening) return;
  listening = wanted;
  if (wanted) window.addEventListener("beforeunload", onBeforeUnload, { capture: true });
  else window.removeEventListener("beforeunload", onBeforeUnload, { capture: true });
}

/** Hold (or release) the page for `owner`, a form with unsaved edits. */
export function holdPage(owner: object, held: boolean): void {
  if (held) unsaved.add(owner);
  else unsaved.delete(owner);
  sync();
}

/**
 * Whether leaving would lose something: a form's edits, or what any other `beforeunload` guard on the
 * page protects (unsent CRM replies and files, an app's own editor). It asks them the way a browser does.
 */
export function hasUnsavedEdits(): boolean {
  if (unsaved.size > 0) return true;
  // Only a real BeforeUnloadEvent hears guards that return or set a text instead of cancelling.
  let event: Event;
  try {
    event = document.createEvent("BeforeUnloadEvent");
    event.initEvent("beforeunload", false, true);
  } catch {
    event = new Event("beforeunload", { cancelable: true });
  }
  window.dispatchEvent(event);
  return event.defaultPrevented || (typeof event.returnValue === "string" && event.returnValue !== "");
}

/** Load `url` in place of this page without asking about unsaved edits. */
export function leavePage(url: string): void {
  bypass = true;
  sync();
  window.location.replace(url);
}

/** Load this page again without asking about unsaved edits. */
export function reloadPage(): void {
  bypass = true;
  sync();
  window.location.reload();
}

/** Fetch an attachment: the page stays, so a form with unsaved edits must not be asked about. */
export function downloadFile(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = "";
  document.body.append(link);
  link.click();
  link.remove();
}
