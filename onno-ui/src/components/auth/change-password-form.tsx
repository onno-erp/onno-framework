import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { useMessages } from "../../providers/messages-provider";

/**
 * The holder's own password change (POST /api/auth/password, onno.auth.mode=database). Used by the
 * forced change-password screen after a one-time-password sign-in and by the `changePassword`
 * widget. The server owns the policy; the form only mirrors its minimum length for early feedback.
 */
export function ChangePasswordForm({
  onChanged,
  submitLabel,
}: {
  onChanged: () => void | Promise<void>;
  submitLabel?: string;
}) {
  const t = useMessages();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [minLength, setMinLength] = useState(8);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.getPasswordPolicy().then((p) => setMinLength(p.minLength)).catch(() => {});
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next.length < minLength) {
      setError(t("password.minLength", { n: minLength }));
      return;
    }
    if (next !== confirm) {
      setError(t("password.mismatch"));
      return;
    }
    setSaving(true);
    try {
      await api.changePassword(current, next);
      setCurrent("");
      setNext("");
      setConfirm("");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pw-current">{t("password.current")}</Label>
        <Input
          id="pw-current"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          required
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pw-new">{t("password.new")}</Label>
        <Input
          id="pw-new"
          type="password"
          autoComplete="new-password"
          minLength={minLength}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          required
        />
        <p className="text-xs text-muted-foreground">{t("password.minLength", { n: minLength })}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pw-confirm">{t("password.repeat")}</Label>
        <Input
          id="pw-confirm"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" tooltip={false} disabled={saving} className="mt-1">
        {saving ? t("password.saving") : submitLabel ?? t("password.change")}
      </Button>
    </form>
  );
}
