import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { ExternalLink, LoaderCircle, MessageCircle } from "lucide-react";
import { api, ApiError, type ChatGptConnectionStatus } from "../../lib/api";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { DialogShell } from "../ui/dialog-shell";
import { Input } from "../ui/input";
import { ChatGptBar } from "./chatgpt-bar";
import { ChatGptChat } from "./chatgpt-chat";

const callbackForm = "chatgpt-callback-form";
/** The address OpenAI sends the browser to once access is approved; nothing listens there. */
const looksLikeCallback = (value: string) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/auth\/callback\?\S+$/.test(value);

export function ChatGptConnection() {
  const t = useMessages();
  const barRef = useRef<HTMLElement>(null);
  const [status, setStatus] = useState<ChatGptConnectionStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [authorizeUrl, setAuthorizeUrl] = useState("");
  const [popupBlocked, setPopupBlocked] = useState(false);
  const [callbackUrl, setCallbackUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Closing the dialog abandons the attempt: a reply that arrives afterwards must not reopen a step.
  const attempt = useRef(0);

  useEffect(() => {
    let active = true;
    api.getChatGptConnection().then(connection => {
      if (active) setStatus(connection);
    }).catch(() => { /* An app without the optional integration has no launcher. */ });
    return () => { active = false; };
  }, []);

  if (!status) return null;

  function message(reason: unknown) {
    const key = reason instanceof ApiError && reason.message.startsWith("chatgpt.error.")
      ? reason.message : "chatgpt.error.generic";
    return t(key);
  }

  function reset() {
    attempt.current++;
    setAuthorizeUrl("");
    setPopupBlocked(false);
    setCallbackUrl("");
    setError("");
    setBusy(false);
  }

  function changeOpen(next: boolean) {
    if (!next) reset();
    setOpen(next);
  }

  async function connect() {
    // Open synchronously from the click so the browser allows the new tab.
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    const current = ++attempt.current;
    setBusy(true);
    setError("");
    try {
      const result = await api.startChatGptConnection();
      if (current !== attempt.current) {
        tab?.close();
        return;
      }
      setAuthorizeUrl(result.authorizeUrl);
      setPopupBlocked(!tab);
      setCallbackUrl("");
      tab?.location.replace(result.authorizeUrl);
    } catch (reason) {
      tab?.close();
      if (current === attempt.current) setError(message(reason));
    } finally {
      if (current === attempt.current) setBusy(false);
    }
  }

  async function finish(url: string) {
    if (busy || !url.trim()) return;
    const current = attempt.current;
    setBusy(true);
    setError("");
    try {
      const connection = await api.finishChatGptConnection(url.trim());
      // Connected is connected, even when the dialog was closed meanwhile; only then stay closed.
      if (current === attempt.current) {
        reset();
        setOpen(connection.connected);
      }
      setStatus(connection);
    } catch (reason) {
      // What was pasted stays, so a wrong address can be compared and corrected.
      if (current === attempt.current) setError(message(reason));
    } finally {
      if (current === attempt.current) setBusy(false);
    }
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text").trim();
    if (!looksLikeCallback(pasted)) return;
    event.preventDefault();
    setCallbackUrl(pasted);
    void finish(pasted);
  }

  async function disconnect() {
    setBusy(true);
    setError("");
    try {
      await api.disconnectChatGpt();
      setOpen(false);
      setStatus({ connected: false });
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  if (status.connected) return <ChatGptChat open={open} onOpenChange={setOpen}
    onReconnect={() => {
      setError(t("chatgpt.error.reconnect"));
      setStatus({ connected: false });
    }} onDisconnect={disconnect}
    disconnecting={busy} connectionError={error} />;

  const alert = error && <p role="alert" id="chatgpt-connect-error" className="text-sm text-destructive">{error}</p>;
  const spinner = <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />;
  const cancel = <Button type="button" variant="outline" tooltip={false} onClick={() => changeOpen(false)}>{t("action.cancel")}</Button>;

  return <>
    <ChatGptBar barRef={barRef} newChatActive={false} onNewChat={() => changeOpen(true)} />
    {open && (authorizeUrl
      ? <DialogShell size="md" icon={<MessageCircle className="size-5" aria-hidden />} title={t("chatgpt.signIn.title")}
        onOpenChange={changeOpen}
        footer={<>
          {cancel}
          <Button type="submit" form={callbackForm} tooltip={false} disabled={busy || !callbackUrl.trim()} aria-busy={busy || undefined}>
            {busy && spinner}{t("chatgpt.finish")}
          </Button>
        </>}>
        <form id={callbackForm} className="space-y-4" onSubmit={(event: FormEvent) => { event.preventDefault(); void finish(callbackUrl); }}>
          {popupBlocked && <div className="space-y-2 rounded-field border border-warning/30 bg-warning/10 px-3 py-2.5">
            <p className="text-sm text-warning-text">{t("chatgpt.popupBlocked")}</p>
            <Button asChild tooltip={false} size="sm">
              <a href={authorizeUrl} target="_blank" rel="noreferrer" onClick={() => setPopupBlocked(false)}>
                <ExternalLink aria-hidden />{t("chatgpt.open")}
              </a>
            </Button>
          </div>}
          <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed marker:text-muted-foreground">
            <li>{t("chatgpt.step.approve")}</li>
            <li>{t("chatgpt.step.copy")} <code className="break-all rounded-control bg-muted px-1 py-0.5 text-xs">127.0.0.1:1455/auth/callback?…</code></li>
            <li>{t("chatgpt.step.paste")}</li>
          </ol>
          <div className="space-y-1.5">
            <Input type="text" autoFocus autoComplete="off" spellCheck={false} maxLength={8192}
              aria-label={t("chatgpt.callback")} aria-invalid={error ? true : undefined}
              aria-describedby={error ? "chatgpt-connect-error" : undefined}
              placeholder="http://127.0.0.1:1455/auth/callback?code=…"
              value={callbackUrl} onPaste={onPaste} onChange={event => setCallbackUrl(event.target.value)} />
            {alert}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {!popupBlocked && <Button asChild tooltip={false} variant="ghost" size="sm">
              <a href={authorizeUrl} target="_blank" rel="noreferrer"><ExternalLink aria-hidden />{t("chatgpt.openAgain")}</a>
            </Button>}
            <Button type="button" tooltip={t("chatgpt.restart.tooltip")} variant="ghost" size="sm" disabled={busy}
              onClick={() => void connect()}>{t("chatgpt.restart")}</Button>
          </div>
        </form>
      </DialogShell>
      : <DialogShell size="sm" icon={<MessageCircle className="size-5" aria-hidden />} title={t("chatgpt.connect")}
        description={t("chatgpt.connect.description")} onOpenChange={changeOpen}
        footer={<>
          {cancel}
          <Button type="button" tooltip={false} autoFocus disabled={busy} aria-busy={busy || undefined}
            onClick={() => void connect()}>{busy && spinner}{t("chatgpt.connect")}</Button>
        </>}>
        {alert || null}
      </DialogShell>)}
  </>;
}
