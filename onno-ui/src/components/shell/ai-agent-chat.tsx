import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowUp, Ellipsis, LoaderCircle, MessageCircle, X } from "lucide-react";
import { api, ApiError, type AiAgentConversation, type AiAgentConversationSummary, type AiAgentModel, type AiAgentMode } from "../../lib/api";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { DialogShell } from "../ui/dialog-shell";
import { Textarea } from "../ui/textarea";
import { FloatingWindow } from "../ui/window-manager";
import { AiAgentBar } from "./ai-agent-bar";
import { AiAgentHistory } from "./ai-agent-history";
import { AiAgentComposerOptions } from "./ai-agent-composer-options";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReconnect?: () => void;
  onDisconnect?: () => Promise<void>;
  disconnecting: boolean;
  connectionError: string;
}

const localChatPrefix = "draft:";
const isLocalChat = (id: string) => id.startsWith(localChatPrefix);

function withoutEntry<T>(entries: Record<string, T>, id: string) {
  const next = { ...entries };
  delete next[id];
  return next;
}

export function AiAgentChat({ open, onOpenChange, onReconnect, onDisconnect, disconnecting, connectionError }: Props) {
  const t = useMessages();
  const barRef = useRef<HTMLElement>(null);
  const [chats, setChats] = useState<AiAgentConversationSummary[]>([]);
  const [details, setDetails] = useState<Record<string, AiAgentConversation>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [tabIds, setTabIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState("");
  const [ready, setReady] = useState(false);
  const [toDelete, setToDelete] = useState<AiAgentConversationSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pendingMessages, setPendingMessages] = useState<Record<string, string>>({});
  const [unreadIds, setUnreadIds] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const draftCount = useRef(0);
  const visibleId = useRef("");
  const [models, setModels] = useState<AiAgentModel[]>([]);
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [mode, setMode] = useState<AiAgentMode>("guided");
  const [modelsUnavailable, setModelsUnavailable] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<HTMLDivElement | null>(null);
  const windowAnchor = useMemo(() => activeTab ? { current: activeTab } : barRef, [activeTab]);

  useEffect(() => {
    let living = true;
    api.listAiAgentModels().then(({ rows }) => {
      if (living) setModels(rows);
    }).catch(reason => {
      if (!living) return;
      if (reason instanceof ApiError && reason.message === "chatgpt.error.reconnect" && onReconnect) onReconnect();
      else setModelsUnavailable(true);
    });
    return () => { living = false; };
  }, [onReconnect]);

  useEffect(() => {
    let living = true;
    api.listAiAgentConversations().then(({ rows }) => {
      if (!living) return;
      setChats(rows);
    }).catch(() => {
      if (living) setErrors(previous => ({ ...previous, "": "aiagent.error.conversation" }));
    }).finally(() => {
      if (living) setReady(true);
    });
    return () => { living = false; };
  }, []);

  useEffect(() => {
    if (!open || !activeId || isLocalChat(activeId)) return;
    let living = true;
    api.getAiAgentConversation(activeId).then(chat => {
      if (!living) return;
      // History is append-only. A delayed read must never replace a newer send result.
      setDetails(previous => (previous[chat.id]?.messages.length ?? -1) >= chat.messages.length
        ? previous : { ...previous, [chat.id]: chat });
      setErrors(previous => previous[chat.id] === "aiagent.error.conversation"
        ? withoutEntry(previous, chat.id) : previous);
    }).catch(() => {
      if (living) setErrors(previous => ({ ...previous, [activeId]: "aiagent.error.conversation" }));
    });
    return () => { living = false; };
  }, [activeId, open]);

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

  useLayoutEffect(() => {
    activeTab?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTab]);

  function remember(chat: AiAgentConversation) {
    setDetails(previous => ({ ...previous, [chat.id]: chat }));
    const { id, title, updatedAt } = chat;
    setChats(previous => [{ id, title, updatedAt }, ...previous.filter(item => item.id !== id)]);
  }

  function showError(reason: unknown, id: string) {
    const key = reason instanceof ApiError && (reason.message.startsWith("aiagent.error.") || reason.message.startsWith("chatgpt.error."))
      ? reason.message : "aiagent.error.generic";
    if (key === "chatgpt.error.reconnect" && onReconnect) {
      onReconnect();
    } else {
      setErrors(previous => ({ ...previous, [id]: key }));
    }
  }

  function openChat(id: string) {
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
    }
  }

  async function remove() {
    if (!toDelete || deleting) return;
    const { id } = toDelete;
    setDeleting(true);
    try {
      await api.deleteAiAgentConversation(id);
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
    if (!activeId) {
      openChat(id);
      setDrafts(previous => ({ ...withoutEntry(previous, ""), [id]: text }));
    }
    setErrors(previous => withoutEntry(previous, id));
    setPendingMessages(previous => ({ ...previous, [id]: text }));
    try {
      const chat = await api.sendAiAgentMessage(local ? "" : id, text, selectedModel?.id, mode, effort || undefined);
      remember(chat);
      if (visibleId.current !== id) setUnreadIds(previous => new Set(previous).add(chat.id));
      if (local) {
        setTabIds(previous => previous.map(tabId => tabId === id ? chat.id : tabId));
        setActiveId(previous => previous === id ? chat.id : previous);
      }
      setDrafts(previous => withoutEntry(previous, id));
    } catch (reason) {
      showError(reason, id);
    } finally {
      setPendingMessages(previous => withoutEntry(previous, id));
    }
  }

  const title = chats.find(chat => chat.id === activeId)?.title || t("aiagent.newChat");
  const actions = onDisconnect &&
    <Popover>
      <PopoverTrigger asChild>
        <Button size="toolbar" variant="ghost" tooltip={t("aiagent.settings")} aria-label={t("aiagent.settings")}>
          <Ellipsis />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="p-1">
        <Button type="button" variant="ghost" size="sm" tooltip={false} disabled={disconnecting || busyIds.size > 0}
          onClick={() => void onDisconnect()}>{t("chatgpt.disconnect")}</Button>
      </PopoverContent>
    </Popover>;

  return <>
    <AiAgentBar barRef={barRef} agentOpen={open && !activeId} onAgent={() => toggleChat("")}
      history={<AiAgentHistory chats={chats} activeId={open ? activeId : ""} busyIds={busyIds} unreadIds={unreadIds}
        ready={ready} onSelect={openChat} onRequestDelete={setToDelete} />}
      tabs={tabIds.length > 0 && <div role="group" aria-label={t("aiagent.openChats")}
        className="flex min-w-0 gap-1 overflow-x-auto p-0.5 [scrollbar-width:none]">
        {tabIds.map(id => {
          const label = chats.find(chat => chat.id === id)?.title || t("aiagent.newChat");
          const current = open && id === activeId;
          const loading = busyIds.has(id);
          const unread = unreadIds.has(id);
          return <div key={id} ref={current ? setActiveTab : undefined} className="group flex shrink-0 items-center rounded-control hover:bg-accent"
            data-active={current || undefined}>
            <Button type="button" size="toolbar" variant="ghost"
              aria-pressed={current} aria-busy={loading || undefined}
              aria-description={unread ? t("aiagent.unreadReply") : undefined} tooltip={label}
              className="h-9 max-w-48 justify-start px-2 font-normal text-muted-foreground aria-pressed:text-foreground group-data-[active=true]:bg-accent md:h-6"
              onClick={() => toggleChat(id)}>
              {loading ? <LoaderCircle aria-hidden className="animate-spin text-primary motion-reduce:animate-none" />
                : unread && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />}
              <span className="truncate">{label}</span>
            </Button>
            <Button type="button" size="toolbar" variant="ghost" aria-label={t("aiagent.closeTab", { title: label })}
              tooltip={false}
              className="h-9 w-7 px-0 text-muted-foreground [&_svg]:size-3 md:h-6 md:w-6 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100"
              onClick={() => closeTab(id)}>
              <X aria-hidden />
            </Button>
          </div>;
        })}
      </div>} />
    <FloatingWindow open={open} onOpenChange={() => closeTab(activeId)} onMinimize={() => onOpenChange(false)}
      title={title} headerActions={actions}
      width={480} height={540} minWidth={330} anchorRef={windowAnchor} persist="chatgpt-chat-height"
      padded={false} bodyClassName="relative overflow-hidden"
      footer={<form onSubmit={send} className="w-full space-y-2">
        {(error || connectionError) && <p role="alert" className="text-sm text-destructive">{error ? t(error) : connectionError}</p>}
        <div className="rounded-[18px] border border-border bg-background px-2 pb-1.5 pt-1">
          <Textarea aria-label={t("aiagent.message")} placeholder={t("aiagent.message")} value={pending ? "" : drafts[activeId] ?? ""}
            className="min-h-9 max-h-36 resize-none border-0 bg-transparent px-1 py-1.5 text-sm shadow-none [field-sizing:content] focus-visible:ring-0 focus-visible:ring-offset-0"
            rows={1}
            maxLength={8000} disabled={!ready || !!pending}
            onChange={event => setDrafts(previous => ({ ...previous, [activeId]: event.target.value }))}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }} />
          <div className="flex min-w-0 items-center gap-1">
            <AiAgentComposerOptions mode={mode} onMode={setMode} models={models} selected={selectedModel}
              onModel={id => { setModel(id); setEffort(""); }} effort={effort} onEffort={setEffort}
              modelsUnavailable={modelsUnavailable} />
            <Button type="submit" size="icon" className="ml-auto size-8 shrink-0 rounded-full bg-foreground text-background hover:bg-foreground/85 disabled:opacity-50"
              tooltip={t("aiagent.send")} aria-label={t("aiagent.send")}
              disabled={!canSend || !drafts[activeId]?.trim()}>
              <ArrowUp />
            </Button>
          </div>
        </div>
      </form>}>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
        {!selected?.messages.length && !pending && <div className="grid min-h-full content-center justify-items-center gap-3 px-5 pb-8 text-center">
          <span className="grid size-12 place-items-center rounded-panel bg-primary/10 text-primary">
            <MessageCircle aria-hidden className="size-5" />
          </span>
          <p className="text-sm font-medium">{t("aiagent.empty")}</p>
        </div>}
        <div className="space-y-4">
          {selected?.messages.map((message, index) => <p key={index}
            className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${message.role === "user"
              ? "ml-auto w-fit max-w-[85%] rounded-panel bg-accent px-3 py-2" : "pr-6"}`}>
            {message.text}
          </p>)}
          {pending && <>
            <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-panel bg-accent px-3 py-2 text-sm">{pending}</p>
            <p role="status" className="text-sm text-muted-foreground">{t("aiagent.thinking")}</p>
          </>}
          <div ref={end} />
        </div>
      </div>
    </FloatingWindow>
    {toDelete && <DialogShell role="alertdialog" size="sm" tone="error"
      title={t("aiagent.deleteChat")} description={t("aiagent.deleteConfirm", { title: toDelete.title || t("aiagent.newChat") })}
      dismissable={!deleting} onOpenChange={value => { if (!value && !deleting) setToDelete(null); }}
      footer={<>
        <Button type="button" variant="outline" tooltip={false} autoFocus disabled={deleting}
          onClick={() => setToDelete(null)}>{t("action.cancel")}</Button>
        <Button type="button" variant="destructive" tooltip={false} disabled={deleting}
          onClick={() => void remove()}>{t("action.delete")}</Button>
      </>} />}
  </>;
}
