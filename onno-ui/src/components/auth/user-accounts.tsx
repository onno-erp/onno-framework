import { useAppReadOnly } from "../../lib/read-only";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, KeyRound, LogOut, Plus, UserRoundCheck, UserRoundX } from "lucide-react";
import { api, ApiError } from "../../lib/api";
import { notifyError } from "../../lib/notify-error";
import { normalizeRole } from "../../lib/app-model";
import { useModel } from "../../lib/model-store";
import type { UserAccountView } from "../../lib/types";
import { Boundary } from "../pages/boundary";
import { toast } from "../ui/toast";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card, CardContent } from "../ui/card";
import { DialogShell } from "../ui/dialog-shell";
import { HintIcon } from "../ui/hint-icon";
import { Input } from "../ui/input";
import { Field } from "../ui/blocks";
import { useFormatters } from "../../hooks/use-formatters";
import { copyToClipboard } from "../../lib/utils";
import { ActionDialog } from "../actions/action-dialog";
import { WidgetSkeleton } from "../widgets/widget-state";
import { useMessages } from "../../providers/messages-provider";
import { ChangePasswordForm } from "./change-password-form";

const parseRoles = (text: string) =>
  Array.from(new Set(text.split(/[\s,]+/).map((r) => r.trim()).filter(Boolean)));

/** A timestamp in the app's language, or a dash. */
function useWhen() {
  const { date } = useFormatters();
  return (iso?: string | null) => date(iso, { dateStyle: "medium", timeStyle: "short" }) || "—";
}

/**
 * Account administration for onno.auth.mode=database — `<UserAccounts />`. Lists
 * accounts and lets a holder of `users.manage` create one (with a generated one-time password),
 * change roles (offering the roles the app declares), disable/enable, reset the password and sign
 * an account out everywhere. Every command goes through /api/auth/users, which enforces
 * `users.manage` and the last-manager guard server-side.
 */
export function UserAccounts({ title, hint }: UserAccountsProps) {
  const t = useMessages();
  return (
    <Boundary label={title || t("users.title")}>
      <UserAccountsBody title={title} hint={hint} />
    </Boundary>
  );
}

/** Props of {@link UserAccounts}. */
export interface UserAccountsProps {
  /** Card heading (default "Users"). */
  title?: string;
  /** Help text behind a `?` next to the title. */
  hint?: string;
}

function UserAccountsBody({ title, hint }: UserAccountsProps) {
  const readOnly = useAppReadOnly();
  const t = useMessages();
  const when = useWhen();
  const [accounts, setAccounts] = useState<UserAccountView[] | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<UserAccountView | null>(null);
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null);

  const load = useCallback(() => {
    api
      .listUserAccounts()
      .then(setAccounts)
      .catch((e) => {
        const status = e instanceof ApiError ? e.status : 0;
        setUnavailable(
          status === 404
            ? t("users.unavailable.mode")
            : status === 403
              ? t("users.unavailable.permission")
              : e instanceof Error
                ? e.message
                : String(e)
        );
      });
  }, [t]);

  useEffect(load, [load]);

  // The roles the app declares (its RoleKey enum), plus any an account already holds — normalized,
  // so an account stored before roles were upper-cased ("manager") does not offer MANAGER twice.
  const declaredRoles = useModel()?.roles;
  const knownRoles = useMemo(
    () => Array.from(new Set([...(declaredRoles ?? []), ...(accounts ?? []).flatMap((a) => a.roles)]
      .map(normalizeRole).filter(Boolean))).sort(),
    [accounts, declaredRoles]
  );

  const run = async (label: string, action: () => Promise<unknown>) => {
    try {
      await action();
      toast.success(label);
      load();
    } catch (e) {
      notifyError(e);
    }
  };

  const reset = async (account: UserAccountView) => {
    try {
      const { temporaryPassword } = await api.resetUserPassword(account.id);
      setSecret({ username: account.username, password: temporaryPassword });
      load();
    } catch (e) {
      notifyError(e);
    }
  };

  return (
    <Card className="pointer-events-auto w-full">
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-medium text-foreground">{title || t("users.title")}</h3>
            {hint ? <HintIcon text={hint} /> : null}
          </div>
          {accounts && !readOnly ? (
            <Button size="toolbar" variant="outline" tooltip={t("users.new.hint")} onClick={() => setCreating(true)}>
              <Plus /> {t("users.new")}
            </Button>
          ) : null}
        </div>

        {unavailable ? (
          <p className="mt-3 text-sm text-muted-foreground">{unavailable}</p>
        ) : !accounts ? (
          <WidgetSkeleton className="mt-3 h-24" />
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">{t("users.username")}</th>
                  <th className="py-2 pr-3 font-medium">{t("users.roles")}</th>
                  <th className="py-2 pr-3 font-medium">{t("users.status")}</th>
                  <th className="py-2 pr-3 font-medium">{t("users.lastSignIn")}</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id} className="border-t border-border align-middle">
                    <td className="py-2 pr-3">
                      <button
                        disabled={readOnly}
                        type="button"
                        className="rounded-field text-left font-medium outline-none enabled:hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => setEditing(a)}
                      >
                        {a.username}
                      </button>
                    </td>
                    <td className="py-2 pr-3">
                      <div className="flex flex-wrap gap-1">
                        {a.roles.length ? (
                          a.roles.map((r) => (
                            <Badge key={r} variant="secondary">
                              {r}
                            </Badge>
                          ))
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </div>
                    </td>
                    <td className="py-2 pr-3 text-xs">
                      {!a.enabled ? (
                        <span className="text-muted-foreground">{t("users.status.disabled")}</span>
                      ) : a.passwordChangeRequired ? (
                        <span className="text-warning-text">{t("users.status.mustSetPassword")}</span>
                      ) : (
                        <span>{t("users.status.active")}</span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-xs text-muted-foreground">{when(a.lastLoginAt)}</td>
                    <td className="py-2">
                      {!readOnly && <div className="flex justify-end gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8 text-muted-foreground"
                          tooltip={t("users.reset.hint")}
                          aria-label={t("users.reset", { name: a.username })}
                          onClick={() => void reset(a)}
                        >
                          <KeyRound />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8 text-muted-foreground"
                          tooltip={t("users.signOut.hint")}
                          aria-label={t("users.signOut", { name: a.username })}
                          onClick={() => void run(t("users.signedOut"), () => api.signOutUserAccount(a.id))}
                        >
                          <LogOut />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8 text-muted-foreground"
                          tooltip={t(a.enabled ? "users.disable.hint" : "users.enable.hint")}
                          aria-label={t(a.enabled ? "users.disable" : "users.enable", { name: a.username })}
                          onClick={() =>
                            void run(t(a.enabled ? "users.disabled" : "users.enabled"), () =>
                              api.updateUserAccount(a.id, { enabled: !a.enabled })
                            )
                          }
                        >
                          {a.enabled ? <UserRoundX /> : <UserRoundCheck />}
                        </Button>
                      </div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      {creating ? (
        <CreateUserDialog
          knownRoles={knownRoles}
          onClose={() => setCreating(false)}
          onCreated={(username, password) => {
            setCreating(false);
            if (password) setSecret({ username, password });
            else toast.success(t("users.created"));
            load();
          }}
        />
      ) : null}

      {editing ? (
        <RolesDialog
          account={editing}
          knownRoles={knownRoles}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast.success(t("users.roles.updated"));
            load();
          }}
        />
      ) : null}

      {secret ? (
        <DialogShell
          title={t("users.secret.title")}
          description={t("users.secret.description", { name: secret.username })}
          onOpenChange={(open) => !open && setSecret(null)}
          size="sm"
          footer={<Button tooltip={t("users.secret.done.hint")} onClick={() => setSecret(null)}>{t("users.secret.done")}</Button>}
        >
          <div className="flex items-center gap-2">
            <code className="flex-1 select-all rounded-field border border-input bg-muted px-3 py-2 font-mono text-sm">
              {secret.password}
            </code>
            <Button
              size="icon"
              variant="outline"
              tooltip={t("users.secret.copy")}
              aria-label={t("users.secret.copy")}
              onClick={() =>
                void copyToClipboard(secret.password).then((copied) => { if (copied) toast.success(t("users.secret.copied")); })
              }
            >
              <Copy />
            </Button>
          </div>
        </DialogShell>
      ) : null}
    </Card>
  );
}

const addRole = (text: string, role: string) => parseRoles(`${text} ${role}`).join(", ");

/** The roles as text, with the known ones to pick from under it. */
function RolesField({ value, onChange, knownRoles }: { value: string; onChange: (value: string) => void; knownRoles: string[] }) {
  const t = useMessages();
  return (
    <div className="flex flex-col gap-2">
      <Field label={t("users.roles")}>
        <Input placeholder="MANAGER, CLERK" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
      </Field>
      {knownRoles.length ? (
        <div className="flex flex-wrap gap-1">
          {knownRoles.map((role) => (
            <Button key={role} type="button" variant="outline" size="toolbar" className="h-7 px-2.5" tooltip={false} onClick={() => onChange(addRole(value, role))}>
              {role}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function CreateUserDialog({
  knownRoles,
  onClose,
  onCreated,
}: {
  knownRoles: string[];
  onClose: () => void;
  onCreated: (username: string, temporaryPassword: string | null) => void;
}) {
  const t = useMessages();
  const [username, setUsername] = useState("");
  const [roles, setRoles] = useState("");

  const submit = async () => {
    const created = await api.createUserAccount(username, parseRoles(roles));
    onCreated(created.account.username, created.temporaryPassword);
  };

  return (
    <ActionDialog open onOpenChange={(open) => { if (!open) onClose(); }} title={t("users.new")} description={t("users.new.description")}
      confirmLabel={t("users.create")} disabled={!username.trim()} onConfirm={submit}>
      <Field label={t("users.username")} required>
        <Input autoFocus autoComplete="off" placeholder="name@company.com" value={username} onChange={(e) => setUsername(e.target.value)} />
      </Field>
      <RolesField value={roles} onChange={setRoles} knownRoles={knownRoles} />
    </ActionDialog>
  );
}

function RolesDialog({
  account,
  knownRoles,
  onClose,
  onSaved,
}: {
  account: UserAccountView;
  knownRoles: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useMessages();
  const when = useWhen();
  const [roles, setRoles] = useState(account.roles.join(", "));

  const save = async () => {
    await api.updateUserAccount(account.id, { roles: parseRoles(roles) });
    onSaved();
  };

  return (
    <ActionDialog open onOpenChange={(open) => { if (!open) onClose(); }} title={account.username}
      description={t("users.roles.description", { created: when(account.createdAt), password: when(account.passwordChangedAt) })}
      confirmLabel={t("users.roles.save")} onConfirm={save}>
      <RolesField value={roles} onChange={setRoles} knownRoles={knownRoles} />
    </ActionDialog>
  );
}

/**
 * The signed-in account's own password change — `<ChangePassword />`.
 * Database mode only; other modes show a short note instead of a form that cannot work.
 */
export function ChangePassword({ title, hint }: ChangePasswordProps) {
  const t = useMessages();
  return (
    <Boundary label={title || t("password.change")}>
      <ChangePasswordBody title={title} hint={hint} />
    </Boundary>
  );
}

/** Props of {@link ChangePassword}. */
export interface ChangePasswordProps {
  /** Card heading (default "Change password"). */
  title?: string;
  /** Help text behind a `?` next to the title. */
  hint?: string;
}

function ChangePasswordBody({ title, hint }: ChangePasswordProps) {
  const readOnly = useAppReadOnly();
  const t = useMessages();
  const [supported, setSupported] = useState<boolean | null>(null);

  useEffect(() => {
    api
      .getPasswordPolicy()
      .then(() => setSupported(true))
      .catch(() => setSupported(false));
  }, []);

  return (
    <Card className="pointer-events-auto w-full">
      <CardContent className="p-5">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-medium text-foreground">{title || t("password.change")}</h3>
          {hint ? <HintIcon text={hint} /> : null}
        </div>
        <div className="mt-3 max-w-sm">
          {readOnly ? (
            <p className="text-sm text-muted-foreground">{t("password.readOnly")}</p>
          ) : supported === null ? (
            <WidgetSkeleton className="h-24" />
          ) : supported ? (
            <ChangePasswordForm onChanged={() => { toast.success(t("password.changed")); }} />
          ) : (
            <p className="text-sm text-muted-foreground">{t("password.external")}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
