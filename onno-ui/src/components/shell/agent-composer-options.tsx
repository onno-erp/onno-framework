import { ChevronDown } from "lucide-react";
import type { AgentMode, AgentModel } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useMessages } from "../../providers/messages-provider";
import { ContextMenuCheckboxItem, ContextMenuLabel, ContextMenuSeparator, DropdownMenu } from "../ui/context-menu";

const MODES = ["guided", "plan", "builder"] as const;
const EFFORT_NAMES = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const trigger = "inline-flex h-7 min-w-0 items-center gap-1.5 rounded-field px-2 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** One model without settings is no choice. */
export const offersModelChoice = (models: AgentModel[], selected?: AgentModel) =>
  models.length !== 1 || !!selected?.efforts.length;

interface Props {
  /** The writing modes of a plain text chat; an assistant that works in the application has none. */
  modes: boolean;
  mode: AgentMode;
  onMode: (mode: AgentMode) => void;
  models: AgentModel[];
  selected?: AgentModel;
  onModel: (id: string) => void;
  effort: string;
  onEffort: (effort: string) => void;
  modelsUnavailable: boolean;
}

export function AgentComposerOptions({ modes, mode, onMode, models, selected, onModel, effort, onEffort, modelsUnavailable }: Props) {
  const t = useMessages();
  const effortLabel = (value: string) => EFFORT_NAMES.includes(value) ? t(`agent.effort.${value}`) : value;
  const levels = selected?.efforts ?? [];
  const displayEffort = levels.length ? effort || selected?.defaultEffort : "";
  const modelName = selected?.label || t("agent.autoModel");
  return <>
    {modes && <DropdownMenu label={t("agent.mode")} side="top" align="start" className="w-[min(18rem,88vw)]" trigger={
      <button type="button" className={cn(trigger, "shrink-0")} aria-label={`${t("agent.mode")}: ${t(`agent.mode.${mode}`)}`}>
        {t(`agent.mode.${mode}`)}
        <ChevronDown aria-hidden className="size-3" />
      </button>}>
      {MODES.map(value => <ContextMenuCheckboxItem key={value} role="menuitemradio" closeOnSelect checked={mode === value} onSelect={() => onMode(value)}>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{t(`agent.mode.${value}`)}</span>
          <span className="block text-xs text-muted-foreground">{t(`agent.mode.${value}.description`)}</span>
        </span>
      </ContextMenuCheckboxItem>)}
    </DropdownMenu>}
    {offersModelChoice(models, selected) && <DropdownMenu label={t("agent.model")} side="top" align="start" className="w-[min(17rem,88vw)]" trigger={
      <button type="button" className={trigger}
        aria-label={`${t("agent.model")}: ${[modelName, displayEffort && effortLabel(displayEffort)].filter(Boolean).join(", ")}`}>
        <span className="truncate">{modelName}</span>
        {displayEffort && <span className="shrink-0 border-l border-border pl-1.5">{effortLabel(displayEffort)}</span>}
        <ChevronDown aria-hidden className="size-3 shrink-0" />
      </button>}>
      <div className="max-h-48 overflow-y-auto">
        {models.map(option => <ContextMenuCheckboxItem key={option.id} role="menuitemradio" closeOnSelect checked={option.id === selected?.id} onSelect={() => onModel(option.id)}>
          <span className="min-w-0 flex-1 truncate">{option.label}</span>
        </ContextMenuCheckboxItem>)}
        {!models.length && <p className="px-2 py-1.5 text-sm text-muted-foreground">
          {t(modelsUnavailable ? "agent.error.models" : "agent.error.model")}
        </p>}
      </div>
      {levels.length > 0 && <>
        <ContextMenuSeparator />
        <ContextMenuLabel>{t("agent.effort")}</ContextMenuLabel>
        {levels.map(value => <ContextMenuCheckboxItem key={value} role="menuitemradio" closeOnSelect checked={value === displayEffort} onSelect={() => onEffort(value)}>
          {effortLabel(value)}
        </ContextMenuCheckboxItem>)}
      </>}
    </DropdownMenu>}
  </>;
}
