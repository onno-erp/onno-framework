import { useState } from "react";
import { Check, Undo2 } from "lucide-react";
import type { AgentChange, AgentChanges as Changes } from "../../lib/api";
import type { AgentWorkspaceView } from "../../lib/agent-workspace";
import { useMessages } from "../../providers/messages-provider";
import { RouteLink } from "../pages/route-link";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";

/** What happens to records of one entity in one way shares a table, in the assistant's order. */
function tables(records: AgentChange[]) {
  const groups = new Map<string, AgentChange[]>();
  for (const record of records) {
    const key = [record.entity, record.action, record.label].join("|");
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  return [...groups];
}

/**
 * What an assistant proposes to do or has done, every value in sight, with the buttons that carry it out
 * and take it back.
 */
export function AgentChanges({ changes, replaced, disabled, view, onApply, onUndo, onFollow }: {
  changes: Changes;
  /** A later proposal took its place, so it can no longer be confirmed. */
  replaced: boolean;
  disabled: boolean;
  view: Pick<AgentWorkspaceView, "destination" | "titleOf">;
  /** Resolves with the text of what went wrong, if something did. */
  onApply: () => Promise<string | undefined>;
  onUndo: () => Promise<string | undefined>;
  onFollow: () => void;
}) {
  const t = useMessages();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { records } = changes;
  const open = records.filter(({ state }) => state === "PROPOSED");
  const saves = (list: AgentChange[]) => list.every(({ action }) => action === "SAVE");
  const deletes = open.some(({ action }) => action === "DELETE");
  const some = open.length < records.length;

  async function run(work: () => Promise<string | undefined>) {
    setBusy(true);
    setProblem(undefined);
    setProblem(await work());
    setBusy(false);
  }

  const status = records.every(({ state }) => state === "UNDONE") ? t("agent.changes.undone")
    : saves(records) ? t("agent.changes.saved") : t("agent.changes.done");
  return <section aria-label={t("agent.changes")} className="overflow-hidden rounded-field border border-border text-xs">
    <div className="max-h-72 overflow-auto">
      {tables(records).map(([key, group]) => {
        const { entity, action, label: command } = group[0];
        const title = view.titleOf(entity) ?? entity;
        const labels = [...new Set(group.flatMap(({ fields }) => fields.map(({ label }) => label)))];
        const what = action === "SAVE" ? "" : action === "COMMAND" ? command : t(`agent.changes.action.${action.toLowerCase()}`);
        return <table key={key} className="w-full border-collapse tabular-nums">
          <caption className="px-2.5 py-1.5 text-left font-medium">{[title, what, group.length].filter(Boolean).join(" · ")}</caption>
          <thead className={cn(!labels.length && "sr-only")}><tr>
            {["", ...labels].map(label => <th key={label} scope="col"
              className="whitespace-nowrap border-y border-border bg-muted/60 px-2.5 py-1.5 text-left font-medium text-muted-foreground">
              {label || <span className="sr-only">{t("agent.changes.record")}</span>}
            </th>)}
          </tr></thead>
          <tbody>
            {group.map((record, index) => {
              const place = record.link ? view.destination(record.link) : null;
              const message = record.message ?? undefined;
              return <tr key={index} className={cn(record.state === "UNDONE" && "text-muted-foreground")}>
                <th scope="row" className={cn("border-b border-border px-2.5 py-1.5 text-left align-top font-normal", !message && "whitespace-nowrap")}>
                  <span className="flex items-start gap-1.5">
                    {/* Where only some are done, each says so itself. */}
                    {some && open.length > 0 && record.state === "DONE" && <Check role="img" aria-label={t("agent.changes.done")} className="mt-0.5 size-3 shrink-0" />}
                    {place
                      ? <RouteLink to={place.link} className="text-primary underline underline-offset-2"
                        onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onFollow(); }}>{record.title || title}</RouteLink>
                      : <span className="text-muted-foreground">{record.link ? record.title : action === "SAVE" ? t("agent.changes.new") : title}</span>}
                  </span>
                  {message !== undefined && <p className={cn("mt-0.5 min-w-32 whitespace-pre-line", record.state === "PROPOSED" ? "text-destructive" : "text-muted-foreground")}>
                    {message || t("agent.error.generic")}
                  </p>}
                </th>
                {labels.map(label => {
                  const field = record.fields.find(each => each.label === label);
                  const changed = !!field?.before && field.before !== field.value;
                  return <td key={label} className="min-w-20 whitespace-pre-line border-b border-border px-2.5 py-1.5 align-top">
                    {changed && <del className="mr-1.5 text-muted-foreground">{field.before}</del>}
                    {field && (field.value || (changed ? null : "—"))}
                  </td>;
                })}
              </tr>;
            })}
          </tbody>
        </table>;
      })}
    </div>
    {problem && <p role="alert" className="whitespace-pre-line px-2.5 pt-2 text-sm text-destructive-text">{problem}</p>}
    <div className="flex min-h-11 items-center gap-2 px-2.5 py-1.5 text-muted-foreground">
      {!open.length ? <p role="status" className="flex items-center gap-1.5"><Check aria-hidden className="size-3.5" />{status}</p>
        : replaced ? <p>{t(some ? "agent.changes.replaced.partly" : "agent.changes.replaced")}</p>
          : some ? <p>{t("agent.changes.partial")}</p>
            : <p>{t(saves(open) ? "agent.changes.pending" : "agent.changes.pending.action")}</p>}
      <span className="ml-auto flex shrink-0 gap-1.5">
        {changes.undoable > 0 && <Button type="button" size="sm" variant="outline" tooltip={t("agent.changes.undo.tooltip")}
          disabled={disabled || busy} onClick={() => void run(onUndo)}><Undo2 />{t("agent.changes.undo")}</Button>}
        {open.length > 0 && !replaced && <Button type="button" size="sm" variant={deletes ? "destructive" : "default"}
          tooltip={t(saves(open) ? "agent.changes.save.tooltip" : "agent.changes.confirm.tooltip")}
          disabled={disabled || busy} aria-busy={busy} onClick={() => void run(onApply)}>
          {t(saves(open) ? "agent.changes.save" : "agent.changes.confirm", { count: open.length })}</Button>}
      </span>
    </div>
  </section>;
}
