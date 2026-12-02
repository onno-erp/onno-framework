import { FormEvent, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { SignInError, useSignIn } from "./sign-in";
import { useMessages } from "../../providers/messages-provider";

/** A one-tap demo sign-in: a button label plus the credentials it submits (server-configured). */
export type DemoAccount = { label: string; username: string; password: string };

/**
 * The login screen's password form: it captures the credentials, calls the auth context, and routes
 * to the intended page on success. SSO buttons sit beside it (a tap is just a redirect).
 *
 * <p>When the server passes {@code demoAccounts} (configured via {@code onno.ui.login.demo-accounts},
 * a demo-only convenience), they render as one-tap buttons above the fields — each signs in directly
 * with its credentials, so an evaluator never types anything.</p>
 */
export function LoginForm({ demoAccounts = [] }: { demoAccounts?: DemoAccount[] }) {
  const signIn = useSignIn();
  const t = useMessages();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(user: string, pass: string) {
    setSubmitting(true);
    setError("");
    try {
      await signIn.password(user, pass);
    } catch (e) {
      // Wrong credentials (401) keep the localized message; anything else (a disabled account, a
      // rate limit, a server or network failure) shows the reason useSignIn resolved.
      setError(e instanceof SignInError && e.status !== 401 ? e.message : t("login.invalid"));
      setSubmitting(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(username, password);
  }

  return (
    // No extra horizontal inset here: the card already pads its content, and adding px-2 on top
    // made the password "Sign in" button narrower than the full-width SSO buttons.
    <div className="space-y-4 pointer-events-auto">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="username">{t("login.username")}</Label>
          <Input
            id="username"
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">{t("login.password")}</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button className="w-full" type="submit" tooltip={false} disabled={submitting || !username || !password}>
          {submitting ? t("login.submitting") : t("login.submit")}
        </Button>
      </form>
      {demoAccounts.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-3 pb-1 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            {t("login.orDemo")}
            <span className="h-px flex-1 bg-border" />
          </div>
          {demoAccounts.map((account) => (
            <Button
              key={account.username}
              type="button"
              variant="outline"
              className="w-full"
              tooltip={t("tooltip.login.demo", { user: account.username })}
              disabled={submitting}
              onClick={() => void submit(account.username, account.password)}
            >
              {account.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
