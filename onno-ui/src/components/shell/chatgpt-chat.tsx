import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, Ellipsis, MessageCircle, Plus } from "lucide-react";
import { api, ApiError, type ChatGptConversation, type ChatGptConversationSummary, type ChatGptModel, type ChatGptMode } from "../../lib/api";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { DialogShell } from "../ui/dialog-shell";
import { Textarea } from "../ui/textarea";
import { FloatingWindow } from "../ui/window-manager";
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

export function ChatGptChat({ open, onOpenChange, onReconnect, onDisconnect, disconnecting, connectionError }: Props) {
  const t = useMessages();
  const [chats, setChats] = useState<ChatGptConversationSummary[]>([]);
  const [details, setDetails] = useState<Record<string, ChatGptConversation>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [activeId, setActiveId] = useState("");
  const [ready, setReady] = useState(false);
  const [toDelete, setToDelete] = useState<ChatGptConversationSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [sending, setSending] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState("");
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
      setActiveId(rows[0]?.id ?? "");
    }).catch(() => {
      if (living) setError("chatgpt.error.conversation");
    }).finally(() => {
      if (living) setReady(true);
    });
    return () => { living = false; };
  }, []);

  useEffect(() => {
    if (!activeId) return;
    let living = true;
    api.getChatGptConversation(activeId).then(chat => {
      if (living) setDetails(previous => previous[chat.id] ? previous : { ...previous, [chat.id]: chat });
    }).catch(() => {
      if (living) setError("chatgpt.error.conversation");
    });
    return () => { living = false; };
  }, [activeId]);

  const selectedModel = models.find(option => option.id === model) ?? models.find(option => option.preferred) ?? models[0];
  const selected = details[activeId];
  const waiting = sending?.id === activeId;
  useEffect(() => {
    if (open) end.current?.scrollIntoView({ block: "end" });
  }, [open, selected, waiting]);

  function remember(chat: ChatGptConversation) {
    setDetails(previous => ({ ...previous, [chat.id]: chat }));
    const { id, title, updatedAt } = chat;
    setChats(previous => [{ id, title, updatedAt }, ...previous.filter(item => item.id !== id)]);
  }

  function showError(reason: unknown) {
    const key = reason instanceof ApiError && reason.message.startsWith("chatgpt.error.")
      ? reason.message : "chatgpt.error.generic";
    if (key === "chatgpt.error.reconnect") {
      onReconnect();
    } else {
      setError(key);
    }
  }

  function newDraft() {
    setActiveId("");
    setError("");
  }

  async function remove() {
    if (!toDelete || deleting) return;
    const { id } = toDelete;
    setDeleting(true);
    setError("");
    try {
      await api.deleteChatGptConversation(id);
      const remaining = chats.filter(chat => chat.id !== id);
      setChats(previous => previous.filter(chat => chat.id !== id));
      setActiveId(previous => previous === id ? remaining[0]?.id ?? "" : previous);
      setDetails(previous => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
      setDrafts(previous => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
    } catch (reason) {
      showError(reason);
    } finally {
      setDeleting(false);
      setToDelete(null);
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = drafts[activeId]?.trim();
    if (!ready || !text || sending || (activeId && !selected)) return;
    setError("");
    const id = activeId;
    setSending({ id, text });
    try {
      const chat = await api.sendChatGptMessage(id, text, selectedModel?.id, mode, effort || undefined);
      remember(chat);
      if (!id) setActiveId(previous => previous || chat.id);
      setDrafts(previous => ({ ...previous, [id]: "" }));
    } catch (reason) {
      showError(reason);
    } finally {
      setSending(null);
    }
  }

  const title = selected?.title || t("chatgpt.newChat");
  const historyTitle = <ChatGptHistory title={title} chats={chats} activeId={activeId} busyId={sending?.id}
    ready={ready} onSelect={id => { setActiveId(id); setError(""); }}
    onRequestDelete={setToDelete} />;
  const actions = <>
    <Button size="toolbar" variant="ghost" tooltip={t("chatgpt.newChat")}
      aria-label={t("chatgpt.newChat")} disabled={!selected?.messages.length || sending?.id === ""} onClick={newDraft}>
      <Plus />
    </Button>
    <Popover>
      <PopoverTrigger asChild>
        <Button size="toolbar" variant="ghost" tooltip={t("chatgpt.settings")} aria-label={t("chatgpt.settings")}>
          <Ellipsis />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="p-1">
        <Button type="button" variant="ghost" size="sm" tooltip={false} disabled={disconnecting || !!sending}
          onClick={() => void onDisconnect()}>{t("chatgpt.disconnect")}</Button>
      </PopoverContent>
    </Popover>
  </>;

  return <>
    <FloatingWindow open={open} onOpenChange={onOpenChange}
      title={historyTitle} headerActions={actions}
      width={480} height={540} minWidth={330} persist="chatgpt"
      x={Math.max(0, window.innerWidth - 496)} y={Math.max(0, window.innerHeight - 556)}
      padded={false} bodyClassName="relative overflow-hidden"
      footer={<form onSubmit={send} className="w-full space-y-2">
        {(error || connectionError) && <p role="alert" className="text-sm text-destructive">{error ? t(error) : connectionError}</p>}
        <div className="rounded-[18px] border border-border bg-background px-2 pb-1.5 pt-1">
          <Textarea aria-label={t("chatgpt.message")} placeholder={t("chatgpt.message")} value={drafts[activeId] ?? ""}
            className="min-h-9 max-h-36 resize-none border-0 bg-transparent px-1 py-1.5 text-sm shadow-none [field-sizing:content] focus-visible:ring-0 focus-visible:ring-offset-0"
            rows={1}
            maxLength={8000} disabled={!ready || waiting}
            onChange={event => setDrafts(previous => ({ ...previous, [activeId]: event.target.value }))}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }} />
          <div className="flex min-w-0 items-center gap-1">
            <ChatGptComposerOptions mode={mode} onMode={setMode} models={models} selected={selectedModel}
              onModel={id => { setModel(id); setEffort(""); }} effort={effort} onEffort={setEffort}
              modelsUnavailable={modelsUnavailable} />
            <Button type="submit" size="icon" className="ml-auto size-8 shrink-0 rounded-full bg-foreground text-background hover:bg-foreground/85 disabled:opacity-50"
              tooltip={t("chatgpt.send")} aria-label={t("chatgpt.send")}
              disabled={!ready || !!sending || !drafts[activeId]?.trim() || (!!activeId && !selected)}>
              <ArrowUp />
            </Button>
          </div>
        </div>
      </form>}>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
        {!selected?.messages.length && !waiting && <div className="grid min-h-full content-center justify-items-center gap-3 px-5 pb-8 text-center">
          <span className="grid size-12 place-items-center rounded-panel bg-primary/10 text-primary">
            <MessageCircle aria-hidden className="size-5" />
          </span>
          <p className="text-sm font-medium">{t("chatgpt.empty")}</p>
        </div>}
        <div className="space-y-4">
          {selected?.messages.map((message, index) => <p key={index}
            className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${message.role === "user"
              ? "ml-auto w-fit max-w-[85%] rounded-panel bg-accent px-3 py-2" : "pr-6"}`}>
            {message.text}
          </p>)}
          {waiting && <>
            <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-panel bg-accent px-3 py-2 text-sm">{sending.text}</p>
            <p role="status" className="text-sm text-muted-foreground">{t("chatgpt.thinking")}</p>
          </>}
          <div ref={end} />
        </div>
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
