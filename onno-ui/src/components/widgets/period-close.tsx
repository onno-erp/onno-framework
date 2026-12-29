import { useFormatters } from "../../hooks/use-formatters";
import { useMessages } from "../../providers/messages-provider";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, History, Lock, LockOpen } from "lucide-react";
import { api, type PeriodCloseAuditEntry, type PeriodCloseState } from "../../lib/api";
import { notifyError } from "../../lib/notify-error";
import { DATE_TIME, SHORT_DATE } from "../../lib/format";
import { useModel } from "../../lib/model-store";
import type { Translate } from "../../lib/messages";
import { Boundary } from "../pages/boundary";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../ui/card";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { Spinner } from "../ui/spinner";
import { toast } from "../ui/toast";
import { DatePicker } from "../fields/date-picker";
import { WidgetError, WidgetSkeleton } from "./widget-state";

/** Props of {@link PeriodClose}. */
export interface PeriodCloseProps {
  /** Heading (default "Period close"). */
  title?: string;
  /**
   * The scopes the forms offer, as `PeriodScope` strings: `"global"`, `"context:Sales"`,
   * `"register:Stock"`, `"organization:<id>"`. Default: global plus every bounded context and
   * register in the model.
   */
  scopes?: string[];
  /** How many recent audit rows to show (default 20; managers only). */
  auditRows?: number;
}

type Mode = "close" | "reopen";
const customScopeOption = "__custom_scope__";
const disclosureClassName = "flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-card px-3 py-2 text-sm font-medium hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden";
const disclosureChevronClassName = "ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180";

/**
 * Period-close administration: the closes in force, and — for holders of the
 * `periodClose.manage` permission — forms to close or reopen a period and the recent audit trail.
 * Documents dated on or before a close date cannot be created, changed, deleted, posted or unposted.
 * Place it on any page: `<PeriodClose />`. The server enforces who may manage periods.
 */
export function PeriodClose(props: PeriodCloseProps) {
  const t = useMessages();
  return (
    <Boundary label={props.title || t("periodClose.title")}>
      <PeriodCloseBody {...props} />
    </Boundary>
  );
}

function PeriodCloseBody({ title, scopes, auditRows = 20 }: PeriodCloseProps) {
  const id = useId();
  const model = useModel();
  const t = useMessages();
  const { date: formatDate } = useFormatters();
  const showDate = (value: string) => formatDate(value, SHORT_DATE) || value;
  const [state, setState] = useState<PeriodCloseState | null>(null);
  const [failed, setFailed] = useState(false);
  const [audit, setAudit] = useState<PeriodCloseAuditEntry[]>([]);
  const [mode, setMode] = useState<Mode>("close");
  const [scope, setScope] = useState("global");
  const [customScope, setCustomScope] = useState("");
  const [date, setDate] = useState("");
  const [hard, setHard] = useState(false);
  const [reason, setReason] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);

  const locks = state?.locks;
  const scopeOptions = useMemo(() => {
    if (scopes?.length) return [...new Set(scopes)];
    const contexts = [...new Set((model?.entities ?? []).map((e) => e.context).filter(Boolean))];
    const registers = (model?.entities ?? []).filter((e) => e.kind === "registers").map((e) => e.logicalName);
    return ["global", ...contexts.map((c) => `context:${c}`), ...registers.map((r) => `register:${r}`)];
  }, [scopes, model]);
  const closeScope = scopeOptions.includes(scope) || scope === customScopeOption ? scope : scopeOptions[0];
  const scopeOptionLabel = (value: string) => locks?.find((lock) => lock.scope === value)?.label ?? labelScope(value, t);
  const selectedScope = mode === "reopen" ? scope : closeScope === customScopeOption ? customScope.trim() : closeScope;
  const currentLock = locks?.find((lock) => lock.scope === selectedScope);
  const previousDate = currentLock?.closedThrough;
  const scopeLabel = currentLock?.label ?? labelScope(selectedScope, t);
  const reopening = mode === "reopen";
  const action = t(reopening ? "periodClose.reopen" : "periodClose.close");
  const canReview = !!selectedScope && (reopening
    ? !!previousDate && !!reason.trim() && (!date || date < previousDate || (date === previousDate && currentLock?.state === "hard"))
    : !!date && (!previousDate || date >= previousDate) && (currentLock?.state !== "hard" || hard));
  const impact = !reopening
    ? t(hard ? "periodClose.impact.closeHard" : "periodClose.impact.close", { date: showDate(date) })
    : !date ? t("periodClose.impact.remove")
      : date === previousDate ? t("periodClose.impact.soften")
        : t("periodClose.impact.moveBack", { date: showDate(date) });

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const next = await api.getPeriodClose();
      setState(next);
      setAudit(next.canManage ? await api.getPeriodCloseAudit(auditRows) : []);
    } catch (e) {
      setFailed(true);
      notifyError(e);
    }
  }, [auditRows]);

  useEffect(() => {
    void load();
  }, [load]);

  function resetForm(nextMode: Mode, nextScope = scopeOptions[0]) {
    setMode(nextMode);
    setScope(nextScope);
    setCustomScope("");
    setDate("");
    setHard(false);
    setReason("");
    setReviewing(false);
  }

  const submit = async () => {
    if (busy || !canReview) return;
    if (!reviewing) {
      setReviewing(true);
      return;
    }
    setBusy(true);
    try {
      const lock = mode === "close"
        ? await api.closePeriod({ scope: selectedScope, closedThrough: date, hard, reason: reason.trim() || undefined })
        : await api.reopenPeriod({ scope: selectedScope, closedThrough: date || null, reason: reason.trim() });
      toast.success(lock.closedThrough
        ? t("periodClose.closed", { name: lock.label ?? scopeLabel, date: showDate(lock.closedThrough) })
        : t("periodClose.reopened", { name: lock.label ?? scopeLabel }));
      resetForm("close");
      await load();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base tracking-normal">{title || t("periodClose.title")}</CardTitle>
        <CardDescription>
          {state?.canManage
            ? <><span className={!reviewing ? "font-medium text-foreground" : undefined}>{t("periodClose.step.configure")}</span> · <span className={reviewing ? "font-medium text-foreground" : undefined}>{t("periodClose.step.review")}</span></>
            : t("periodClose.description")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {state?.canManage ? (
          <form
            id={`${id}-form`}
            tabIndex={-1}
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            {reviewing ? (
              <div className="space-y-2 rounded-card border border-border bg-muted p-4" aria-live="polite">
                <h3 className="text-sm font-medium">{t(reopening ? "periodClose.reviewReopen" : "periodClose.reviewClose")}</h3>
                <p className="text-sm">{scopeLabel} · {date ? t("periodClose.through", { date: showDate(date) }) : t("periodClose.remove")}{!reopening && ` · ${t(hard ? "periodClose.hard" : "periodClose.soft")}`}</p>
                <p className="text-sm text-muted-foreground">{impact}</p>
                {reason.trim() && <p className="whitespace-pre-wrap break-words text-sm">{reason.trim()}</p>}
              </div>
            ) : (
              <>
                {reopening && <h3 className="text-sm font-medium">{t("periodClose.reopen")}</h3>}
                <div className="space-y-2">
                  <Label htmlFor={reopening ? undefined : `${id}-scope`}>{t("periodClose.scope")}</Label>
                  {reopening ? (
                    <p id={`${id}-scope`} className="text-sm">{scopeLabel}</p>
                  ) : (
                    <Select value={closeScope} onValueChange={(value) => {
                      setScope(value);
                      setHard(locks?.some((lock) => lock.scope === value && lock.state === "hard") ?? false);
                    }}>
                      <SelectTrigger id={`${id}-scope`} className="gap-2">
                        {/* The label is given, not read from the option: on a phone the options mount only once opened. */}
                        <SelectValue>{closeScope === customScopeOption ? t("periodClose.scope.other") : scopeOptionLabel(closeScope)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {scopeOptions.map((value) => (
                          <SelectItem key={value} value={value}>{scopeOptionLabel(value)}</SelectItem>
                        ))}
                        <SelectItem value={customScopeOption}>{t("periodClose.scope.other")}</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                  {!reopening && closeScope === customScopeOption && (
                    <div className="space-y-2">
                      <Label htmlFor={`${id}-custom`}>{t("periodClose.scope.key")}</Label>
                      <Input id={`${id}-custom`} placeholder="organization:…" value={customScope} onChange={(event) => setCustomScope(event.target.value)} />
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <Label id={`${id}-date-label`}>{t(reopening ? "periodClose.newDate" : "periodClose.date")}</Label>
                  <DatePicker value={date} onChange={setDate} aria-labelledby={`${id}-date-label`} />
                  {reopening && previousDate && (
                    <p className="text-sm text-muted-foreground">
                      {t("periodClose.current", { date: showDate(previousDate) })}
                      {currentLock?.state === "hard" && ` ${t("periodClose.current.soften")}`}
                    </p>
                  )}
                  {!!date && !!previousDate && (reopening
                    ? date > previousDate || (date === previousDate && currentLock?.state !== "hard")
                    : date < previousDate) && (
                    <p className="text-sm text-destructive-text">
                      {t(reopening ? "periodClose.date.later" : "periodClose.date.earlier")}
                    </p>
                  )}
                </div>
                {reopening ? (
                  <div className="space-y-2">
                    <Label htmlFor={`${id}-reason`}>{t("periodClose.reason")}</Label>
                    <Textarea id={`${id}-reason`} required value={reason} onChange={(event) => setReason(event.target.value)} />
                  </div>
                ) : (
                  <details open className="group rounded-card border border-border">
                    <summary className={disclosureClassName}>
                      {t("periodClose.options")}
                      <ChevronDown className={disclosureChevronClassName} aria-hidden="true" />
                    </summary>
                    <div className="space-y-4 px-3 pb-3 pt-1">
                      <div className="flex items-start gap-2">
                        <Checkbox
                          id={`${id}-hard`}
                          className="mt-0.5"
                          checked={hard}
                          onCheckedChange={(checked) => setHard(checked === true)}
                          aria-describedby={`${id}-hard-help`}
                        />
                        <div className="space-y-1">
                          <Label htmlFor={`${id}-hard`}>{t("periodClose.hard")}</Label>
                          <p id={`${id}-hard-help`} className="text-sm text-muted-foreground">
                            {t("periodClose.hard.hint")}
                            {currentLock?.state === "hard" && ` ${t("periodClose.hard.locked")}`}
                          </p>
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor={`${id}-reason`}>{t("periodClose.note")}</Label>
                        <Textarea id={`${id}-reason`} value={reason} onChange={(event) => setReason(event.target.value)} />
                      </div>
                    </div>
                  </details>
                )}
              </>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {reviewing && <Button type="button" variant="ghost" tooltip={false} disabled={busy} onClick={() => setReviewing(false)}>{t("action.back")}</Button>}
              {reopening && <Button type="button" variant="ghost" tooltip={false} disabled={busy} onClick={() => resetForm("close")}>{t("action.cancel")}</Button>}
              <Button type="submit" disabled={busy || !canReview} tooltip={false}>
                {reviewing
                  ? <>{busy ? <Spinner /> : reopening ? <LockOpen aria-hidden="true" /> : <Lock aria-hidden="true" />}{action}</>
                  : <>{t("periodClose.review")} <ChevronRight aria-hidden="true" /></>}
              </Button>
            </div>
          </form>
        ) : null}

        <section className="overflow-hidden rounded-card border border-border" aria-labelledby={`${id}-locks`}>
          <h3 id={`${id}-locks`} className="border-b border-border px-3 py-2 text-sm font-medium">{t("periodClose.locks")}</h3>
          {locks?.length ? (
            <ul className="divide-y divide-border">
              {locks.map((lock) => (
                <li key={lock.scope} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <div className="min-w-0 break-words">
                    <p className="font-medium">{lock.label ?? labelScope(lock.scope, t)}</p>
                    <p className="text-muted-foreground">{lock.closedThrough && t("periodClose.through", { date: showDate(lock.closedThrough) })}{lock.updatedBy && ` · ${lock.updatedBy}`}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={lock.state === "hard" ? "outline" : "secondary"}>{t(lock.state === "hard" ? "periodClose.hard" : "periodClose.soft")}</Badge>
                    {state?.canManage && (
                      <Button type="button" size="sm" variant="ghost" tooltip={false} disabled={busy}
                        onClick={() => {
                          resetForm("reopen", lock.scope);
                          document.getElementById(`${id}-form`)?.focus();
                        }}
                      >
                        {t("periodClose.reopenLock")}<span className="sr-only"> {lock.label ?? labelScope(lock.scope, t)}</span>
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : state ? <p className="px-3 py-2 text-sm text-muted-foreground">{t("periodClose.empty")}</p>
            : failed ? <WidgetError className="py-4" onRetry={() => void load()} />
              : <WidgetSkeleton className="m-3 h-9" />}
        </section>

        {state?.canManage && (
          <details className="group rounded-card border border-border">
            <summary className={disclosureClassName}>
              <History className="size-4 text-muted-foreground" aria-hidden="true" />
              {t("periodClose.log")}
              <ChevronDown className={disclosureChevronClassName} aria-hidden="true" />
            </summary>
            <ul className="space-y-2 px-3 pb-3 pt-1 text-sm text-muted-foreground">
              {audit.map((entry) => <li key={entry.id}>{describe(entry, t, formatDate)}</li>)}
              {!audit.length && <li>{t("periodClose.log.empty")}</li>}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}

function describe(entry: PeriodCloseAuditEntry, t: Translate, format: ReturnType<typeof useFormatters>["date"]): string {
  const day = (value?: string | null) => format(value, SHORT_DATE) || value || "";
  const scope = labelScope(entry.scope, t);
  const dates = { scope, date: day(entry.closedThrough), previous: day(entry.previous) };
  let line: string;
  if (entry.action === "OVERRIDE" || entry.action === "ADJUSTMENT") {
    const operation = `periodClose.op.${entry.operation}`;
    const verb = t(operation);
    const document = [entry.documentType, day(entry.documentDate), verb === operation ? entry.operation : verb].filter(Boolean).join(", ");
    line = t(entry.action === "OVERRIDE" ? "periodClose.log.override" : "periodClose.log.adjustment", { ...dates, document });
  } else if (entry.action === "CLOSE") {
    line = t(entry.hard ? "periodClose.log.closeHard" : "periodClose.log.close", dates);
  } else {
    line = t(entry.closedThrough ? "periodClose.log.moveBack" : "periodClose.log.reopen", dates);
  }
  return [format(entry.at, DATE_TIME) || entry.at, entry.actor, line, entry.reason].filter(Boolean).join(" · ");
}

function labelScope(scope: string, t: Translate): string {
  if (scope === "global") return t("periodClose.scope.all");
  const [kind, ...parts] = scope.split(":");
  const name = parts.join(":");
  if (kind === "context") return name;
  if (kind === "register") return t("periodClose.scope.register", { name });
  if (kind === "organization") return t("periodClose.scope.organization", { name });
  return scope;
}
