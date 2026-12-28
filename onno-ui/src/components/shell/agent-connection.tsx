import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type ReactNode } from "react";
import { Check, ClipboardPaste, ExternalLink, LoaderCircle, MessageCircle } from "lucide-react";
import { agentErrorKey, api, type AgentStatus } from "../../lib/api";
import { shellBackend } from "../../lib/shell-backend";
import { cn } from "../../lib/utils";
import type { Translate } from "../../lib/messages";
import { useMessages } from "../../providers/messages-provider";
import { useShellLayout } from "../../views/app-shell";
import { Button } from "../ui/button";
import { DialogShell } from "../ui/dialog-shell";
import { Input } from "../ui/input";
import { AgentBar } from "./agent-bar";
import { AgentChat } from "./agent-chat";
import { joinDrafts, type Draft } from "./agent-files";

const addressForm = "agent-address-form";
const addressError = "agent-address-error";
const looksLikeAddress = (value: string) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/auth\/callback\?\S+$/.test(value);
/** How long "connected" stays on screen before the dialog gives way to the chat. */
const SUCCESS_MS = 900;

type StepState = "done" | "current" | "upcoming";

function Step({ index, state, children }: { index: number; state: StepState; children: ReactNode }) {
  return <li aria-current={state === "current" ? "step" : undefined} data-state={state} className="flex gap-3">
    <span aria-hidden className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] tabular-nums transition-colors",
      state === "done" ? "bg-success/15 text-success-text"
        : state === "current" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
      {state === "done" ? <Check className="size-3" /> : index}
    </span>
    <div className={cn("min-w-0 flex-1 space-y-2 text-sm leading-relaxed transition-colors", state !== "current" && "text-muted-foreground")}>
      {children}
    </div>
  </li>;
}

const signedOut = (status: AgentStatus | null) => status && { ...status, ready: false, email: undefined };

/**
 * @param onReserve told how much of the workspace's width an open chat takes
 * @param columns how many columns the workspace shows, which decides whether the chat fits beside it
 */
export function AgentConnection({ onReserve, columns }: { onReserve?: (width: number) => void; columns?: number }) {
  const translate = useMessages();
  // Phones and touch tablets already have the bottom navigation; the chat is a desktop surface.
  const desktop = useShellLayout() === "desktop";
  const barRef = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [authorizeUrl, setAuthorizeUrl] = useState("");
  const [popupBlocked, setPopupBlocked] = useState(false);
  // The user has been to the sign-in tab and come back, so the next thing to do is paste.
  const [returned, setReturned] = useState(false);
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  // A message the provider refused because the sign-in had ended; it waits for the next one.
  const [unsent, setUnsent] = useState<Draft>();
  // Closing the dialog abandons the sign-in: a reply that arrives afterwards must not reopen a step.
  const attempt = useRef(0);
  const canReadClipboard = typeof navigator !== "undefined" && typeof navigator.clipboard?.readText === "function";

  useEffect(() => {
    let active = true;
    // A UI on the app's own backend has no agent endpoints to ask.
    shellBackend().agentStatus?.().then(connection => {
      if (active) setStatus(connection);
    }).catch(() => { /* An app without the optional integration has no launcher. */ });
    return () => { active = false; };
  }, []);

  // The chat took it over when it mounted; the next sign-in must not bring it back.
  const signedIn = !!status?.ready;
  useEffect(() => { if (signedIn) setUnsent(undefined); }, [signedIn]);

  const waiting = open && !!authorizeUrl && !done;
  useEffect(() => {
    if (!waiting) return;
    const onFocus = () => {
      setReturned(true);
      field.current?.focus();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [waiting]);

  if (!status || !desktop) return null;
  // A server key answers for everyone: there is no account to connect or disconnect.
  if (status.authentication === "api-key") return <AgentChat open={open} onOpenChange={setOpen} onReserve={onReserve} columns={columns} workspace={status.workspace} />;
  // The provider is the server's choice; its name and the address it returns to fill the copy.
  const t: Translate = (key, params) =>
    translate(key, { provider: status.provider ?? "", address: status.redirectUri ?? "", ...params });
  // The shape of the address the provider sends the browser to once access is approved; nothing listens there.
  const addressShape = `${status.redirectUri}?code=…`;

  function message(reason: unknown) {
    return t(agentErrorKey(reason));
  }

  function reset() {
    attempt.current++;
    setAuthorizeUrl("");
    setPopupBlocked(false);
    setReturned(false);
    setAddress("");
    setError("");
    setBusy(false);
    setDone(false);
  }

  function changeOpen(next: boolean) {
    if (!next) reset();
    setOpen(next);
  }

  async function start() {
    // Open synchronously from the click so the browser allows the new tab.
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    const current = ++attempt.current;
    setBusy(true);
    setError("");
    try {
      const result = await api.startAgentConnection();
      if (current !== attempt.current) {
        tab?.close();
        return;
      }
      setAuthorizeUrl(result.authorizeUrl);
      setPopupBlocked(!tab);
      setReturned(false);
      setAddress("");
      tab?.location.replace(result.authorizeUrl);
    } catch (reason) {
      tab?.close();
      if (current === attempt.current) setError(message(reason));
    } finally {
      if (current === attempt.current) setBusy(false);
    }
  }

  async function finish(value: string) {
    const url = value.trim();
    if (busy || !url) return;
    const current = attempt.current;
    setBusy(true);
    setError("");
    try {
      const connection = await api.finishAgentConnection(url);
      const connected = (previous: AgentStatus | null) => ({ ...previous, ...connection });
      // Connected is connected, even when the dialog was closed meanwhile; only then stay closed.
      if (current !== attempt.current || !connection.ready) {
        if (current === attempt.current) changeOpen(false);
        setStatus(connected);
        return;
      }
      setDone(true);
      window.setTimeout(() => {
        if (current === attempt.current) reset();
        setStatus(connected);
      }, SUCCESS_MS);
    } catch (reason) {
      // What was pasted stays, so a wrong address can be compared and corrected.
      if (current === attempt.current) {
        setReturned(true);
        setError(message(reason));
      }
    } finally {
      if (current === attempt.current) setBusy(false);
    }
  }

  function take(text: string) {
    const pasted = text.trim();
    setReturned(true);
    setAddress(pasted);
    if (looksLikeAddress(pasted)) void finish(pasted);
    else setError(pasted ? t("agent.error.url") : "");
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text");
    if (!looksLikeAddress(pasted.trim())) return;
    event.preventDefault();
    take(pasted);
  }

  async function pasteFromClipboard() {
    try {
      take(await navigator.clipboard.readText());
    } catch {
      // The browser said no (or asked and was refused): the field is there for a manual paste.
      field.current?.focus();
    }
  }

  async function disconnect() {
    setBusy(true);
    setError("");
    try {
      await api.disconnectAgent();
      setOpen(false);
      setStatus(signedOut);
    } catch (reason) {
      setError(message(reason));
      // Disconnected here, but the provider did not confirm it: the sign-in dialog says so.
      if (agentErrorKey(reason) === "agent.error.revocation") setStatus(signedOut);
    } finally {
      setBusy(false);
    }
  }

  if (status.ready) return <AgentChat open={open} onOpenChange={setOpen} onReserve={onReserve} columns={columns} workspace={status.workspace} initialDraft={unsent}
    account={{
      provider: status.provider ?? "", email: status.email, onDisconnect: disconnect, disconnecting: busy, error,
      onReconnect: message => {
        // Several chats may have been waiting for a reply when the session ended.
        setUnsent(previous => previous && message ? joinDrafts(previous, message) : previous ?? message);
        setError(t("agent.error.reconnect"));
        setStatus(signedOut);
      },
    }} />;

  const alert = error && <p role="alert" id={addressError} className="text-sm text-destructive">{error}</p>;
  const spinner = <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />;
  const icon = <MessageCircle className="size-5" aria-hidden />;
  const cancel = <Button type="button" variant="outline" tooltip={false} onClick={() => changeOpen(false)}>{t("action.cancel")}</Button>;
  // Which step the user is on: we cannot see the other tab, only that they left and came back.
  const onPasteStep = returned || !!address || !!error;
  const first: StepState = busy || onPasteStep ? "done" : "current";
  const second: StepState = first;
  const third: StepState = busy ? "done" : onPasteStep ? "current" : "upcoming";

  return <>
    <AgentBar barRef={barRef} newChatActive={false} onNewChat={() => changeOpen(true)} />
    {open && (done
      ? <DialogShell size="sm" tone="success" icon={<Check className="size-5" aria-hidden />} dismissable={false}
        title={t("agent.connected")} description={t("agent.connected.next")} onOpenChange={() => undefined} />
      : authorizeUrl
        ? <DialogShell size="sm" icon={icon} title={t("agent.connect")} onOpenChange={changeOpen}
          footer={<>
            {cancel}
            <Button type="submit" form={addressForm} tooltip={false} disabled={busy || !address.trim()}>{t("agent.finish")}</Button>
          </>}>
          <form id={addressForm} className="space-y-4" onSubmit={(event: FormEvent) => { event.preventDefault(); void finish(address); }}>
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              {busy ? spinner : <span aria-hidden className="grid size-4 place-items-center">
                <span className="size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
              </span>}
              {t(busy ? "agent.connecting" : "agent.waiting")}
            </p>
            <ol className="space-y-3">
              <Step index={1} state={first}>
                <p>{t(popupBlocked ? "agent.popupBlocked" : "agent.step.approve")}</p>
                {popupBlocked && <Button asChild tooltip={false} size="sm">
                  <a href={authorizeUrl} target="_blank" rel="noreferrer" onClick={() => setPopupBlocked(false)}>
                    <ExternalLink aria-hidden />{t("agent.open")}
                  </a>
                </Button>}
              </Step>
              <Step index={2} state={second}><p>{t("agent.step.copy")}</p></Step>
              <Step index={3} state={third}>
                <p>{t("agent.step.paste")}</p>
                <div className="flex gap-1.5">
                  <Input ref={field} type="text" autoFocus autoComplete="off" spellCheck={false} maxLength={8192}
                    className="min-w-0 flex-1 px-2 text-xs" disabled={busy}
                    aria-label={t("agent.address")} aria-invalid={error ? true : undefined}
                    aria-describedby={error ? addressError : undefined} placeholder={addressShape}
                    value={address} onPaste={onPaste}
                    onChange={event => { setAddress(event.target.value); setError(""); }} />
                  {canReadClipboard && <Button type="button" variant="outline" size="icon" disabled={busy}
                    tooltip={t("agent.pasteClipboard")} aria-label={t("agent.pasteClipboard")}
                    onClick={() => void pasteFromClipboard()}>
                    <ClipboardPaste aria-hidden />
                  </Button>}
                </div>
                {alert}
              </Step>
            </ol>
            <p className="flex flex-wrap items-center gap-x-1 pl-8 text-sm text-muted-foreground">
              {t("agent.trouble")}
              {!popupBlocked && <Button asChild tooltip={false} variant="link" className="h-auto p-0 font-normal">
                <a href={authorizeUrl} target="_blank" rel="noreferrer">{t("agent.openAgain")}</a>
              </Button>}
              {!popupBlocked && <span aria-hidden>·</span>}
              <Button type="button" tooltip={t("agent.restart.tooltip")} variant="link" className="h-auto p-0 font-normal"
                disabled={busy} onClick={() => void start()}>{t("agent.restart")}</Button>
            </p>
          </form>
        </DialogShell>
        : <DialogShell size="sm" icon={icon} title={t("agent.connect")}
          description={t(status.workspace ? "agent.connect.description.workspace" : "agent.connect.description")} onOpenChange={changeOpen}
          footer={<>
            {cancel}
            <Button type="button" tooltip={false} autoFocus disabled={busy} aria-busy={busy || undefined}
              onClick={() => void start()}>{busy ? spinner : <ExternalLink aria-hidden />}{t("agent.continue")}</Button>
          </>}>
          {alert || null}
        </DialogShell>)}
  </>;
}
