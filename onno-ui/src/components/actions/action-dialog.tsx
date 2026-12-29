import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { useMessages } from "../../providers/messages-provider";
import { Button } from "../ui/button";
import { DialogShell, type DialogShellSize } from "../ui/dialog-shell";
import { Notice } from "../ui/blocks";
import { Spinner } from "../ui/spinner";
import { toast } from "../ui/toast";

export interface ActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The question or the action: "Cancel flight SU-204?". */
  title: string;
  /** What will happen, in one or two sentences. */
  description?: string;
  /** The confirm button: the verb of the action, not "OK". */
  confirmLabel: string;
  /** Red confirm button, for what cannot be undone. */
  destructive?: boolean;
  /** Blocks confirming while the inputs are incomplete. */
  disabled?: boolean;
  size?: DialogShellSize;
  icon?: ReactNode;
  /** The work. A rejection keeps the dialog open with its message; a resolved string is toasted. */
  onConfirm: () => Promise<string | void> | string | void;
  children?: ReactNode;
}

/**
 * Confirms an action, optionally with its inputs (`Field`s as children): busy state, the failure
 * inside the dialog, and closing on success. Use it instead of `window.confirm`/`prompt`.
 */
export function ActionDialog({ open, onOpenChange, title, description, confirmLabel, destructive, disabled, size = "sm", icon, onConfirm, children }: ActionDialogProps) {
  const t = useMessages();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) setError(null); }, [open]);

  const formId = useId();
  // Without inputs or a failure to show there is no form, and the button confirms by itself.
  const body = children || error;

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    event?.stopPropagation();
    if (busy || disabled) return;
    setBusy(true);
    setError(null);
    try {
      const done = await onConfirm();
      if (done) toast.success(done);
      onOpenChange(false);
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : t("error.unexpected"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogShell open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }} title={title} description={description}
      tone={destructive ? "error" : "info"} size={size} icon={icon ?? (destructive ? <TriangleAlert aria-hidden="true" /> : undefined)} role={destructive ? "alertdialog" : "dialog"}
      dismissable={!busy}
      footer={<>
        <Button type="button" variant="ghost" disabled={busy} tooltip={false} onClick={() => onOpenChange(false)}>{t("action.cancel")}</Button>
        <Button type={body ? "submit" : "button"} form={body ? formId : undefined} onClick={body ? undefined : () => void submit()}
          variant={destructive ? "destructive" : "default"} disabled={busy || disabled} tooltip={false}>
          {busy ? <Spinner /> : null}{confirmLabel}
        </Button>
      </>}>
      {body ? (
        <form id={formId} onSubmit={submit} className="flex flex-col gap-4">
          {children}
          {error ? <Notice tone="danger">{error}</Notice> : null}
        </form>
      ) : null}
    </DialogShell>
  );
}
