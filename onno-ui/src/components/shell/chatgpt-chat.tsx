import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, Ellipsis, MessageCircle } from "lucide-react";
import { api, ApiError, type ChatGptConversation, type ChatGptConversationSummary, type ChatGptModel, type ChatGptMode } from "../../lib/api";
import { useViewport } from "../../lib/viewport";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { DialogShell } from "../ui/dialog-shell";
import { Textarea } from "../ui/textarea";
import { FloatingWindow } from "../ui/window-manager";
import { ChatGptBar, ChatGptTabs, chatTabId, type ChatGptTab } from "./chatgpt-bar";
import { ChatGptHistory } from "./chatgpt-history";
import { ChatGptComposerOptions } from "./chatgpt-composer-options";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReconnect: () => void;
  onDisconnect: () => Promise<void>;
  disconnecting: boolean;
  connectionError: string;
}

const localChatPrefix = "draft:";
/** Starters for an empty chat. The assistant sees no workspace data, so they ask for writing, not lookups. */
const examplePrompts = ["chatgpt.prompt.reminder", "chatgpt.prompt.complaint", "chatgpt.prompt.checklist"];
const isLocalChat = (id: string) => id.startsWith(localChatPrefix);

function withoutEntry<T>(entries: Record<string, T>, id: string) {
  const next = { ...entries };
  delete next[id];
  return next;
}

export function ChatGptChat({ open, onOpenChange, onReconnect, onDisconnect, disconnecting, connectionError }: Props) {
  const t = useMessages();
  const phone = useViewport() === "mobile";
  const idPrefix = useId();
  const panelId = `${idPrefix}panel`;
  const barRef = useRef<HTMLElement>(null);
  const newChatRef = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  // Opening a chat puts the caret in its composer; arrowing through the tab strip does not.
  const wantFocus = useRef(true);
  const [focusRequest, setFocusRequest] = useState(0);
  const [localTitles, setLocalTitles] = useState<Record<string, string>>({});
  const [chats, setChats] = useState<ChatGptConversationSummary[]>([]);
  const [details, setDetails] = useState<Record<string, ChatGptConversation>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [tabIds, setTabIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState("");
  const [ready, setReady] = useState(false);
  const [toDelete, setToDelete] = useState<ChatGptConversationSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pendingMessages, setPendingMessages] = useState<Record<string, string>>({});
  const [unreadIds, setUnreadIds] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const draftCount = useRef(0);
  const visibleId = useRef("");
  const [models, setModels] = useState<ChatGptModel[]>([]);
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [mode, setMode] = useState<ChatGptMode>("guided");
  const [modelsUnavailable, setModelsUnavailable] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let living = true;
    api.listChatGptModels().then(({ rows }) => {
      if (living) setModels(rows);
    }).catch(() => {
      if (living) setModelsUnavailable(true);
    });
    return () => { living = false; };
  }, []);

  useEffect(() => {
    let living = true;
    api.listChatGptConversations().then(({ rows }) => {
      if (!living) return;
      setChats(rows);
    }).catch(() => {
      if (living) setErrors(previous => ({ ...previous, "": "chatgpt.error.conversation" }));
    }).finally(() => {
      if (living) setReady(true);
    });
    return () => { living = false; };
  }, []);

  useEffect(() => {
    if (!activeId || isLocalChat(activeId)) return;
    let living = true;
    api.getChatGptConversation(activeId).then(chat => {
      if (living) setDetails(previous => previous[chat.id] ? previous : { ...previous, [chat.id]: chat });
    }).catch(() => {
      if (living) setErrors(previous => ({ ...previous, [activeId]: "chatgpt.error.conversation" }));
    });
    return () => { living = false; };
  }, [activeId]);

  const selectedModel = models.find(option => option.id === model) ?? models.find(option => option.preferred) ?? models[0];
  const selected = details[activeId];
  const pending = pendingMessages[activeId];
  const busyIds = new Set(Object.keys(pendingMessages));
  const error = errors[activeId];
  const canSend = ready && !pending && (!activeId || isLocalChat(activeId) || !!selected);

  useLayoutEffect(() => {
    visibleId.current = open ? activeId : "";
  }, [open, activeId]);
  useEffect(() => {
    if (open) end.current?.scrollIntoView?.({ block: "end" });
  }, [open, selected, pending]);

  useEffect(() => {
    if (!open || !wantFocus.current) return;
    // The window mounts in the same commit; wait a frame so its own focus handling sees the composer.
    const frame = requestAnimationFrame(() => {
      wantFocus.current = false;
      composer.current?.focus({ preventScroll: true });
    });
    // A dialog closing at the same moment (sign-in, history) hands focus back afterwards: if that
    // left it on nothing, or on the window frame, the composer takes it again.
    const settle = window.setTimeout(() => {
      const field = composer.current;
      const focused = document.activeElement;
      if (field && (!focused || focused === document.body || focused === field.closest("[data-onno-window]"))) {
        field.focus({ preventScroll: true });
      }
    }, 200);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
    };
  }, [open, activeId, focusRequest]);

  function remember(chat: ChatGptConversation) {
    setDetails(previous => ({ ...previous, [chat.id]: chat }));
    const { id, title, updatedAt } = chat;
    setChats(previous => [{ id, title, updatedAt }, ...previous.filter(item => item.id !== id)]);
  }

  function showError(reason: unknown, id: string) {
    const key = reason instanceof ApiError && reason.message.startsWith("chatgpt.error.")
      ? reason.message : "chatgpt.error.generic";
    if (key === "chatgpt.error.reconnect") {
      onReconnect();
    } else {
      setErrors(previous => ({ ...previous, [id]: key }));
    }
  }

  function openChat(id: string, focus = true) {
    wantFocus.current = focus;
    if (focus) setFocusRequest(previous => previous + 1);
    if (id) {
      setTabIds(previous => previous.includes(id) ? previous : [...previous, id]);
      setUnreadIds(previous => {
        if (!previous.has(id)) return previous;
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
    }
    setActiveId(id);
    onOpenChange(true);
  }

  /** Hides the window and leaves focus on the control that brings it back. */
  function hide() {
    onOpenChange(false);
    (document.getElementById(chatTabId(idPrefix, activeId)) ?? newChatRef.current)?.focus();
  }

  function toggleChat(id: string) {
    if (open && activeId === id) onOpenChange(false);
    else openChat(id);
  }

  function closeTab(id: string) {
    setTabIds(previous => previous.filter(tabId => tabId !== id));
    if (id === activeId) {
      setActiveId("");
      onOpenChange(false);
    }
    if (isLocalChat(id)) {
      setDrafts(previous => withoutEntry(previous, id));
      setErrors(previous => withoutEntry(previous, id));
      setLocalTitles(previous => withoutEntry(previous, id));
    }
  }

  async function remove() {
    if (!toDelete || deleting) return;
    const { id } = toDelete;
    setDeleting(true);
    try {
      await api.deleteChatGptConversation(id);
      setChats(previous => previous.filter(chat => chat.id !== id));
      closeTab(id);
      setDetails(previous => withoutEntry(previous, id));
      setDrafts(previous => withoutEntry(previous, id));
      setErrors(previous => withoutEntry(previous, id));
    } catch (reason) {
      showError(reason, activeId);
    } finally {
      setDeleting(false);
      setToDelete(null);
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = drafts[activeId]?.trim();
    if (!canSend || !text) return;

    const id = activeId || `${localChatPrefix}${++draftCount.current}`;
    const local = isLocalChat(id);
    if (!activeId) openChat(id);
    // The tab is named after the first message right away; the composer is free for the next one.
    if (local) setLocalTitles(previous => previous[id] ? previous : { ...previous, [id]: text });
    setDrafts(previous => withoutEntry(withoutEntry(previous, ""), id));
    setErrors(previous => withoutEntry(previous, id));
    setPendingMessages(previous => ({ ...previous, [id]: text }));
    try {
      const chat = await api.sendChatGptMessage(local ? "" : id, text, selectedModel?.id, mode, effort || undefined);
      remember(chat);
      if (visibleId.current !== id) setUnreadIds(previous => new Set(previous).add(chat.id));
      if (local) {
        setTabIds(previous => previous.map(tabId => tabId === id ? chat.id : tabId));
        setActiveId(previous => previous === id ? chat.id : previous);
        setLocalTitles(previous => withoutEntry(previous, id));
        // Whatever was typed while waiting follows the chat to its saved id.
        setDrafts(previous => previous[id] ? { ...withoutEntry(previous, id), [chat.id]: previous[id] } : previous);
      }
      if (visibleId.current === id) {
        const field = composer.current;
        const focused = document.activeElement;
        if (field && (!focused || focused === document.body || field.closest("[data-onno-window]")?.contains(focused))) {
          field.focus({ preventScroll: true });
        }
      }
    } catch (reason) {
      // The message was not delivered: hand it back, unless the user has typed the next one.
      setDrafts(previous => previous[id] ? previous : { ...previous, [id]: text });
      showError(reason, id);
    } finally {
      setPendingMessages(previous => withoutEntry(previous, id));
    }
  }

  const labelOf = (id: string) => chats.find(chat => chat.id === id)?.title || localTitles[id] || t("chatgpt.newChat");
  const title = labelOf(activeId);
  const tabs: ChatGptTab[] = tabIds.map(id => ({ id, label: labelOf(id), loading: busyIds.has(id), unread: unreadIds.has(id) }));
  const hasTab = !phone && tabIds.includes(activeId);
  const actions =
    <Popover>
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" tooltip={t("chatgpt.settings")} aria-label={t("chatgpt.settings")}
          className="size-8 text-muted-foreground hover:text-foreground">
          <Ellipsis />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="p-1">
        <Button type="button" variant="ghost" size="sm" tooltip={false} disabled={disconnecting || busyIds.size > 0}
          onClick={() => void onDisconnect()}>{t("chatgpt.disconnect")}</Button>
      </PopoverContent>
    </Popover>;

  return <>
    <ChatGptBar barRef={barRef} newChatRef={newChatRef} newChatActive={open && !activeId} onNewChat={() => toggleChat("")}
      history={<ChatGptHistory chats={chats} activeId={open ? activeId : ""} busyIds={busyIds} unreadIds={unreadIds}
        ready={ready} openTabs={phone ? tabs : undefined} onCloseTab={closeTab} onSelect={openChat} onRequestDelete={setToDelete} />}
      tabs={!phone && tabs.length > 0 && <ChatGptTabs tabs={tabs} activeId={activeId} selectedId={open ? activeId : ""}
        idPrefix={idPrefix} panelId={panelId} onSelect={id => openChat(id, false)} onToggle={toggleChat} onClose={closeTab} />} />
    <FloatingWindow open={open} onOpenChange={() => closeTab(activeId)} onMinimize={hide}
      minimizeLabel={t("chatgpt.hide")} closeLabel={t("chatgpt.closeChat")}
      title={title} headerActions={actions}
      width={400} height={540} minWidth={330} anchorRef={barRef} persist="chatgpt-chat-height"
      padded={false} bodyClassName="relative overflow-hidden">
      <div role="tabpanel" id={panelId} aria-labelledby={hasTab ? chatTabId(idPrefix, activeId) : undefined}
        aria-label={hasTab ? undefined : title} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
          {!selected?.messages.length && !pending && <div className="grid min-h-full content-center justify-items-center gap-1.5 px-2 pb-4 text-center">
            <span className="mb-2 grid size-10 place-items-center rounded-field bg-primary/10 text-primary">
              <MessageCircle aria-hidden className="size-5" />
            </span>
            <p className="text-sm font-medium">{t("chatgpt.empty")}</p>
            <p className="text-sm text-muted-foreground">{t("chatgpt.empty.hint")}</p>
            <div role="group" aria-label={t("chatgpt.examples")} className="mt-3 flex flex-wrap justify-center gap-1.5">
              {examplePrompts.map(key => <Button key={key} type="button" variant="outline" size="toolbar" tooltip={false}
                className="h-7 font-normal text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setDrafts(previous => ({ ...previous, [activeId]: t(key) }));
                  composer.current?.focus({ preventScroll: true });
                }}>{t(key)}</Button>)}
            </div>
          </div>}
          <div className="space-y-4">
            {selected?.messages.map((message, index) => <p key={index}
              className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${message.role === "user"
                ? "ml-auto w-fit max-w-[85%] rounded-panel bg-accent px-3 py-2" : "pr-6"}`}>
              {message.text}
            </p>)}
            {pending && <>
              <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-panel bg-accent px-3 py-2 text-sm">{pending}</p>
              <p role="status" className="text-sm text-muted-foreground">{t("chatgpt.thinking")}</p>
            </>}
            <div ref={end} />
          </div>
        </div>
        {/* Concentric corners: the window's radius less this 8px inset (border included) is the composer's. */}
        <form onSubmit={send} className="shrink-0 space-y-2 p-[7px] pt-0">
          {(error || connectionError) && <p role="alert" className="px-2 text-sm text-destructive">{error ? t(error) : connectionError}</p>}
          <div className="rounded-[calc(var(--radius-card)-0.5rem)] border border-border bg-background p-1 focus-within:border-ring/60">
            <Textarea ref={composer} aria-label={t("chatgpt.message")} placeholder={t("chatgpt.message")} value={drafts[activeId] ?? ""}
              className="min-h-9 max-h-36 resize-none border-0 bg-transparent px-2 py-1.5 text-sm shadow-none [field-sizing:content] focus-visible:ring-0 focus-visible:ring-offset-0"
              rows={1} maxLength={8000}
              onChange={event => setDrafts(previous => ({ ...previous, [activeId]: event.target.value }))}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  hide();
                }
              }} />
            <div className="flex min-w-0 items-center gap-1">
              <ChatGptComposerOptions mode={mode} onMode={setMode} models={models} selected={selectedModel}
                onModel={id => { setModel(id); setEffort(""); }} effort={effort} onEffort={setEffort}
                modelsUnavailable={modelsUnavailable} />
              <Button type="submit" size="icon" className="ml-auto size-7 shrink-0 disabled:bg-transparent disabled:text-muted-foreground/70 disabled:opacity-100"
                tooltip={pending ? t("chatgpt.thinking") : t("chatgpt.send")} aria-label={t("chatgpt.send")}
                disabled={!canSend || !drafts[activeId]?.trim()}>
                <ArrowUp />
              </Button>
            </div>
          </div>
        </form>
      </div>
    </FloatingWindow>
    {toDelete && <DialogShell role="alertdialog" size="sm" tone="error"
      title={t("chatgpt.deleteChat")} description={t("chatgpt.deleteConfirm", { title: toDelete.title || t("chatgpt.newChat") })}
      dismissable={!deleting} onOpenChange={value => { if (!value && !deleting) setToDelete(null); }}
      footer={<>
        <Button type="button" variant="outline" tooltip={false} autoFocus disabled={deleting}
          onClick={() => setToDelete(null)}>{t("action.cancel")}</Button>
        <Button type="button" variant="destructive" tooltip={false} disabled={deleting}
          onClick={() => void remove()}>{t("action.delete")}</Button>
      </>} />}
  </>;
}
