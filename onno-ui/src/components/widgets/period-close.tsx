import { useFormatters } from "../../hooks/use-formatters";
import { useMessages } from "../../providers/messages-provider";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, History, Lock, LockOpen } from "lucide-react";
import { api, type PeriodCloseAuditEntry, type PeriodCloseState } from "../../lib/api";
import { notifyError } from "../../lib/notify-error";
import { SHORT_DATE } from "../../lib/format";
import { formatTimestampDefault } from "../../lib/cell-format";
import { useModel } from "../../lib/model-store";
import { Boundary } from "../pages/boundary";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../ui/card";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toast } from "../ui/toast";
import { DatePicker } from "../fields/date-picker";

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
  return (
    <Boundary label={props.title || "Period close"}>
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
  const scopeOptionLabel = (value: string) => locks?.find((lock) => lock.scope === value)?.label ?? labelScope(value);
  const selectedScope = mode === "reopen" ? scope : closeScope === customScopeOption ? customScope.trim() : closeScope;
  const currentLock = locks?.find((lock) => lock.scope === selectedScope);
  const previousDate = currentLock?.closedThrough;
  const scopeLabel = currentLock?.label ?? labelScope(selectedScope);
  const reopening = mode === "reopen";
  const action = reopening ? "Reopen period" : "Close period";
  const canReview = !!selectedScope && (reopening
    ? !!previousDate && !!reason.trim() && (!date || date < previousDate || (date === previousDate && currentLock?.state === "hard"))
    : !!date && (!previousDate || date >= previousDate) && (currentLock?.state !== "hard" || hard));
  const impact = !reopening
    ? `Documents in this scope dated on or before ${showDate(date)} will be locked${hard ? ", including adjustments and overrides" : ""}.`
    : !date ? "This lock will be removed. Other locks still apply."
      : date === previousDate ? "The date stays the same and this hard close becomes a soft close."
        : `This lock will move back to ${showDate(date)} and become a soft close. Other locks still apply.`;

  const load = useCallback(async () => {
    try {
      const next = await api.getPeriodClose();
      setState(next);
      setAudit(next.canManage ? await api.getPeriodCloseAudit(auditRows) : []);
    } catch (e) {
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
        <CardTitle>{title || "Period close"}</CardTitle>
        <CardDescription>
          {state?.canManage
            ? <><span className={!reviewing ? "font-medium text-foreground" : undefined}>1. Configure</span> · <span className={reviewing ? "font-medium text-foreground" : undefined}>2. Review</span></>
            : "Documents dated on or before a close date cannot be created, changed, deleted, posted or unposted."}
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
                <h3 className="text-sm font-medium">Review {reopening ? "reopening" : "closure"}</h3>
                <p className="text-sm">{scopeLabel} · {date ? `Through ${showDate(date)}` : "Remove lock"}{!reopening && ` · ${hard ? "Hard close" : "Soft close"}`}</p>
                <p className="text-sm text-muted-foreground">{impact}</p>
                {reason.trim() && <p className="whitespace-pre-wrap break-words text-sm">{reason.trim()}</p>}
              </div>
            ) : (
              <>
                {reopening && <h3 className="text-sm font-medium">Reopen period</h3>}
                <div className="space-y-2">
                  <Label htmlFor={reopening ? undefined : `${id}-scope`}>Applies to</Label>
                  {reopening ? (
                    <p id={`${id}-scope`} className="text-sm">{scopeLabel}</p>
                  ) : (
                    <Select value={closeScope} onValueChange={(value) => {
                      setScope(value);
                      setHard(locks?.some((lock) => lock.scope === value && lock.state === "hard") ?? false);
                    }}>
                      <SelectTrigger id={`${id}-scope`} className="h-10 gap-2 pr-3 [&>svg]:shrink-0">
                        {/* The label is given, not read from the option: on a phone the options mount only once opened. */}
                        <SelectValue>{closeScope === customScopeOption ? "Other scope…" : scopeOptionLabel(closeScope)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {scopeOptions.map((value) => (
                          <SelectItem key={value} value={value}>{scopeOptionLabel(value)}</SelectItem>
                        ))}
                        <SelectItem value={customScopeOption}>Other scope…</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                  {!reopening && closeScope === customScopeOption && (
                    <div className="space-y-2">
                      <Label htmlFor={`${id}-custom`}>Scope key</Label>
                      <Input id={`${id}-custom`} placeholder="organization:…" value={customScope} onChange={(event) => setCustomScope(event.target.value)} />
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <Label id={`${id}-date-label`}>{reopening ? "New close date (optional)" : "Close through (inclusive)"}</Label>
                  <DatePicker value={date} onChange={setDate} aria-labelledby={`${id}-date-label`} />
                  {reopening && previousDate && (
                    <p className="text-sm text-muted-foreground">
                      Currently closed through {showDate(previousDate)}. Leave the date blank to remove this lock.
                      {currentLock?.state === "hard" && " Keep the same date to convert it to a soft close."}
                    </p>
                  )}
                  {!!date && !!previousDate && (reopening
                    ? date > previousDate || (date === previousDate && currentLock?.state !== "hard")
                    : date < previousDate) && (
                    <p className="text-sm text-destructive-text">
                      {reopening ? "Pick an earlier date or clear it." : "To move the close date back, use Reopen on the active lock."}
                    </p>
                  )}
                </div>
                {reopening ? (
                  <div className="space-y-2">
                    <Label htmlFor={`${id}-reason`}>Reason for reopening</Label>
                    <Textarea id={`${id}-reason`} required value={reason} onChange={(event) => setReason(event.target.value)} />
                  </div>
                ) : (
                  <details open className="group rounded-card border border-border">
                    <summary className={disclosureClassName}>
                      Lock type and note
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
                          <Label htmlFor={`${id}-hard`}>Hard close</Label>
                          <p id={`${id}-hard-help`} className="text-sm text-muted-foreground">
                            Blocks authorized adjustments and overrides until reopened.
                            {currentLock?.state === "hard" && " To switch this lock to soft, use Reopen."}
                          </p>
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor={`${id}-reason`}>Note (optional)</Label>
                        <Textarea id={`${id}-reason`} value={reason} onChange={(event) => setReason(event.target.value)} />
                      </div>
                    </div>
                  </details>
                )}
              </>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {reviewing && <Button type="button" variant="outline" tooltip={false} disabled={busy} onClick={() => setReviewing(false)}>Back</Button>}
              {reopening && <Button type="button" variant="outline" tooltip={false} disabled={busy} onClick={() => resetForm("close")}>Cancel</Button>}
              <Button type="submit" disabled={busy || !canReview} tooltip={false}>
                {reviewing
                  ? <>{reopening ? <LockOpen aria-hidden="true" /> : <Lock aria-hidden="true" />}{action}</>
                  : <>Review <ChevronRight aria-hidden="true" /></>}
              </Button>
            </div>
          </form>
        ) : null}

        <section className="overflow-hidden rounded-card border border-border" aria-labelledby={`${id}-locks`}>
          <h3 id={`${id}-locks`} className="border-b border-border px-3 py-2 text-sm font-medium">Active locks</h3>
          {locks?.length ? (
            <ul className="divide-y divide-border">
              {locks.map((lock) => (
                <li key={lock.scope} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <div className="min-w-0 break-words">
                    <p className="font-medium">{lock.label ?? labelScope(lock.scope)}</p>
                    <p className="text-muted-foreground">Through {lock.closedThrough && showDate(lock.closedThrough)}{lock.updatedBy && ` · ${lock.updatedBy}`}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={lock.state === "hard" ? "outline" : "secondary"}>{lock.state === "hard" ? "Hard close" : "Soft close"}</Badge>
                    {state?.canManage && (
                      <Button type="button" size="sm" variant="ghost" tooltip={false} disabled={busy}
                        onClick={() => {
                          resetForm("reopen", lock.scope);
                          document.getElementById(`${id}-form`)?.focus();
                        }}
                      >
                        Reopen<span className="sr-only"> {lock.label ?? labelScope(lock.scope)}</span>
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="px-3 py-2 text-sm text-muted-foreground">{state ? "No period is closed." : "Loading…"}</p>}
        </section>

        {state?.canManage && (
          <details className="group rounded-card border border-border">
            <summary className={disclosureClassName}>
              <History className="size-4 text-muted-foreground" aria-hidden="true" />
              Activity log
              <ChevronDown className={disclosureChevronClassName} aria-hidden="true" />
            </summary>
            <ul className="space-y-2 px-3 pb-3 pt-1 text-sm text-muted-foreground">
              {audit.map((entry) => <li key={entry.id}>{describe(entry)}</li>)}
              {!audit.length && <li>No recent changes.</li>}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}

function describe(entry: PeriodCloseAuditEntry): string {
  const at = formatTimestampDefault(entry.at) ?? entry.at;
  let line: string;
  if (entry.action === "OVERRIDE" || entry.action === "ADJUSTMENT") {
    line = `${entry.action === "OVERRIDE" ? "override" : "adjustment"}: ${(entry.operation ?? "change").toLowerCase()} ${entry.documentType ?? ""}`
      + (entry.documentDate ? ` dated ${entry.documentDate.slice(0, 10)}` : "")
      + ` (${entry.scope} closed through ${entry.closedThrough})`;
  } else if (entry.action === "CLOSE") {
    line = `${entry.hard ? "hard-closed" : "closed"} ${entry.scope} through ${entry.closedThrough}`;
  } else {
    line = `reopened ${entry.scope}${entry.closedThrough ? `, now closed through ${entry.closedThrough}` : " fully"} (was ${entry.previous})`;
  }
  return `${at} — ${line}${entry.actor ? ` by ${entry.actor}` : ""}${entry.reason ? `: ${entry.reason}` : ""}`;
}

function labelScope(scope: string): string {
  if (scope === "global") return "All documents";
  const [kind, ...parts] = scope.split(":");
  const name = parts.join(":");
  if (kind === "context") return name;
  if (kind === "register") return `Register · ${name}`;
  if (kind === "organization") return `Organization · ${name}`;
  return scope;
}
