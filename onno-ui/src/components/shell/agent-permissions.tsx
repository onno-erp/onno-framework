import { ShieldCheck } from "lucide-react";
import { levelsWithin, PERMISSION_KINDS } from "../../lib/agent-permissions";
import type { AgentPermissions } from "../../lib/api";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Segmented } from "../ui/segmented";

/** What the assistant may do by itself, only after asking, or not at all. */
export function AgentPermissionSettings({ limit, value, onChange }: {
  /** The most the application allows. */
  limit: AgentPermissions;
  value: AgentPermissions;
  onChange: (value: AgentPermissions) => void;
}) {
  const t = useMessages();
  const kinds = PERMISSION_KINDS.filter(kind => limit[kind] !== "OFF");
  if (!kinds.length) return null;
  const automatic = kinds.some(kind => value[kind] === "AUTOMATIC");
  return <Popover>
    <PopoverTrigger asChild>
      <Button type="button" size="icon" variant="ghost" tooltip={t("agent.permissions")}
        aria-label={automatic ? `${t("agent.permissions")}: ${t("agent.permissions.automatic")}` : t("agent.permissions")}
        className={automatic ? "size-7 shrink-0 text-warning" : "size-7 shrink-0 text-muted-foreground hover:text-foreground"}>
        <ShieldCheck />
      </Button>
    </PopoverTrigger>
    <PopoverContent side="top" align="start" className="w-[min(22rem,88vw)] space-y-3 p-3">
      <p className="text-sm font-medium">{t("agent.permissions")}</p>
      <div className="space-y-2">
        {kinds.map(kind => <div key={kind} role="group" aria-label={t(`agent.permissions.${kind}`)}
          className="flex items-center justify-between gap-3">
          <span className="min-w-0 text-sm">{t(`agent.permissions.${kind}`)}</span>
          <Segmented size="sm" value={value[kind]} onChange={level => onChange({ ...value, [kind]: level })}
            options={levelsWithin(limit[kind]).map(level => ({ value: level, label: t(`agent.permissions.${level.toLowerCase()}`) }))} />
        </div>)}
      </div>
      <p className="text-xs text-muted-foreground">{t("agent.permissions.hint")}</p>
      {automatic && <p role="status" className="text-xs text-warning">{t("agent.permissions.automatic.hint")}</p>}
    </PopoverContent>
  </Popover>;
}
