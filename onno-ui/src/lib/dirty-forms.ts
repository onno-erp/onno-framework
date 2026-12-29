import { entityNameKey } from "./entity-events";
import { holdPage } from "./page-leave";
import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";

/**
 * Which open form routes have unsaved edits, keyed by their canonical tab path
 * ("/catalogs/suppliers/{id}", ".../new", ".../duplicate"). A query does not make another form: a tab
 * opened on a prefilled New form ("…/new?customer=…") holds the form that reports as "…/new". A form reports its own state with
 * {@link useFormDirty}; the shell asks {@link useDirtyForms} before closing a tab or navigating
 * away, so a stray X / Esc / Back can't silently discard typed input.
 */
export type DirtyForms = {
  isDirty: (path: string) => boolean;
  mark: (path: string) => void;
  clear: (path: string) => void;
};

/** The same for code outside React, by form: undo asks before it changes a record. */
const unsaved = new Map<object, string>();

/** Whether an open form of this record, in any tab, has unsaved edits. A route may spell the entity's name its own way. */
export const hasUnsavedEdits = ({ kind, name, id }: { kind: string; name: string; id: string }): boolean =>
  [...unsaved.values()].some((path) => {
    const [, formKind, formName, formId, more] = path.split("/");
    return formKind === kind && formId === id && more === undefined && entityNameKey(formName) === entityNameKey(name);
  });

const formOf = (path: string) => path.split("?")[0];

/** Outside a provider (a form rendered on its own): nothing asks, so nothing is recorded. */
const DirtyFormsContext = createContext<DirtyForms>({ isDirty: () => false, mark: () => {}, clear: () => {} });

/** Tracks the dirty forms of everything below it (the shell). */
export function DirtyFormsProvider({ children }: { children: ReactNode }) {
  // A ref, not state: nothing renders from the flags, they are only asked at decision time.
  const dirty = useRef(new Set<string>());
  const value = useMemo<DirtyForms>(() => ({
    isDirty: (path) => dirty.current.has(formOf(path)),
    mark: (path) => void dirty.current.add(formOf(path)),
    clear: (path) => void dirty.current.delete(formOf(path)),
  }), []);
  return createElement(DirtyFormsContext.Provider, { value }, children);
}

/** The shell's view of which forms hold unsaved edits. */
export function useDirtyForms(): DirtyForms {
  return useContext(DirtyFormsContext);
}

/**
 * One form's unsaved-edits flag at `path`, reported to the shell and to the browser's own prompt on
 * closing or reloading the page (`page-leave.ts`). Its lifetime is the form
 * instance's: save/cancel clear it explicitly, and unmount clears it too — a remounted form starts
 * from the stored record again, so nothing is at risk.
 */
export function useFormDirty(path: string): { isDirty: () => boolean; mark: () => void; clear: () => void } {
  const forms = useDirtyForms();
  const dirty = useRef(false);
  const owner = useRef({}).current;
  const mark = useCallback(() => {
    dirty.current = true;
    holdPage(owner, true);
    unsaved.set(owner, formOf(path));
    forms.mark(path);
  }, [forms, path, owner]);
  const clear = useCallback(() => {
    dirty.current = false;
    holdPage(owner, false);
    unsaved.delete(owner);
    forms.clear(path);
  }, [forms, path, owner]);
  const isDirty = useCallback(() => dirty.current, []);
  useEffect(() => () => {
    dirty.current = false;
    holdPage(owner, false);
    unsaved.delete(owner);
    forms.clear(path);
  }, [forms, path, owner]);
  return useMemo(() => ({ isDirty, mark, clear }), [isDirty, mark, clear]);
}
