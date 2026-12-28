import { useEffect, useRef, useSyncExternalStore } from "react";
import { toast } from "../ui/toast";
import { useUiEvents } from "../../hooks/use-ui-events";
import { hasUnsavedEdits, reloadPage } from "../../lib/page-leave";
import { pageVersion } from "../../lib/shell-version";
import { isConnected, subscribeConnection } from "../../lib/ui-event-bus";
import { useMessages } from "../../providers/messages-provider";

const CONNECTION_TOAST = "onno-connection";
const VERSION_TOAST = "onno-version";
/** Shorter gaps (a restarted proxy, a changed network) mend themselves and are not worth a word. */
const QUIET_MS = 2000;

/** Says when live updates stop and, by leaving, when they are back. */
export function ConnectionStatus() {
  const t = useMessages();
  const connected = useSyncExternalStore(subscribeConnection, isConnected, () => true);
  useEffect(() => {
    if (connected) return;
    const timer = window.setTimeout(() => toast.loading(t("connection.lost"), {
      id: CONNECTION_TOAST, description: t("connection.lost.hint"), duration: Infinity,
    }), QUIET_MS);
    return () => {
      window.clearTimeout(timer);
      toast.dismiss(CONNECTION_TOAST);
    };
  }, [connected, t]);
  return null;
}

/**
 * Offers the new build after a deployment, once per build. The page never reloads by itself: it goes
 * on working with the files it has, and only the user knows when a reload is convenient.
 */
export function NewVersionNotice() {
  const t = useMessages();
  const offered = useRef<string | undefined>(undefined);
  useUiEvents(({ shellVersion }) => {
    const mine = pageVersion();
    if (!mine || !shellVersion || shellVersion === mine || offered.current === shellVersion) return;
    offered.current = shellVersion;
    const reload = () => {
      if (!hasUnsavedEdits()) {
        reloadPage();
        return;
      }
      toast.warning(t("version.unsaved"), {
        id: VERSION_TOAST, description: t("version.unsaved.hint"), duration: Infinity,
        action: { label: t("version.reloadAnyway"), onClick: reloadPage },
        cancel: { label: t("version.later") },
      });
    };
    toast.info(t("version.available"), {
      id: VERSION_TOAST, description: t("version.available.hint"), duration: Infinity,
      action: { label: t("version.reload"), onClick: reload },
      cancel: { label: t("version.later") },
    });
  }, { types: ["ready"] });
  return null;
}
