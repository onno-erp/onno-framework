import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import type { ChatGptMode, ChatGptModel } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useMessages } from "../../providers/messages-provider";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

const MODES = ["guided", "plan", "builder"] as const;
const EFFORT_NAMES = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const trigger = "inline-flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const item = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface Props {
  mode: ChatGptMode;
  onMode: (mode: ChatGptMode) => void;
  models: ChatGptModel[];
  selected?: ChatGptModel;
  onModel: (id: string) => void;
  effort: string;
  onEffort: (effort: string) => void;
  modelsUnavailable: boolean;
}

export function ChatGptComposerOptions({ mode, onMode, models, selected, onModel, effort, onEffort, modelsUnavailable }: Props) {
  const t = useMessages();
  const [modeOpen, setModeOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const effortLabel = (value: string) => EFFORT_NAMES.includes(value) ? t(`chatgpt.effort.${value}`) : value;
  const levels = selected?.efforts ?? [];
  const displayEffort = levels.length ? effort || selected?.defaultEffort : "";
  return <>
    <Popover open={modeOpen} onOpenChange={setModeOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn(trigger, "shrink-0")} aria-label={t("chatgpt.mode")}>
          {t(`chatgpt.mode.${mode}`)}
          <ChevronDown aria-hidden className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" className="w-[min(18rem,88vw)] p-1.5">
        {MODES.map(value => <button key={value} type="button" className={item} aria-pressed={mode === value}
          onClick={() => { onMode(value); setModeOpen(false); }}>
          <span className="flex-1">
            <span className="block font-medium">{t(`chatgpt.mode.${value}`)}</span>
            <span className="block text-xs text-muted-foreground">{t(`chatgpt.mode.${value}.description`)}</span>
          </span>
          {value === mode && <Check aria-hidden className="size-4 shrink-0" />}
        </button>)}
      </PopoverContent>
    </Popover>
    <Popover open={modelOpen} onOpenChange={setModelOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={trigger} aria-label={t("chatgpt.model")}>
          <span className="truncate">{selected?.label || t("chatgpt.autoModel")}</span>
          {displayEffort && <span className="shrink-0 border-l border-border pl-1.5">{effortLabel(displayEffort)}</span>}
          <ChevronDown aria-hidden className="size-3 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" className="w-[min(17rem,88vw)] p-1.5">
        <div className="max-h-48 overflow-y-auto" aria-label={t("chatgpt.model")}>
          {models.map(option => <button key={option.id} type="button" className={item}
            aria-pressed={option.id === selected?.id} onClick={() => { onModel(option.id); setModelOpen(false); }}>
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            {option.id === selected?.id && <Check aria-hidden className="size-4 shrink-0" />}
          </button>)}
          {!models.length && <p className="px-2 py-1.5 text-sm text-muted-foreground">
            {t(modelsUnavailable ? "chatgpt.error.models" : "chatgpt.error.model")}
          </p>}
        </div>
        {levels.length > 0 && <div className="mt-1.5 border-t border-border pt-1.5">
          <p className="px-2 py-1 text-xs text-muted-foreground">{t("chatgpt.effort")}</p>
          {levels.map(value => <button key={value} type="button" className={item}
            aria-pressed={value === displayEffort} onClick={() => { onEffort(value); setModelOpen(false); }}>
            <span className="flex-1">{effortLabel(value)}</span>
            {value === displayEffort && <Check aria-hidden className="size-4 shrink-0" />}
          </button>)}
        </div>}
      </PopoverContent>
    </Popover>
  </>;
}
