import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { LoaderCircle, MessageCircle, Plus, X } from "lucide-react";
import { cn } from "../../lib/utils";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";

/** The bottom bar: open chats on the left of a divider, the new-chat and history controls on the right. */
export function ChatGptBar({ tabs, history, newChatActive, onNewChat, barRef, newChatRef }: {
  barRef: RefObject<HTMLElement | null>;
  newChatRef?: RefObject<HTMLButtonElement | null>;
  tabs?: ReactNode;
  history?: ReactNode;
  /** A blank chat is showing. */
  newChatActive: boolean;
  onNewChat: () => void;
}) {
  const t = useMessages();

  return <footer ref={barRef}
    className="mx-2 mb-[max(0.5rem,env(safe-area-inset-bottom))] flex h-10 shrink-0 items-center justify-end gap-1 rounded-panel border border-border bg-card px-1 md:h-8">
    {tabs}
    {tabs ? <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" /> : null}
    <Button ref={newChatRef} type="button" variant="ghost" size="toolbar" tooltip={t("chatgpt.newChat.tooltip")}
      aria-pressed={newChatActive}
      className="h-8 gap-1 px-2 font-normal text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground [&_svg]:size-3.5 md:h-6"
      onClick={onNewChat}>
      <Plus aria-hidden />{t("chatgpt.newChat")}
    </Button>
    {history}
  </footer>;
}

export interface ChatGptTab {
  id: string;
  label: string;
  loading: boolean;
  unread: boolean;
}

export const chatTabId = (prefix: string, id: string) => `${prefix}tab-${id}`;

/** The open chats as a tablist: arrow keys move between them, Delete or a middle click closes one. */
export function ChatGptTabs({ tabs, activeId, selectedId, idPrefix, panelId, onSelect, onToggle, onClose }: {
  tabs: ChatGptTab[];
  /** The chat last shown; it stays the strip's tab stop while the window is hidden. */
  activeId: string;
  /** The chat showing in the window, or "" while it is hidden. */
  selectedId: string;
  idPrefix: string;
  panelId: string;
  /** Show this chat without moving focus off the strip (keyboard navigation). */
  onSelect: (id: string) => void;
  /** A click: show the chat, or hide the window when it is already showing. */
  onToggle: (id: string) => void;
  onClose: (id: string) => void;
}) {
  const t = useMessages();
  const strip = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ start: false, end: false });

  useLayoutEffect(() => {
    const element = strip.current;
    if (!element) return;
    const measure = () => {
      const start = element.scrollLeft > 1;
      const end = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
      setFade(previous => previous.start === start && previous.end === end ? previous : { start, end });
    };
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      element.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [tabs.length]);

  useLayoutEffect(() => {
    if (selectedId) document.getElementById(chatTabId(idPrefix, selectedId))?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [idPrefix, selectedId, tabs.length]);

  const stopId = tabs.some(tab => tab.id === activeId) ? activeId : tabs[0]?.id;

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = tabs.length - 1;
    const target = event.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : event.key === "Home" ? 0 : event.key === "End" ? last : -1;
    if (target >= 0) {
      event.preventDefault();
      const { id } = tabs[target];
      onSelect(id);
      document.getElementById(chatTabId(idPrefix, id))?.focus();
    } else if (event.key === "Delete") {
      event.preventDefault();
      const next = tabs[index + 1] ?? tabs[index - 1];
      onClose(tabs[index].id);
      if (next) document.getElementById(chatTabId(idPrefix, next.id))?.focus();
    }
  }

  const edge = "transparent, black 1.5rem";
  const mask = fade.start || fade.end
    ? `linear-gradient(to right, ${fade.start ? edge : "black, black"}, ${fade.end ? "black calc(100% - 1.5rem), transparent" : "black"})`
    : undefined;

  return <div ref={strip} role="tablist" aria-label={t("chatgpt.openChats")} aria-orientation="horizontal"
    data-fade-start={fade.start || undefined} data-fade-end={fade.end || undefined}
    style={{ maskImage: mask, WebkitMaskImage: mask }}
    className="flex min-w-0 gap-0.5 overflow-x-auto [scrollbar-width:none]">
    {tabs.map((tab, index) => {
      const selected = tab.id === selectedId;
      return <div key={tab.id} data-active={selected || undefined}
        className={cn("group flex h-8 w-40 shrink-0 items-center rounded-control border border-transparent text-muted-foreground md:h-6",
          "hover:bg-accent/60 data-[active=true]:border-border data-[active=true]:bg-accent data-[active=true]:text-foreground")}
        onMouseDown={event => { if (event.button === 1) event.preventDefault(); }}
        onAuxClick={event => {
          if (event.button !== 1) return;
          event.preventDefault();
          onClose(tab.id);
        }}>
        <Button type="button" size="toolbar" variant="ghost" role="tab" id={chatTabId(idPrefix, tab.id)}
          aria-selected={selected} aria-controls={selected ? panelId : undefined} aria-busy={tab.loading || undefined}
          aria-description={tab.unread ? t("chatgpt.unreadReply") : undefined}
          tabIndex={tab.id === stopId ? 0 : -1} tooltip={tab.label}
          className={cn("h-full min-w-0 flex-1 justify-start gap-1.5 rounded-[inherit] px-2 font-normal text-inherit hover:bg-transparent hover:text-foreground",
            selected && "font-medium")}
          onKeyDown={event => onKeyDown(event, index)}
          onClick={() => onToggle(tab.id)}>
          <span aria-hidden className="grid size-3.5 shrink-0 place-items-center [&_svg]:size-3.5">
            {tab.loading ? <LoaderCircle className="animate-spin text-primary motion-reduce:animate-none" />
              : tab.unread ? <span className="size-1.5 rounded-full bg-primary" />
              : <MessageCircle className={selected ? "text-primary" : undefined} />}
          </span>
          <span className="truncate">{tab.label}</span>
        </Button>
        <Button type="button" size="toolbar" variant="ghost" aria-label={t("chatgpt.closeTab", { title: tab.label })}
          tooltip={false} tabIndex={selected ? 0 : -1}
          className="mr-0.5 h-7 w-7 px-0 text-muted-foreground hover:text-foreground [&_svg]:size-3 md:h-5 md:w-5 [@media(hover:hover)]:hidden [@media(hover:hover)]:group-hover:inline-flex [@media(hover:hover)]:group-focus-within:inline-flex [@media(hover:hover)]:group-data-[active=true]:inline-flex"
          onClick={() => onClose(tab.id)}>
          <X aria-hidden />
        </Button>
      </div>;
    })}
  </div>;
}
