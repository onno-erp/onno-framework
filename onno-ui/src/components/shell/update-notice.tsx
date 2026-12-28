import { useEffect } from "react";
import { toast } from "../ui/toast";
import { shellBackend } from "../../lib/shell-backend";
import { DEFAULT_MESSAGES, makeTranslate } from "../../lib/messages";

// Remembers the version a user already dismissed, so the notice doesn't nag on every load but
// reappears once an even newer version ships.
const DISMISSED_KEY = "onno.update.dismissed";
const TOAST_ID = "onno-update";

function dismissed(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

function remember(version: string) {
  try {
    localStorage.setItem(DISMISSED_KEY, version);
  } catch {
    // Private mode / storage disabled — worst case the notice shows again next load.
  }
}

/**
 * Renders nothing; on mount it asks the server (which polls onno-cloud) whether a newer framework
 * version exists and, if so, raises a persistent dismissible toast. Mounted once inside the
 * authenticated app. Fail-quiet: any error from the config fetch is ignored — a version notice is
 * never worth interrupting the app for.
 */
export function UpdateNotice() {
  useEffect(() => {
    let cancelled = false;

    shellBackend()
      .config()
      .then((config) => {
        const update = config.update;
        if (cancelled || !update?.available || !update.latest) return;
        if (dismissed() === update.latest) return;

        const t = makeTranslate({ ...DEFAULT_MESSAGES, ...config.messages });
        toast(t("update.available", { version: update.latest }), {
          id: TOAST_ID,
          description: update.current
            ? t("update.descriptionWithCurrent", { version: update.current })
            : t("update.description"),
          duration: Infinity,
          action: update.url
            ? {
                label: t("update.releaseNotes"),
                onClick: () => window.open(update.url!, "_blank", "noopener,noreferrer"),
              }
            : undefined,
          cancel: {
            label: t("update.dismiss"),
            onClick: () => remember(update.latest!),
          },
        });
      })
      .catch(() => {
        // No config / network error — stay silent.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
