import { useEffect, useRef, useState } from "react";
import { api, ApiError, type AiAgentStatus } from "../../lib/api";
import { useMessages } from "../../providers/messages-provider";
import { AiAgentBar } from "./ai-agent-bar";
import { AiAgentChat } from "./ai-agent-chat";
import { ChatGptSignInDialog } from "./chatgpt-sign-in-dialog";

export function AiAgent() {
  const t = useMessages();
  const barRef = useRef<HTMLElement>(null);
  const [status, setStatus] = useState<AiAgentStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api.getAiAgentStatus().then(connection => {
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

  async function disconnect() {
    setBusy(true);
    setError("");
    try {
      await api.disconnectChatGpt();
      setStatus({ authentication: "chatgpt", ready: false });
    } catch (reason) {
      showError(reason);
    } finally {
      setBusy(false);
    }
  }

  const usesChatGpt = status.authentication === "chatgpt";
  if (status.ready) return <AiAgentChat open={open} onOpenChange={setOpen}
    onReconnect={usesChatGpt ? () => setStatus({ authentication: "chatgpt", ready: false }) : undefined}
    onDisconnect={usesChatGpt ? disconnect : undefined}
    disconnecting={busy} connectionError={error} />;

  return <>
    <AiAgentBar barRef={barRef} agentOpen={open} onAgent={() => setOpen(previous => !previous)} />
    {open && <ChatGptSignInDialog onClose={() => setOpen(false)}
      onConnected={() => setStatus({ authentication: "chatgpt", ready: true })} />}
  </>;
}
