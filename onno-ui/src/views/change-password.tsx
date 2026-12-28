import { useAuth } from "../providers/auth-provider";
import { useMessages } from "../providers/messages-provider";
import { Button } from "../components/ui/button";
import { toast } from "../components/ui/toast";
import { ChangePasswordForm } from "../components/auth/change-password-form";

/**
 * Shown instead of the app while the signed-in account still holds a one-time password
 * (`passwordChangeRequired` from /api/auth/me). The server refuses every other API call until the
 * password is replaced, so this is the only useful screen; success refreshes the session.
 */
export function ChangePasswordView() {
  const { user, refresh, logout } = useAuth();
  const t = useMessages();
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-3">
      <div className="w-full max-w-sm rounded-card border border-border bg-card px-6 py-8">
        <h1 className="text-lg font-medium tracking-tight">{t("password.required.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("password.required.message", { name: user?.username || t("password.required.account") })}
        </p>
        <div className="mt-5">
          <ChangePasswordForm onChanged={refresh} submitLabel={t("password.required.submit")} />
        </div>
        <Button variant="link" className="mt-3 h-auto px-0 text-xs" tooltip={t("password.required.signOut.hint")}
          onClick={() => void logout().catch(() => toast.error(t("session.signOutFailed")))}>
          {t("password.required.signOut")}
        </Button>
      </div>
    </main>
  );
}
