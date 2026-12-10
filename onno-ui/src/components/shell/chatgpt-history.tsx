import { useRef, useState } from "react";
import { History, LoaderCircle, Search, Trash2, X } from "lucide-react";
import type { ChatGptConversationSummary } from "../../lib/api";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { barItem, type ChatGptTab } from "./chatgpt-bar";
import { cn } from "../../lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

interface Props {
  chats: ChatGptConversationSummary[];
  activeId: string;
  busyIds: ReadonlySet<string>;
  unreadIds: ReadonlySet<string>;
  ready: boolean;
  /** Open chats to list first, with a count on the button: a narrow screen has no tab strip. */
  openTabs?: ChatGptTab[];
  onCloseTab?: (id: string) => void;
  onSelect: (id: string) => void;
  onRequestDelete: (chat: ChatGptConversationSummary) => void;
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

function groupByDate(chats: ChatGptConversationSummary[]) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const monday = new Date(today);
  monday.setDate(today.getDate() - (today.getDay() + 6) % 7);
  const groups: Record<HistoryGroup, ChatGptConversationSummary[]> = {
    today: [], yesterday: [], thisWeek: [], older: [],
  };
  for (const chat of chats) {
    const date = new Date(chat.updatedAt ?? "");
    const group = date >= today ? "today" : date >= yesterday ? "yesterday" : date >= monday ? "thisWeek" : "older";
    groups[group].push(chat);
  }
  return groups;
}

export function ChatGptHistory({ chats, activeId, busyIds, unreadIds, ready, openTabs, onCloseTab, onSelect, onRequestDelete }: Props) {
  const t = useMessages();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  // Picking a chat moves focus into its composer; only a dismissal hands it back to the button.
  const picked = useRef(false);
  const query = search.trim().toLocaleLowerCase();
  const matches = (label: string) => label.toLocaleLowerCase().includes(query);
  const openIds = new Set(openTabs?.map(tab => tab.id));
  const shownTabs = openTabs?.filter(tab => matches(tab.label)) ?? [];
  const shown = chats.filter(chat => !openIds.has(chat.id) && matches(chat.title || t("chatgpt.newChat")));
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

  const count = openTabs?.length ?? 0;
  const buttonLabel = count ? t("chatgpt.historyOpen", { count }) : t("chatgpt.history");

  return <Popover open={open} onOpenChange={changeOpen}>
    <PopoverTrigger asChild>
      <Button type="button" size="toolbar" variant="ghost" tooltip={buttonLabel} disabled={!ready}
        aria-label={buttonLabel}
        className={cn(barItem, "min-w-8 gap-1 px-1.5 md:px-[5px] text-muted-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground md:min-w-6")}>
        <History aria-hidden />
        {count > 0 && <span aria-hidden className="rounded-full bg-primary/10 px-1.5 text-[11px] tabular-nums leading-4 text-primary">{count}</span>}
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" side="top" sideOffset={8}
      onCloseAutoFocus={event => { if (picked.current) event.preventDefault(); }} className="w-[min(23rem,90vw)] overflow-hidden rounded-panel bg-card p-1 shadow-xl">
      <label className="flex h-10 items-center gap-2 border-b border-border px-2.5 text-muted-foreground">
        <Search aria-hidden className="size-3.5 shrink-0" />
        <input aria-label={t("chatgpt.searchChats")} placeholder={t("chatgpt.searchChats")}
          value={search} onChange={event => setSearch(event.target.value)}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground" />
      </label>
      <div className="max-h-[min(20rem,50vh)] overflow-y-auto pt-0.5">
        {shownTabs.length > 0 && <div>
          <p className="px-2.5 pb-1 pt-2 text-xs text-muted-foreground">{t("chatgpt.openChats")}</p>
          {shownTabs.map(tab => <div key={tab.id} className="relative rounded-lg hover:bg-accent focus-within:bg-accent">
            <button type="button" aria-current={tab.id === activeId ? "true" : undefined} aria-busy={tab.loading || undefined}
              aria-description={tab.unread ? t("chatgpt.unreadReply") : undefined}
              onClick={() => pick(tab.id)}
              className="flex h-10 w-full min-w-0 items-center gap-3 rounded-lg pl-2.5 pr-9 text-left text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              {tab.loading ? <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
                : tab.unread && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />}
              <span className="min-w-0 flex-1 truncate">{tab.label}</span>
            </button>
            <Button size="toolbar" variant="ghost" aria-label={t("chatgpt.closeTab", { title: tab.label })} tooltip={false}
              className="absolute right-0.5 top-1 w-8 px-0 text-muted-foreground [&_svg]:size-3.5"
              onClick={() => onCloseTab?.(tab.id)}>
              <X aria-hidden />
            </Button>
          </div>)}
        </div>}
        {!shown.length && !shownTabs.length && <p className="px-2.5 py-2 text-sm text-muted-foreground">
          {t(query ? "chatgpt.noMatches" : "chatgpt.noChats")}
        </p>}
        {historyGroups.map(group => groups[group].length > 0 && (
          <div key={group} className="border-t border-border first:border-t-0">
            <p className="px-2.5 pb-1 pt-2 text-xs text-muted-foreground">{t(`chatgpt.history.${group}`)}</p>
            {groups[group].map(chat => {
              const label = chat.title || t("chatgpt.newChat");
              return <div key={chat.id} className="group relative rounded-lg hover:bg-accent focus-within:bg-accent">
                <button type="button" aria-current={chat.id === activeId ? "true" : undefined}
                  aria-description={unreadIds.has(chat.id) ? t("chatgpt.unreadReply") : undefined}
                  onClick={() => pick(chat.id)}
                  className="flex h-10 w-full min-w-0 items-center gap-3 rounded-lg pl-2.5 pr-9 text-left text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(hover:hover)]:pr-2.5">
                  {unreadIds.has(chat.id) && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />}
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  {chat.updatedAt && <span aria-hidden className="shrink-0 text-xs tabular-nums text-muted-foreground [@media(hover:hover)]:group-hover:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-0">{age(chat.updatedAt)}</span>}
                </button>
                <Button size="toolbar" variant="ghost" aria-label={t("chatgpt.deleteNamed", { title: label })}
                  tooltip={t("chatgpt.deleteChat")} disabled={busyIds.has(chat.id)}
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
