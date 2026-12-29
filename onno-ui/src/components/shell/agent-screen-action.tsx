import type { LocalScreenAction } from "../../lib/agent-tools";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";

export type ScreenAction = {
  at: number;
  action?: LocalScreenAction;
  status?: "busy" | "stale" | "done" | "failed";
};

export function ScreenActionReview({ item, apply }: { item: ScreenAction; apply: () => void }) {
  const t = useMessages();
  const { action, status } = item;
  return <section className="space-y-2 rounded-field border border-border p-2.5 text-xs">
    {action && <>
      <p className="font-medium">{action.title}</p>
      <dl className="max-h-48 space-y-1.5 overflow-auto">
        {Object.entries(action.input).map(([field, value]) => <div key={field}>
          <dt className="text-muted-foreground">{field}</dt>
          <dd className="whitespace-pre-wrap break-words">{typeof value === "string" ? value : JSON.stringify(value)}</dd>
        </div>)}
      </dl>
    </>}
    {status ? <p role="status">{t(`agent.screen.${status}`)}</p>
      : <Button type="button" size="sm" tooltip={false} onClick={apply}>{t("agent.screen.apply")}</Button>}
  </section>;
}
