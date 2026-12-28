import { useRef, useState } from "react";
import { History, Search, Trash2 } from "lucide-react";
import type { AgentConversationSummary } from "../../lib/api";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { barItem } from "./agent-bar";
import { cn } from "../../lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

interface Props {
  chats: AgentConversationSummary[];
  activeId: string;
  busyIds: ReadonlySet<string>;
  unreadIds: ReadonlySet<string>;
  ready: boolean;
  onSelect: (id: string) => void;
  onRequestDelete: (chat: AgentConversationSummary) => void;
}

const minutesFormat = new Intl.NumberFormat(undefined, { style: "unit", unit: "minute", unitDisplay: "narrow" });
const hoursFormat = new Intl.NumberFormat(undefined, { style: "unit", unit: "hour", unitDisplay: "narrow" });
const daysFormat = new Intl.NumberFormat(undefined, { style: "unit", unit: "day", unitDisplay: "narrow" });

function age(timestamp?: string): string {
  if (!timestamp) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(timestamp)) / 60000));
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 60) return minutesFormat.format(minutes);
  if (minutes < 1440) return hoursFormat.format(Math.floor(minutes / 60));
  return daysFormat.format(Math.floor(minutes / 1440));
}

const historyGroups = ["today", "yesterday", "thisWeek", "older"] as const;
type HistoryGroup = typeof historyGroups[number];

function groupByDate(chats: AgentConversationSummary[]) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const monday = new Date(today);
  monday.setDate(today.getDate() - (today.getDay() + 6) % 7);
  const groups: Record<HistoryGroup, AgentConversationSummary[]> = {
    today: [], yesterday: [], thisWeek: [], older: [],
  };
  for (const chat of chats) {
    const date = new Date(chat.updatedAt ?? "");
    const group = date >= today ? "today" : date >= yesterday ? "yesterday" : date >= monday ? "thisWeek" : "older";
    groups[group].push(chat);
  }
  return groups;
}

export function AgentHistory({ chats, activeId, busyIds, unreadIds, ready, onSelect, onRequestDelete }: Props) {
  const t = useMessages();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  // Picking a chat moves focus into its composer; only a dismissal hands it back to the button.
  const picked = useRef(false);
  const query = search.trim().toLocaleLowerCase();
  const matches = (label: string) => label.toLocaleLowerCase().includes(query);
  const shown = chats.filter(chat => matches(chat.title || t("agent.newChat")));
  const groups = groupByDate(shown);

  function changeOpen(next: boolean) {
    if (next) picked.current = false;
    setOpen(next);
    if (!next) setSearch("");
  }

  function pick(id: string) {
    picked.current = true;
    onSelect(id);
    changeOpen(false);
  }

  return <Popover open={open} onOpenChange={changeOpen}>
    <PopoverTrigger asChild>
      <Button type="button" size="toolbar" variant="ghost" tooltip={t("agent.history")} disabled={!ready}
        aria-label={t("agent.history")}
        className={cn(barItem, "min-w-6 px-[5px] text-muted-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground")}>
        <History aria-hidden />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" side="top" sideOffset={8}
      onCloseAutoFocus={event => { if (picked.current) event.preventDefault(); }} className="w-[min(23rem,90vw)] overflow-hidden rounded-panel bg-card p-1 shadow-xl">
      <label className="flex h-10 items-center gap-2 border-b border-border px-2.5 text-muted-foreground">
        <Search aria-hidden className="size-3.5 shrink-0" />
        <input aria-label={t("agent.searchChats")} placeholder={t("agent.searchChats")}
          value={search} onChange={event => setSearch(event.target.value)}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground" />
      </label>
      <div className="max-h-[min(20rem,50vh)] overflow-y-auto pt-0.5">
        {!shown.length && <p className="px-2.5 py-2 text-sm text-muted-foreground">
          {t(query ? "agent.noMatches" : "agent.noChats")}
        </p>}
        {historyGroups.map(group => groups[group].length > 0 && (
          <div key={group} className="border-t border-border first:border-t-0">
            <p className="px-2.5 pb-1 pt-2 text-xs text-muted-foreground">{t(`agent.history.${group}`)}</p>
            {groups[group].map(chat => {
              const label = chat.title || t("agent.newChat");
              return <div key={chat.id} className="group relative rounded-lg hover:bg-accent focus-within:bg-accent">
                <button type="button" aria-current={chat.id === activeId ? "true" : undefined}
                  aria-description={unreadIds.has(chat.id) ? t("agent.unreadReply") : undefined}
                  onClick={() => pick(chat.id)}
                  className="flex h-10 w-full min-w-0 items-center gap-3 rounded-lg pl-2.5 pr-9 text-left text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(hover:hover)]:pr-2.5">
                  {unreadIds.has(chat.id) && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />}
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  {chat.updatedAt && <span aria-hidden className="shrink-0 text-xs tabular-nums text-muted-foreground [@media(hover:hover)]:group-hover:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-0">{age(chat.updatedAt)}</span>}
                </button>
                <Button size="toolbar" variant="ghost" aria-label={t("agent.deleteNamed", { title: label })}
                  tooltip={t("agent.deleteChat")} disabled={busyIds.has(chat.id)}
                  className="absolute right-0.5 top-1 text-muted-foreground hover:text-destructive [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100"
                  onClick={() => { changeOpen(false); onRequestDelete(chat); }}>
                  <Trash2 />
                </Button>
              </div>;
            })}
          </div>
        ))}
      </div>
    </PopoverContent>
  </Popover>;
}
