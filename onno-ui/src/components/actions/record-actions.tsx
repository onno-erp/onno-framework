import { useMessages } from "../../providers/messages-provider";
import type { Translate } from "../../lib/messages";
import type { IconSource } from "../../lib/icons";
import { openRoute } from "../../lib/navigation";
import { toastUndoable } from "../../lib/undo";
import { UndoEntry } from "../../lib/undo-history";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Ellipsis, Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import {
  CommandFormDialog,
  type CommandFormItem,
  type CommandFormValues,
} from "./command-form-dialog";
import { Icon } from "../../lib/icons";
import { api } from "../../lib/api";
import { useCommandFeedback, type CommandFeedbackHandlers } from "../../lib/command-feedback";
import { invalidateEntity } from "../../lib/query";
import { cn } from "../../lib/utils";

/**
 * The record header's action cluster: {@code "primary"}-placed items render as inline buttons and
 * {@code "menu"}-placed ones tuck into an overflow (⋯) dropdown. Async items — Post / Unpost and
 * the entity's record commands ({@code onno://command/{kind}/{name}/{key}/{id}}) — run here with an
 * in-button loading state; navigation actions and Delete open through {@link openRoute}, like the
 * rest of the app.
 */

export type RecordAction = {
  /** The command or record action this item runs (its customization key). */
  key?: string;
  label: string;
  icon?: IconSource;
  url: string;
  /** `"danger"` for a destructive action, `"accent"` for a promoted one, else neutral. */
  tone?: "normal" | "accent" | "danger";
  /** `"primary"`: an inline button; `"menu"`: the overflow menu. */
  placement?: "primary" | "menu";
  /** A command that may not run on this record now — render greyed and inert. */
  disabled?: boolean;
  /** A command's description: the dialog's subtitle. */
  description?: string;
  /** Inputs a command collects in a modal before it POSTs — scalar fields and/or row groups. */
  form?: CommandFormItem[];
  /** The form's opening values are fetched from the server per open (the command's defaults). */
  dynamicForm?: boolean;
  /** A command's group ("Change status"): the menu lists grouped items under its heading. */
  group?: string;
};

/** An entry of the ⋯ menu that its host runs itself. */
export type RecordMenuItem = { key: string; label: string; icon: ReactNode; disabled?: boolean; onSelect: () => void };

export function leavesPane(url: string): boolean {
  return /^onno:\/\/(catalogs|documents)\/[^/?]+\?(.*&)?focus=/.test(url);
}

// Items the cluster runs itself (with a loading state) rather than routing through openRoute:
// document posting and record commands. Everything else (edit/duplicate/delete) is navigation
// or needs the confirm modal, so it routes as before.
function isAsync(url: string): boolean {
  const r = url.replace("onno://", "");
  return r.startsWith("post/") || r.startsWith("unpost/") || r.startsWith("command/");
}

// The defaults fetch source of a command url ("onno://command/{kind}/{name}/{key}/{id}"), or
// undefined for any other shape (post/unpost/navigation never declare dynamic forms).
function commandSource(url: string): { kind: string; name: string; key: string; id?: string } | undefined {
  const r = url.replace("onno://", "");
  if (!r.startsWith("command/")) return undefined;
  const [, kind, name, key, id] = r.split("/"); // [command, kind, name, key, id]
  return { kind, name, key, id };
}

// Run a post/unpost/command url and apply its result. A failure rejects; the caller reports it
// once (the cluster, or the command dialog). `inputs` carries a command dialog's submitted values
// (commands only).
async function runAsync(url: string, inputs: CommandFormValues | undefined, feedback: CommandFeedbackHandlers, t: Translate): Promise<void> {
  const r = url.replace("onno://", "");
  if (r.startsWith("post/") || r.startsWith("unpost/")) {
    const unpost = r.startsWith("unpost/");
    const [, name, id] = r.split("/"); // [post|unpost, name, id]
    const entry = new UndoEntry();
    if (unpost) await api.unpostDocument(name, id, { undo: entry });
    else await api.postDocument(name, id, { undo: entry });
    toastUndoable(t(unpost ? "toast.unposted" : "toast.posted"), entry);
    return;
  }
  const [, kind, name, key, id] = r.split("/"); // [command, kind, name, key, id]
  const result = await api.runCommand(kind, name, key, id, inputs);
  feedback.applyResult(result, { refresh: () => invalidateEntity(`${kind}/${name}`, id ? [id] : undefined) });
}

// Exported so the combined record surface (RecordForm) can render the same cluster
// inline — the form is already React, so it needs no custom-element mount.
export function RecordActions({ items, beforeMenu, menuItems: ownItems = [] }: {
  items: RecordAction[]; beforeMenu?: ReactNode;
  /** The host's own entries at the top of the ⋯ menu: header buttons a phone has no room for. */
  menuItems?: RecordMenuItem[];
}) {
  const t = useMessages();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const skipReturnFocus = useRef(false);
  // A command with inputs waiting for its dialog; submit runs it with the values.
  const [formFor, setFormFor] = useState<RecordAction | null>(null);
  const feedback = useCommandFeedback();

  const run = useCallback((it: RecordAction, inputs?: CommandFormValues): Promise<void> | void => {
    if (!isAsync(it.url)) {
      openRoute(it.url);
      return;
    }
    if (it.form?.length && !inputs) {
      setFormFor(it);
      return;
    }
    setPending((s) => {
      if (s.has(it.url)) return s; // already running
      const n = new Set(s);
      n.add(it.url);
      return n;
    });
    return runAsync(it.url, inputs, feedback, t)
      // Done: an open menu would keep ⌘Z from the action it just ran.
      .then(() => setOpen(false))
      .catch((error) => {
        feedback.notifyError(error);
      })
      .finally(() =>
        setPending((s) => {
          if (!s.has(it.url)) return s;
          const n = new Set(s);
          n.delete(it.url);
          return n;
        })
      );
  }, [feedback, t]);

  if (items.length === 0 && !beforeMenu && !ownItems.length) return null;
  const inline = items.filter((a) => a.placement !== "menu");
  // Ungrouped items first, then each group under its heading (in first-seen order).
  const menuItems = items.filter((a) => a.placement === "menu");
  const menuGroups: { group: string | undefined; items: RecordAction[] }[] = [];
  for (const it of menuItems) {
    const existing = menuGroups.find((g) => g.group === it.group);
    if (existing) existing.items.push(it);
    else menuGroups.push({ group: it.group, items: [it] });
  }
  menuGroups.sort((a, b) => (a.group ? 1 : 0) - (b.group ? 1 : 0));
  const menu = menuItems;

  return (
    <div className="flex items-center gap-2">
      {inline.map((a) => {
        const busy = pending.has(a.url);
        return (
          <button
            key={a.url}
            type="button"
            disabled={busy || a.disabled}
            onClick={() => run(a)}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-control px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
              a.tone === "accent"
                  ? "bg-primary/10 text-foreground hover:bg-primary/15 [&>svg]:text-primary"
                  : a.tone === "danger"
                    ? "bg-secondary text-destructive hover:bg-accent"
                    : "bg-secondary text-foreground hover:bg-accent"
            )}
            title={a.label}
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : a.icon ? (
              <Icon name={a.icon} size={16} />
            ) : null}
            {a.label}
          </button>
        );
      })}

      {beforeMenu}
      {menu.length || ownItems.length ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={t("action.moreActions")}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-control text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Ellipsis className="size-4" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="max-h-[70vh] w-56 overflow-y-auto p-1 max-md:[&_button]:min-h-10"
            onCloseAutoFocus={(event) => {
              if (!skipReturnFocus.current) return;
              skipReturnFocus.current = false;
              event.preventDefault();
            }}
          >
            {ownItems.map((it) => (
              <button key={it.key} type="button" disabled={it.disabled}
                className="flex w-full items-center gap-2 rounded-field px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-accent disabled:opacity-60"
                onClick={() => { skipReturnFocus.current = true; setOpen(false); it.onSelect(); }}>
                {it.icon}{it.label}
              </button>
            ))}
            {menuGroups.map(({ group, items: groupItems }) => (
              <div key={group ?? ""} className={cn(group && "mt-1 border-t border-border pt-1")}>
                {group ? (
                  <div className="px-2.5 pb-0.5 pt-1 text-xs font-medium text-muted-foreground">
                    {group}
                  </div>
                ) : null}
            {groupItems.map((it) => {
              const busy = pending.has(it.url);
              return (
                <button
                  key={it.url}
                  type="button"
                  disabled={busy || it.disabled}
                  onClick={() => {
                    if (isAsync(it.url)) {
                      run(it); // keep the menu open so the spinner is visible
                    } else {
                      skipReturnFocus.current = leavesPane(it.url);
                      setOpen(false);
                      openRoute(it.url);
                    }
                  }}
                  className={cn(
                    // rounded-field to match the context menu / select dropdowns (rounded-control
                    // is a full pill and reads as a lozenge on a menu row).
                    "flex w-full items-center gap-2 rounded-field px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-accent disabled:opacity-60",
                    it.tone === "danger" ? "text-destructive hover:text-destructive" : "text-foreground"
                  )}
                >
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : it.icon ? (
                    <Icon name={it.icon} size={16} />
                  ) : null}
                  {it.label}
                </button>
              );
            })}
              </div>
            ))}
          </PopoverContent>
        </Popover>
      ) : null}

      {formFor ? (
        <CommandFormDialog
          title={formFor.label}
          fields={formFor.form ?? []}
          description={formFor.description}
          defaultsSource={formFor.dynamicForm ? commandSource(formFor.url) : undefined}
          onClose={() => setFormFor(null)}
          onSubmit={(values) => runAsync(formFor.url, values, feedback, t).then(() => setOpen(false))}
        />
      ) : null}
    </div>
  );
}
