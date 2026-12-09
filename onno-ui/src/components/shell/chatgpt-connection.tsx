import { useEffect, useState, type FormEvent } from "react";
import { MessageCircle, MousePointer2 } from "lucide-react";
import { api, ApiError, type ChatGptConnectionStatus } from "../../lib/api";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { FloatingWindow } from "../ui/window-manager";
import { ChatGptChat } from "./chatgpt-chat";

export function ChatGptConnection() {
  const t = useMessages();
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

  return <>
    <footer className="flex shrink-0 justify-end border-t border-border/60 bg-background px-2.5 pb-[env(safe-area-inset-bottom)]">
      <Button type="button" variant="ghost" size="toolbar" tooltip={false}
        className={`h-10 gap-1.5 px-2 font-normal text-muted-foreground [&_svg]:size-3.5 md:h-7 ${open ? "invisible" : ""}`}
        onClick={() => setOpen(true)}>
        <MousePointer2 aria-hidden />{t("chatgpt.agent")}
      </Button>
    </footer>
    {status.connected ? <ChatGptChat open={open} onOpenChange={setOpen}
      onReconnect={() => setStatus({ connected: false })} onDisconnect={disconnect}
      disconnecting={busy} connectionError={error} />
    : <FloatingWindow open={open} onOpenChange={setOpen} title={t("chatgpt.title")}
      icon={<MessageCircle className="size-4" />} width={440} height={390} persist="chatgpt"
      x={Math.max(0, window.innerWidth - 456)} y={Math.max(0, window.innerHeight - 406)}>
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
    </FloatingWindow>}
  </>;
}
