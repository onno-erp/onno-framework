import { useState } from "react";
import { ChevronDown, Search, Trash2 } from "lucide-react";
import type { ChatGptConversationSummary } from "../../lib/api";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { useWindow } from "../ui/window-manager";

interface Props {
  title: string;
  chats: ChatGptConversationSummary[];
  activeId: string;
  busyId?: string;
  ready: boolean;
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

export function ChatGptHistory(props: Props) {
  const { state } = useWindow();
  return state === "minimized" ? props.title : <HistoryMenu {...props} />;
}

function HistoryMenu({ title, chats, activeId, busyId, ready, onSelect, onRequestDelete }: Props) {
  const t = useMessages();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const shown = chats.filter(chat => (chat.title || t("chatgpt.newChat")).toLocaleLowerCase().includes(query));

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) setSearch("");
  }

  return <Popover open={open} onOpenChange={changeOpen}>
    <PopoverTrigger asChild>
      <button type="button" disabled={!ready} aria-label={t("chatgpt.historyTitle", { title })}
        className="flex h-7 max-w-full items-center gap-1 rounded-md px-1 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="truncate">{title}</span>
        <ChevronDown aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" sideOffset={7} className="w-[min(20.5rem,90vw)] overflow-hidden rounded-[16px] bg-card p-1 shadow-xl">
      <label className="flex h-10 items-center gap-2 border-b border-border px-2.5 text-muted-foreground">
        <Search aria-hidden className="size-3.5 shrink-0" />
        <input aria-label={t("chatgpt.searchChats")} placeholder={t("chatgpt.searchChats")}
          value={search} onChange={event => setSearch(event.target.value)}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground" />
      </label>
      <div className="max-h-60 overflow-y-auto pt-0.5">
        {!shown.length && <p className="px-2.5 py-2 text-sm text-muted-foreground">
          {t(query ? "chatgpt.noMatches" : "chatgpt.noChats")}
        </p>}
        {shown.map(chat => {
          const label = chat.title || t("chatgpt.newChat");
          return <div key={chat.id} className="group relative rounded-lg hover:bg-accent focus-within:bg-accent">
            <button type="button" aria-current={chat.id === activeId ? "true" : undefined}
              onClick={() => { onSelect(chat.id); changeOpen(false); }}
              className="flex h-10 w-full min-w-0 items-center gap-3 rounded-lg pl-2.5 pr-9 text-left text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(hover:hover)]:pr-2.5">
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {chat.updatedAt && <span aria-hidden className="shrink-0 text-xs tabular-nums text-muted-foreground [@media(hover:hover)]:group-hover:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-0">{age(chat.updatedAt)}</span>}
            </button>
            <Button size="toolbar" variant="ghost" aria-label={t("chatgpt.deleteNamed", { title: label })}
              tooltip={t("chatgpt.deleteChat")} disabled={busyId === chat.id}
              className="absolute right-0.5 top-1 text-muted-foreground hover:text-destructive [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100"
              onClick={() => { changeOpen(false); onRequestDelete(chat); }}>
              <Trash2 />
            </Button>
          </div>;
        })}
      </div>
    </PopoverContent>
  </Popover>;
}
