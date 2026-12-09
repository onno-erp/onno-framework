import { useEffect, useRef, useState, type FormEvent } from "react";
import { MessageCircle } from "lucide-react";
import { api, ApiError, type ChatGptConnectionStatus } from "../../lib/api";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { FloatingWindow } from "../ui/window-manager";
import { ChatGptBar } from "./chatgpt-bar";
import { ChatGptChat } from "./chatgpt-chat";

export function ChatGptConnection() {
  const t = useMessages();
  const barRef = useRef<HTMLElement>(null);
  const [status, setStatus] = useState<ChatGptConnectionStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [authorizeUrl, setAuthorizeUrl] = useState("");
  const [callbackUrl, setCallbackUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api.getChatGptConnection().then(connection => {
      if (active) setStatus(connection);
    }).catch(() => { /* An app without the optional integration has no launcher. */ });
    return () => { active = false; };
  }, []);

  if (!status) return null;

  function showError(reason: unknown) {
    const key = reason instanceof ApiError && reason.message.startsWith("chatgpt.error.")
      ? reason.message : "chatgpt.error.generic";
    setError(t(key));
  }

  async function connect() {
    // Open synchronously from the click so the browser allows the new tab.
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    setBusy(true);
    setError("");
    try {
      const result = await api.startChatGptConnection();
      setAuthorizeUrl(result.authorizeUrl);
      setCallbackUrl("");
      tab?.location.replace(result.authorizeUrl);
    } catch (reason) {
      tab?.close();
      showError(reason);
    } finally {
      setBusy(false);
    }
  }

  async function finish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      setStatus(await api.finishChatGptConnection(callbackUrl));
      setAuthorizeUrl("");
      setCallbackUrl("");
    } catch (reason) {
      setCallbackUrl("");
      showError(reason);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setError("");
    try {
      await api.disconnectChatGpt();
      setStatus({ connected: false });
    } catch (reason) {
      showError(reason);
    } finally {
      setBusy(false);
    }
  }

  if (status.connected) return <ChatGptChat open={open} onOpenChange={setOpen}
    onReconnect={() => setStatus({ connected: false })} onDisconnect={disconnect}
    disconnecting={busy} connectionError={error} />;

  return <>
    <ChatGptBar barRef={barRef} agentOpen={open} onAgent={() => setOpen(previous => !previous)} />
    <FloatingWindow open={open} onOpenChange={setOpen} onMinimize={() => setOpen(false)} title={t("chatgpt.title")}
      icon={<MessageCircle className="size-4" />} width={440} height={390} anchorRef={barRef} persist="chatgpt-connection-height">
      <div className="space-y-4">
        {authorizeUrl ? <>
          <form onSubmit={finish} className="space-y-3">
            <label htmlFor="chatgpt-callback" className="block text-sm">{t("chatgpt.pasteHelp")}</label>
            <Input id="chatgpt-callback" type="text" autoComplete="off" spellCheck={false} required maxLength={8192}
              value={callbackUrl} onChange={event => setCallbackUrl(event.target.value)} />
            <Button tooltip={false} type="submit" disabled={busy}>{t("chatgpt.finish")}</Button>
          </form>
          <div className="flex flex-wrap items-center gap-3">
            <a className="text-sm text-primary underline" href={authorizeUrl} target="_blank" rel="noreferrer">{t("chatgpt.open")}</a>
            <Button tooltip={false} variant="ghost" size="sm" disabled={busy} onClick={() => void connect()}>{t("chatgpt.restart")}</Button>
          </div>
        </> : <Button tooltip={false} disabled={busy} onClick={() => void connect()}>{t("chatgpt.connect")}</Button>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    </FloatingWindow>
  </>;
}
