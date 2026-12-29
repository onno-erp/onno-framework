import { useRef, useState } from "react";
import { History, Trash2 } from "lucide-react";
import type { AgentConversationSummary } from "../../lib/api";
import { useAppLocale, useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { OptionGroupLabel, OptionListMessage } from "../ui/option";
import { SearchInput } from "../ui/search-input";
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

/** "5m", "3h", "2d" in the app's language. */
function age(timestamp: string | undefined, locale: string | undefined): string {
  if (!timestamp) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(timestamp)) / 60000));
  if (!Number.isFinite(minutes)) return "";
  const [value, unit] = minutes < 60 ? [minutes, "minute"] : minutes < 1440 ? [Math.floor(minutes / 60), "hour"] : [Math.floor(minutes / 1440), "day"];
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "narrow" }).format(value);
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
  const locale = useAppLocale();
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
        className={cn(barItem, "w-7 px-0 data-[state=open]:bg-foreground/5 data-[state=open]:text-foreground [&_svg]:size-4")}>
        <History aria-hidden />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" side="top" sideOffset={8}
      onCloseAutoFocus={event => { if (picked.current) event.preventDefault(); }} className="w-[min(23rem,90vw)] overflow-hidden p-0">
      <SearchInput variant="menu" placeholder={t("agent.searchChats")} value={search} onValueChange={setSearch} />
      <div className="max-h-[min(20rem,50vh)] overflow-y-auto p-1">
        {!shown.length && <OptionListMessage>
          {t(query ? "agent.noMatches" : "agent.noChats")}
        </OptionListMessage>}
        {historyGroups.map(group => groups[group].length > 0 && (
          <div key={group}>
            <OptionGroupLabel>{t(`agent.history.${group}`)}</OptionGroupLabel>
            {groups[group].map(chat => {
              const label = chat.title || t("agent.newChat");
              return <div key={chat.id} className="group relative rounded-field hover:bg-accent focus-within:bg-accent">
                <button type="button" aria-current={chat.id === activeId ? "true" : undefined}
                  aria-description={unreadIds.has(chat.id) ? t("agent.unreadReply") : undefined}
                  onClick={() => pick(chat.id)}
                  className="flex h-9 w-full min-w-0 items-center gap-2 rounded-field pl-2 pr-9 text-left text-sm max-md:h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(hover:hover)]:pr-2">
                  {unreadIds.has(chat.id) && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />}
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  {chat.updatedAt && <span aria-hidden className="shrink-0 text-xs tabular-nums text-muted-foreground [@media(hover:hover)]:group-hover:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-0">{age(chat.updatedAt, locale)}</span>}
                </button>
                <Button size="icon" variant="ghost" aria-label={t("agent.deleteNamed", { title: label })}
                  tooltip={t("agent.deleteChat")} disabled={busyIds.has(chat.id)}
                  className="absolute right-1 top-1/2 size-7 -translate-y-1/2 rounded-field text-muted-foreground hover:text-destructive [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100"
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
