import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, Ellipsis, MessageCircle } from "lucide-react";
import { agentErrorKey, api, type AgentConversation, type AgentConversationSummary, type AgentModel, type AgentMode } from "../../lib/api";
import type { Translate } from "../../lib/messages";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { DialogShell } from "../ui/dialog-shell";
import { Textarea } from "../ui/textarea";
import { FloatingWindow } from "../ui/window-manager";
import { AgentBar, AgentTabs, chatTabId, type AgentTab } from "./agent-bar";
import { AgentHistory } from "./agent-history";
import { AgentComposerOptions } from "./agent-composer-options";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

const PlainReply = ({ text }: { text: string }) =>
  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</p>;
/** The renderer is its own chunk; if it cannot load (offline, a new deploy), replies stay readable as text. */
const loadMarkdown = () => import("./agent-markdown").catch(() => ({ default: PlainReply }));
const AgentMarkdown = lazy(loadMarkdown);

/** The user's own account at the provider; absent when the server's key answers for everyone. */
export interface AgentAccount {
  provider: string;
  email?: string;
  onReconnect: () => void;
  onDisconnect: () => Promise<void>;
  disconnecting: boolean;
  /** Why the last disconnect failed, already translated. */
  error?: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account?: AgentAccount;
}

const localChatPrefix = "draft:";
/** Starters for an empty chat. The assistant sees no workspace data, so they ask for writing, not lookups. */
const examplePrompts = ["agent.prompt.reminder", "agent.prompt.complaint", "agent.prompt.checklist"];
const isLocalChat = (id: string) => id.startsWith(localChatPrefix);

function withoutEntry<T>(entries: Record<string, T>, id: string) {
  const next = { ...entries };
  delete next[id];
  return next;
}

export function AgentChat({ open, onOpenChange, account }: Props) {
  const translate = useMessages();
  const t: Translate = (key, params) => translate(key, { provider: account?.provider ?? "", ...params });
  // The model list loads once; a session that ended meanwhile sends the user back to sign-in.
  const reconnect = useRef(account?.onReconnect);
  const idPrefix = useId();
  const panelId = `${idPrefix}panel`;
  const barRef = useRef<HTMLElement>(null);
  const newChatRef = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  // Opening a chat puts the caret in its composer; arrowing through the tab strip does not.
  const wantFocus = useRef(true);
  const [focusRequest, setFocusRequest] = useState(0);
  const [localTitles, setLocalTitles] = useState<Record<string, string>>({});
  const [chats, setChats] = useState<AgentConversationSummary[]>([]);
  const [details, setDetails] = useState<Record<string, AgentConversation>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [tabIds, setTabIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState("");
  const [ready, setReady] = useState(false);
  const [toDelete, setToDelete] = useState<AgentConversationSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pendingMessages, setPendingMessages] = useState<Record<string, string>>({});
  const [unreadIds, setUnreadIds] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const draftCount = useRef(0);
  const visibleId = useRef("");
  const [models, setModels] = useState<AgentModel[]>([]);
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [mode, setMode] = useState<AgentMode>("guided");
  const [modelsUnavailable, setModelsUnavailable] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => { reconnect.current = account?.onReconnect; });
  useEffect(() => {
    let living = true;
    api.listAgentModels().then(({ rows }) => {
      if (living) setModels(rows);
    }).catch(reason => {
      if (!living) return;
      if (agentErrorKey(reason) === "agent.error.reconnect" && reconnect.current) reconnect.current();
      else setModelsUnavailable(true);
    });
    return () => { living = false; };
  }, []);

  useEffect(() => {
    let living = true;
    api.listAgentConversations().then(({ rows }) => {
      if (!living) return;
      setChats(rows);
    }).catch(() => {
      if (living) setErrors(previous => ({ ...previous, "": "agent.error.conversation" }));
    }).finally(() => {
      if (living) setReady(true);
    });
    return () => { living = false; };
  }, []);

  useEffect(() => {
    if (!open || !activeId || isLocalChat(activeId)) return;
    let living = true;
    api.getAgentConversation(activeId).then(chat => {
      if (!living) return;
      // History is append-only: another browser tab may have added to it, and a slow read must
      // never replace a newer reply.
      setDetails(previous => (previous[chat.id]?.messages.length ?? -1) >= chat.messages.length
        ? previous : { ...previous, [chat.id]: chat });
      setErrors(previous => previous[chat.id] === "agent.error.conversation"
        ? withoutEntry(previous, chat.id) : previous);
    }).catch(() => {
      if (living) setErrors(previous => ({ ...previous, [activeId]: "agent.error.conversation" }));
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
  // Fetched while the user types, so the first reply does not flash as raw Markdown.
  useEffect(() => { if (open) void loadMarkdown(); }, [open]);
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

  function remember(chat: AgentConversation) {
    setDetails(previous => ({ ...previous, [chat.id]: chat }));
    const { id, title, updatedAt } = chat;
    setChats(previous => [{ id, title, updatedAt }, ...previous.filter(item => item.id !== id)]);
  }

  function showError(reason: unknown, id: string) {
    const key = agentErrorKey(reason);
    if (key === "agent.error.reconnect" && account) {
      account.onReconnect();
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
      await api.deleteAgentConversation(id);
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
      const chat = await api.sendAgentMessage(local ? "" : id, text, selectedModel?.id, mode, effort || undefined);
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

  const labelOf = (id: string) => chats.find(chat => chat.id === id)?.title || localTitles[id] || t("agent.newChat");
  const title = labelOf(activeId);
  const tabs: AgentTab[] = tabIds.map(id => ({ id, label: labelOf(id), loading: busyIds.has(id), unread: unreadIds.has(id) }));
  const hasTab = tabIds.includes(activeId);
  const actions = account &&
    <Popover>
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" tooltip={t("agent.settings")} aria-label={t("agent.settings")}
          className="size-8 text-muted-foreground hover:text-foreground">
          <Ellipsis />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto max-w-72 p-1">
        {account.email && <p className="break-words px-3 py-1.5 text-xs text-muted-foreground">{t("agent.connectedAs", { email: account.email })}</p>}
        <Button type="button" variant="ghost" size="sm" tooltip={false} disabled={account.disconnecting || busyIds.size > 0}
          onClick={() => void account.onDisconnect()}>{t("agent.disconnect")}</Button>
      </PopoverContent>
    </Popover>;

  return <>
    <AgentBar barRef={barRef} newChatRef={newChatRef} newChatActive={open && !activeId} onNewChat={() => toggleChat("")}
      history={<AgentHistory chats={chats} activeId={open ? activeId : ""} busyIds={busyIds} unreadIds={unreadIds}
        ready={ready} onSelect={openChat} onRequestDelete={setToDelete} />}
      tabs={tabs.length > 0 && <AgentTabs tabs={tabs} activeId={activeId} selectedId={open ? activeId : ""}
        idPrefix={idPrefix} panelId={panelId} onSelect={id => openChat(id, false)} onToggle={toggleChat} onClose={closeTab} />} />
    <FloatingWindow open={open} onOpenChange={() => closeTab(activeId)} onMinimize={hide}
      minimizeLabel={t("agent.hide")} closeLabel={t("agent.closeChat")}
      title={title} headerActions={actions}
      width={400} height={540} minWidth={330} anchorRef={barRef} persist="agent-chat-height"
      padded={false} bodyClassName="relative overflow-hidden">
      <div role="tabpanel" id={panelId} aria-labelledby={hasTab ? chatTabId(idPrefix, activeId) : undefined}
        aria-label={hasTab ? undefined : title} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
          {!selected?.messages.length && !pending && <div className="grid min-h-full content-center justify-items-center gap-1.5 px-2 pb-4 text-center">
            <span className="mb-2 grid size-10 place-items-center rounded-field bg-primary/10 text-primary">
              <MessageCircle aria-hidden className="size-5" />
            </span>
            <p className="text-sm font-medium">{t("agent.empty")}</p>
            <p className="text-sm text-muted-foreground">{t("agent.empty.hint")}</p>
            <div role="group" aria-label={t("agent.examples")} className="mt-3 flex flex-wrap justify-center gap-1.5">
              {examplePrompts.map(key => <Button key={key} type="button" variant="outline" size="toolbar" tooltip={false}
                className="h-7 font-normal text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setDrafts(previous => ({ ...previous, [activeId]: t(key) }));
                  composer.current?.focus({ preventScroll: true });
                }}>{t(key)}</Button>)}
            </div>
          </div>}
          <div className="space-y-4">
            {selected?.messages.map((message, index) => message.role === "user"
              ? <p key={index} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-panel bg-accent px-3 py-2 text-sm leading-relaxed">{message.text}</p>
              : <Suspense key={index} fallback={<PlainReply text={message.text} />}>
                <AgentMarkdown text={message.text} />
              </Suspense>)}
            {pending && <>
              <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-panel bg-accent px-3 py-2 text-sm">{pending}</p>
              <p role="status" className="text-sm text-muted-foreground">{t("agent.thinking")}</p>
            </>}
            <div ref={end} />
          </div>
        </div>
        {/* Concentric corners: the window's radius less this 8px inset (border included) is the composer's. */}
        <form onSubmit={send} className="shrink-0 space-y-2 p-[7px] pt-0">
          {(error || account?.error) && <p role="alert" className="px-2 text-sm text-destructive">{error ? t(error) : account?.error}</p>}
          <div className="rounded-[calc(var(--radius-card)-0.5rem)] border border-border bg-background p-1 focus-within:border-ring/60">
            <Textarea ref={composer} aria-label={t("agent.message")} placeholder={t("agent.message")} value={drafts[activeId] ?? ""}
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
              <AgentComposerOptions mode={mode} onMode={setMode} models={models} selected={selectedModel}
                onModel={id => { setModel(id); setEffort(""); }} effort={effort} onEffort={setEffort}
                modelsUnavailable={modelsUnavailable} />
              <Button type="submit" size="icon" className="ml-auto size-7 shrink-0 disabled:bg-transparent disabled:text-muted-foreground/70 disabled:opacity-100"
                tooltip={pending ? t("agent.thinking") : t("agent.send")} aria-label={t("agent.send")}
                disabled={!canSend || !drafts[activeId]?.trim()}>
                <ArrowUp />
              </Button>
            </div>
          </div>
        </form>
      </div>
    </FloatingWindow>
    {toDelete && <DialogShell role="alertdialog" size="sm" tone="error"
      title={t("agent.deleteChat")} description={t("agent.deleteConfirm", { title: toDelete.title || t("agent.newChat") })}
      dismissable={!deleting} onOpenChange={value => { if (!value && !deleting) setToDelete(null); }}
      footer={<>
        <Button type="button" variant="outline" tooltip={false} autoFocus disabled={deleting}
          onClick={() => setToDelete(null)}>{t("action.cancel")}</Button>
        <Button type="button" variant="destructive" tooltip={false} disabled={deleting}
          onClick={() => void remove()}>{t("action.delete")}</Button>
      </>} />}
  </>;
}
