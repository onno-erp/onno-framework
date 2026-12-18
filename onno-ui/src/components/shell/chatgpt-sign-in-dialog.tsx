import { useId, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { MessageCircle } from "lucide-react";
import { api, ApiError } from "../../lib/api";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { DialogShell } from "../ui/dialog-shell";
import { Input } from "../ui/input";

const MAX_CALLBACK_LENGTH = 8192;

function isCompleteCallback(value: string) {
  const match = /^(?:http:\/\/)?127\.0\.0\.1:1455\/auth\/callback\?(\S+)$/.exec(value);
  if (!match || value.length > MAX_CALLBACK_LENGTH || value.includes("#")) return false;
  const query = new URLSearchParams(match[1]);
  return !!query.get("state") && (query.has("error") || (!!query.get("code") && !!query.get("client_id")));
}

export function ChatGptSignInDialog({ onClose, onConnected, warning }: {
  warning?: string;
  onClose: () => void;
  onConnected: () => void;
}) {
  const t = useMessages();
  const fieldId = useId();
  const errorId = useId();
  const [authorizeUrl, setAuthorizeUrl] = useState("");
  const [callbackUrl, setCallbackUrl] = useState("");
  const [action, setAction] = useState<"opening" | "connecting" | null>(null);
  const [error, setError] = useState("");
  const pending = useRef(false);

  function showError(reason: unknown) {
    setError(reason instanceof ApiError && reason.message.startsWith("chatgpt.error.")
      ? reason.message : "chatgpt.error.generic");
  }

  async function start() {
    if (pending.current) return;
    pending.current = true;
    setAction("opening");
    setError("");
    let tab: Window | null = null;
    try {
      tab = window.open("about:blank", "_blank");
      if (tab) tab.opener = null;
      const result = await api.startChatGptConnection();
      setAuthorizeUrl(result.authorizeUrl);
      setCallbackUrl("");
      tab?.location.replace(result.authorizeUrl);
    } catch (reason) {
      tab?.close();
      showError(reason);
    } finally {
      pending.current = false;
      setAction(null);
    }
  }

  async function finish(value: string) {
    if (pending.current || !value || !authorizeUrl) return;
    pending.current = true;
    setAction("connecting");
    setError("");
    try {
      const connection = await api.finishChatGptConnection(value);
      if (connection.connected) onConnected();
      else setError("chatgpt.error.generic");
    } catch (reason) {
      showError(reason);
    } finally {
      pending.current = false;
      setAction(null);
    }
  }

  function paste(event: ClipboardEvent<HTMLInputElement>) {
    const value = event.clipboardData.getData("text").trim();
    if (!isCompleteCallback(value)) return;
    event.preventDefault();
    setCallbackUrl(value);
    void finish(value);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void finish(callbackUrl.trim());
  }

  return <DialogShell size="sm" title={t("chatgpt.connect")} dismissable={!action}
    icon={<MessageCircle aria-hidden className="size-5" />}
    onOpenChange={open => { if (!open && !pending.current) onClose(); }}>
    {warning && <p role="alert" className="text-sm text-destructive">{warning}</p>}
    <ol className="list-decimal space-y-4 pl-5 text-sm">
      <li aria-current={!authorizeUrl ? "step" : undefined} className="space-y-2 pl-1">
        <p>{t("chatgpt.stepAuthorize")}</p>
        {!authorizeUrl && <Button type="button" tooltip={false} disabled={!!action} onClick={() => void start()}>
          {t("chatgpt.continueInBrowser")}
        </Button>}
        {authorizeUrl && <a className="inline-block text-primary underline" href={authorizeUrl} target="_blank" rel="noreferrer">
          {t("chatgpt.open")}
        </a>}
      </li>
      <li aria-current={authorizeUrl ? "step" : undefined} className="space-y-2 pl-1">
        <p>{t("chatgpt.pasteHelp")}</p>
        {authorizeUrl && <form onSubmit={submit} className="space-y-2">
          <label htmlFor={fieldId} className="sr-only">{t("chatgpt.callbackAddress")}</label>
          <Input id={fieldId} autoComplete="off" spellCheck={false} required maxLength={MAX_CALLBACK_LENGTH}
            value={callbackUrl} disabled={!!action} aria-describedby={error ? errorId : undefined}
            onChange={event => setCallbackUrl(event.target.value)} onPaste={paste} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" tooltip={false} disabled={!!action || !callbackUrl.trim()}>
              {t("chatgpt.finish")}
            </Button>
            <Button type="button" variant="ghost" tooltip={false} disabled={!!action} onClick={() => void start()}>
              {t("chatgpt.restart")}
            </Button>
          </div>
        </form>}
      </li>
    </ol>
    {action && <p role="status" className="mt-3 text-sm text-muted-foreground">
      {t(action === "opening" ? "chatgpt.opening" : "chatgpt.connecting")}
    </p>}
    {error && <p id={errorId} role="alert" className="mt-3 text-sm text-destructive">{t(error)}</p>}
  </DialogShell>;
}
