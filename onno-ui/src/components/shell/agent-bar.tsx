import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { LoaderCircle, MessageCircle, X } from "lucide-react";
import { cn } from "../../lib/utils";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";

/**
 * The agent strip: open chats, the agent button and the history, on the canvas under the content
 * panels. It mirrors the tab strip above them, so both edges of the workspace read alike. The chat
 * window stands on `barRef`.
 */
export function AgentBar({ tabs, history, newChatActive, onNewChat, barRef, newChatRef }: {
  barRef: RefObject<HTMLDivElement | null>;
  newChatRef?: RefObject<HTMLButtonElement | null>;
  tabs?: ReactNode;
  history?: ReactNode;
  /** A blank chat is showing. */
  newChatActive: boolean;
  onNewChat: () => void;
}) {
  const t = useMessages();

  return <footer aria-label={t("agent.strip")}
    className="shrink-0 px-2 pb-[max(0.375rem,env(safe-area-inset-bottom))] pt-1.5">
    <div ref={barRef} className="flex h-7 items-center justify-end gap-1">
      {tabs}
      <Button ref={newChatRef} type="button" variant="ghost" size="toolbar" tooltip={t("agent.newChat.tooltip")}
        aria-pressed={newChatActive}
        className={cn(barItem, "gap-1.5 px-2 text-sm font-medium aria-pressed:border-border aria-pressed:bg-card aria-pressed:text-foreground dark:aria-pressed:bg-secondary [&_svg]:size-3.5")}
        onClick={onNewChat}>
        <MessageCircle aria-hidden />{t("agent.launch")}
      </Button>
      {history}
    </div>
  </footer>;
}

/** Every control in the strip has the workspace tabs' height, radius and hover. */
export const barItem = "h-7 shrink-0 rounded-field border border-transparent text-muted-foreground shadow-none hover:bg-foreground/5 hover:text-foreground";

export interface AgentTab {
  id: string;
  label: string;
  loading: boolean;
  unread: boolean;
}

export const chatTabId = (prefix: string, id: string) => `${prefix}tab-${id}`;

/** The open chats as a tablist: arrow keys move between them, Delete or a middle click closes one. */
export function AgentTabs({ tabs, activeId, selectedId, idPrefix, panelId, onSelect, onToggle, onClose }: {
  tabs: AgentTab[];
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
    // The whole chip, close button included; its scroll margin keeps it clear of the faded edge.
    if (selectedId) document.getElementById(chatTabId(idPrefix, selectedId))?.parentElement?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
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

  return <div ref={strip} role="tablist" aria-label={t("agent.openChats")} aria-orientation="horizontal"
    data-fade-start={fade.start || undefined} data-fade-end={fade.end || undefined}
    style={{ maskImage: mask, WebkitMaskImage: mask }}
    className="flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none]">
    {tabs.map((tab, index) => {
      const selected = tab.id === selectedId;
      return <div key={tab.id} data-active={selected || undefined}
        className={cn(barItem, "group flex min-w-0 max-w-64 scroll-mx-6 items-center pl-0.5 text-sm font-medium",
          selected && "border-border bg-card text-foreground hover:bg-card dark:bg-secondary dark:hover:bg-secondary")}
        onMouseDown={event => { if (event.button === 1) event.preventDefault(); }}
        onAuxClick={event => {
          if (event.button !== 1) return;
          event.preventDefault();
          onClose(tab.id);
        }}>
        <Button type="button" size="toolbar" variant="ghost" role="tab" id={chatTabId(idPrefix, tab.id)}
          aria-selected={selected} aria-controls={selected ? panelId : undefined} aria-busy={tab.loading || undefined}
          aria-description={tab.unread ? t("agent.unreadReply") : undefined}
          tabIndex={tab.id === stopId ? 0 : -1} tooltip={tab.label}
          className={cn("h-full min-w-0 flex-1 justify-start gap-1.5 rounded-field px-2 text-sm font-medium text-inherit hover:bg-transparent hover:text-inherit focus-visible:ring-inset [&_svg]:size-3.5",
            tab.unread && "text-foreground")}
          onKeyDown={event => onKeyDown(event, index)}
          onClick={() => onToggle(tab.id)}>
          {(tab.loading || tab.unread) && <span aria-hidden className="grid size-3.5 shrink-0 place-items-center">
            {tab.loading ? <LoaderCircle className="animate-spin text-primary motion-reduce:animate-none" />
              : <span className="size-1.5 rounded-full bg-primary" />}
          </span>}
          <span className="truncate">{tab.label}</span>
        </Button>
        <Button type="button" size="toolbar" variant="ghost" aria-label={t("agent.closeTab", { title: tab.label })}
          tooltip={false} tabIndex={selected ? 0 : -1}
          className={cn("mr-1 size-5 shrink-0 rounded-[5px] px-0 text-inherit opacity-60 hover:bg-foreground/10 hover:text-inherit hover:!opacity-100 focus-visible:!opacity-100 [&_svg]:size-3.5",
            !selected && "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-60")}
          onClick={() => onClose(tab.id)}>
          <X aria-hidden />
        </Button>
      </div>;
    })}
  </div>;
}
