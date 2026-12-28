import { useAppReadOnly } from "../../lib/read-only";
import { DATE_TIME } from "../../lib/format";
import type { Translate } from "../../lib/messages";
import { useFormatters } from "../../hooks/use-formatters";
import { useMessages } from "../../providers/messages-provider";
import { useRequestScope } from "../../hooks/use-request-scope";
import { openRoute } from "../../lib/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Clock3, Loader2, Search, UserRoundPlus } from "lucide-react";
import { toast } from "../ui/toast";
import { api } from "../../lib/api";
import { notifyError } from "../../lib/notify-error";
import type {
  ProcessWorkItem,
  ProcessWorkItemEvent,
  TaskAssigneeOption,
} from "../../lib/types";
import { useUiEvents } from "../../hooks/use-ui-events";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { HintIcon } from "../ui/hint-icon";
import { DialogShell } from "../ui/dialog-shell";
import { Input } from "../ui/input";
import { Segmented } from "../ui/segmented";
import { Textarea } from "../ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "../ui/avatar";
import { glassAvatar, initials, tint } from "../collaboration/presence-avatars";
import { toSnakeCase } from "../../lib/utils";
import { withBasePath } from "../../lib/base-path";
import { Boundary } from "../pages/boundary";

const humanize = (value: string) =>
  value
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/^\p{L}/u, (letter) => letter.toUpperCase());

type TaskFilter = "all" | "mine" | "available";

const singularize = (value: string) => {
  if (value.endsWith("ies")) return `${value.slice(0, -3)}y`;
  if (value.endsWith("s") && !value.endsWith("ss")) return value.slice(0, -1);
  return value;
};

const historyEventText = (event: ProcessWorkItemEvent, t: Translate) => {
  const actor = event.actor || t("task.someone");
  switch (event.type) {
    case "CREATED":
      return t("task.event.created");
    case "CLAIMED":
      return event.actor ? t("task.event.claimedBy", { actor }) : t("task.claimed");
    case "DELEGATED": {
      const { fromAssignee: from, toAssignee: to } = event;
      if (from && to) return t("task.event.delegatedBetween", { actor, from, to });
      if (from) return t("task.event.delegatedFrom", { actor, from });
      if (to) return t("task.event.delegatedTo", { actor, to });
      return t("task.event.delegated", { actor });
    }
    case "COMPLETED":
      return event.actor ? t("task.event.completedBy", { actor }) : t("task.event.completed");
    case "CANCELLED":
      return event.actor ? t("task.event.cancelledBy", { actor }) : t("task.event.cancelled");
  }
};

/** Props of {@link TaskInbox}. */
export interface TaskInboxProps {
  /** Heading of the inbox (default "My tasks"). */
  title?: string;
  /** Help text behind a `?` next to the title. */
  hint?: string;
}

/** The signed-in user's process work items (`GET /api/tasks`): claim, delegate, complete, history. */
export function TaskInbox({ title, hint }: TaskInboxProps) {
  const t = useMessages();
  return (
    <Boundary label={title || t("task.label")}>
      <TaskInboxBody title={title} hint={hint} />
    </Boundary>
  );
}

function TaskInboxBody({ title, hint }: TaskInboxProps) {
  const readOnly = useAppReadOnly();
  const t = useMessages();
  const { relativeTime, number } = useFormatters();
  const requests = useRequestScope("tasks");
  const activeHistory = useRef<string | null>(null);
  const historySequence = useRef(0);
  useEffect(() => () => { activeHistory.current = null; historySequence.current++; }, []);
  const [tasks, setTasks] = useState<ProcessWorkItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [delegating, setDelegating] = useState<ProcessWorkItem | null>(null);
  const [completing, setCompleting] = useState<{ task: ProcessWorkItem; outcome: string } | null>(null);
  const [historyTask, setHistoryTask] = useState<ProcessWorkItem | null>(null);
  const [historyEvents, setHistoryEvents] = useState<ProcessWorkItemEvent[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<TaskAssigneeOption[]>([]);

  const reload = useCallback(async () => {
    const current = requests.begin();
    setError(null); setLoadingMore(false);
    try {
      const page = await api.listProcessTasks();
      if (!current()) return;
      setTasks(page.rows);
      setNextCursor(page.nextCursor);
    } catch (failure) {
      if (current()) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (current()) setLoading(false);
    }
  }, [requests]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const current = requests.capture();
    setLoadingMore(true);
    try {
      const page = await api.listProcessTasks(nextCursor);
      if (!current()) return;
      setTasks(previous => {
        const have = new Set(previous.map(row => row.id));
        return [...previous, ...page.rows.filter(row => !have.has(row.id))];
      });
      setNextCursor(page.nextCursor);
    } catch (failure) { if (current()) notifyError(failure); }
    finally { if (current()) setLoadingMore(false); }
  };

  const loadMoreHistory = async () => {
    if (!historyTask || !historyCursor || historyLoading) return;
    const id = historyTask.id, sequence = historySequence.current;
    const current = () => activeHistory.current === id && historySequence.current === sequence;
    setHistoryLoading(true);
    try {
      const page = await api.getProcessTaskHistory(id, historyCursor);
      if (!current()) return;
      setHistoryEvents(previous => [...previous, ...page.rows]);
      setHistoryCursor(page.nextCursor);
    } catch (failure) { if (current()) notifyError(failure); }
    finally { if (current()) setHistoryLoading(false); }
  };

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    let current = true;
    void api.searchTaskAssignees("").then((result) => {
      if (current) setPeople(result);
    }).catch(() => {
      if (current) setPeople([]);
    });
    return () => {
      current = false;
    };
  }, []);

  useUiEvents(() => void reload(), { types: ["tasks-changed"], resync: true });

  const claim = async (task: ProcessWorkItem) => {
    setBusy(task.id);
    try {
      await api.claimProcessTask(task.id);
      toast.success(t("task.claimed"));
      await reload();
    } catch (failure) {
      notifyError(failure, { fallback: t("task.claimFailed") });
      await reload();
    } finally {
      setBusy(null);
    }
  };

  const complete = async (task: ProcessWorkItem, outcome: string) => {
    setBusy(task.id);
    try {
      await api.completeProcessTask(task.id, outcome);
      toast.success(t("task.completed", { outcome: humanize(outcome) }));
      setCompleting(null);
      await reload();
    } catch (failure) {
      notifyError(failure, { fallback: t("task.completeFailed") });
      setCompleting(null);
      await reload();
    } finally {
      setBusy(null);
    }
  };

  const openHistory = async (task: ProcessWorkItem) => {
    activeHistory.current = task.id;
    const sequence = ++historySequence.current;
    const current = () => activeHistory.current === task.id && historySequence.current === sequence;
    setHistoryTask(task); setHistoryCursor(null);
    setHistoryEvents([]);
    setHistoryLoading(true);
    try {
      const page = await api.getProcessTaskHistory(task.id);
      if (!current()) return;
      setHistoryEvents(page.rows);
      setHistoryCursor(page.nextCursor);
    } catch (failure) {
      if (current()) {
        notifyError(failure, { fallback: t("task.historyFailed") });
        setHistoryTask(null);
      }
    } finally {
      if (current()) setHistoryLoading(false);
    }
  };

  const counts = useMemo(() => ({
    all: tasks.length,
    mine: tasks.filter((task) => task.status === "CLAIMED").length,
    available: tasks.filter((task) => task.status === "OPEN").length,
  }), [tasks]);

  const visibleTasks = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return tasks.filter((task) => {
      if (filter === "mine" && task.status !== "CLAIMED") return false;
      if (filter === "available" && task.status !== "OPEN") return false;
      if (!needle) return true;
      return [
        task.title,
        task.definitionKey,
        task.stepKey,
        task.assignee,
        task.subject?.label,
        task.subject?.entityName,
      ].some((value) => value?.toLowerCase().includes(needle));
    });
  }, [filter, query, tasks]);

  const peopleById = useMemo(
    () => new Map(people.map((person) => [person.actorId, person])),
    [people],
  );

  return (
    <div className="pointer-events-auto w-full">
      <div className="mb-3 flex flex-wrap items-center gap-2 overflow-hidden rounded-card border border-border/70 bg-card px-2.5 py-2">
        <div className="mr-1 flex min-w-0 shrink-0 items-center gap-2">
          <h1 className="max-w-40 truncate whitespace-nowrap text-base font-medium text-foreground">
            {title || t("task.title")}
          </h1>
          {hint ? <HintIcon text={hint} /> : null}
        </div>
        <Segmented
          className="order-3 sm:order-none"
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: t("task.filterAll", { count: number(counts.all, { format: "integer" }) }) },
            { value: "mine", label: t("task.filterMine", { count: number(counts.mine, { format: "integer" }) }) },
            { value: "available", label: t("task.filterAvailable", { count: number(counts.available, { format: "integer" }) }) },
          ]}
        />
        <div className="relative order-2 ml-auto w-full sm:order-none sm:w-56">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={t("task.search")}
            className="h-8 pl-8 text-xs"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("task.search")}
          />
        </div>
      </div>
      <div className="overflow-hidden rounded-field border border-border bg-card">
        {loading ? (
          <div className="flex items-center gap-2 px-3 py-5 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> {t("task.loading")}
          </div>
        ) : error ? (
          <div className="flex items-center justify-between gap-3 px-3 py-3">
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" size="sm" tooltip={t("task.retryHint")} onClick={() => void reload()}>{t("task.retry")}</Button>
          </div>
        ) : tasks.length === 0 ? (
          <div className="flex items-center gap-2 px-3 py-5 text-sm text-muted-foreground">
            <CheckCircle2 className="size-4" /> {t("task.empty")}
          </div>
        ) : (
          <>
            {visibleTasks.length === 0 ? (
              <div className="px-3 py-8 text-center text-sm text-muted-foreground">
                {t("task.noMatches")}
              </div>
            ) : (
              <div>
                {visibleTasks.map((task, index) => {
                  const age = relativeTime(task.status === "CLAIMED" ? task.claimedAt : task.createdAt);
                  const subjectLabel = task.subject?.label
                    || humanize(singularize(task.subject?.entityName || ""));
                  const assignee = task.assigneeId
                    ? peopleById.get(task.assigneeId)
                    : undefined;
                  return (
                    <div
                      key={task.id}
                      className={`p-3 ${index ? "border-t border-border" : ""}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-foreground">{task.title}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {humanize(task.definitionKey)} · {humanize(task.stepKey)}
                            {age ? ` · ${t(task.status === "CLAIMED" ? "task.claimedAge" : "task.createdAge", { age })}` : ""}
                          </div>
                        </div>
                        <Badge variant={task.status === "CLAIMED" ? "secondary" : "outline"}>
                          {t(task.status === "CLAIMED" ? "task.mine" : "task.available")}
                        </Badge>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          {task.subject ? (
                            <a
                              className="font-medium text-primary hover:underline"
                              href={withBasePath(
                                `/${task.subject.kind}/${toSnakeCase(task.subject.entityName)}/${task.subject.id}`,
                              )}
                              onClick={(event) => {
                                if (
                                  event.button !== 0
                                  || event.metaKey
                                  || event.ctrlKey
                                  || event.shiftKey
                                  || event.altKey
                                ) {
                                  return;
                                }
                                event.preventDefault();
                                openRoute(`onno://${task.subject!.kind}/${
                                    toSnakeCase(task.subject!.entityName)
                                  }/${task.subject!.id}`);
                              }}
                            >
                              {t("task.openSubject", { name: subjectLabel })}
                            </a>
                          ) : null}
                          {task.assignee ? (
                            <span className="flex items-center gap-1 text-muted-foreground">
                              <PersonAvatar
                                person={assignee}
                                id={task.assigneeId}
                                display={task.assignee}
                                size="size-5"
                              />
                              {task.assignee}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {readOnly ? null : task.status === "OPEN" ? (
                            <Button
                              className="h-8"
                              size="sm"
                              tooltip={t("task.claimHint")}
                              onClick={() => void claim(task)}
                              disabled={busy === task.id}
                            >
                              {busy === task.id ? <Loader2 className="animate-spin" /> : null}
                              {t("task.claim")}
                            </Button>
                          ) : (
                            <>
                              {task.outcomes.map((outcome) => (
                                <Button
                                  className="h-8"
                                  key={outcome}
                                  size="sm"
                                  variant="outline"
                                  tooltip={t("task.completeHint", { outcome: humanize(outcome) })}
                                  onClick={() => setCompleting({ task, outcome })}
                                  disabled={busy === task.id}
                                >
                                  {humanize(outcome)}
                                </Button>
                              ))}
                              <Button
                                className="h-8"
                                size="sm"
                                variant="outline"
                                tooltip={t("task.delegateHint")}
                                onClick={() => setDelegating(task)}
                                disabled={busy === task.id}
                              >
                                <UserRoundPlus /> {t("task.delegate")}
                              </Button>
                            </>
                          )}
                          <Button
                            className="h-8"
                            size="sm"
                            variant="ghost"
                            tooltip={t("task.historyHint")}
                            onClick={() => void openHistory(task)}
                          >
                            <Clock3 /> {t("task.history")}
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
      {nextCursor && <Button variant="outline" size="sm" disabled={loadingMore} tooltip={false}
        onClick={() => void loadMore()}>{t("task.loadMore")}</Button>}

      {completing ? (
        <ConfirmOutcomeDialog
          task={completing.task}
          outcome={completing.outcome}
          submitting={busy === completing.task.id}
          onClose={() => setCompleting(null)}
          onConfirm={() => void complete(completing.task, completing.outcome)}
        />
      ) : null}
      {historyTask ? (
        <TaskHistoryDialog
          task={historyTask}
          events={historyEvents}
          hasMore={historyCursor !== null}
          onLoadMore={() => void loadMoreHistory()}
          loading={historyLoading}
          peopleById={peopleById}
          onClose={() => { activeHistory.current = null; historySequence.current++; setHistoryTask(null); }}
        />
      ) : null}
      {delegating ? (
        <DelegateTaskDialog
          task={delegating}
          onClose={() => setDelegating(null)}
          onDelegated={async () => {
            setDelegating(null);
            await reload();
          }}
        />
      ) : null}
    </div>
  );
}

function ConfirmOutcomeDialog({
  task,
  outcome,
  submitting,
  onClose,
  onConfirm,
}: {
  task: ProcessWorkItem;
  outcome: string;
  submitting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const t = useMessages();
  return (
    <DialogShell
      role="alertdialog"
      size="sm"
      tone="warning"
      title={t("task.confirmTitle", { outcome: humanize(outcome) })}
      description={task.title}
      onOpenChange={(open) => { if (!open && !submitting) onClose(); }}
      dismissable={!submitting}
      footer={
        <>
          <Button variant="outline" tooltip={false} onClick={onClose} disabled={submitting}>{t("action.cancel")}</Button>
          <Button tooltip={t("task.confirmHint")} onClick={onConfirm} disabled={submitting}>
            {submitting ? <Loader2 className="animate-spin" /> : null}
            {t("task.confirm", { outcome: humanize(outcome) })}
          </Button>
        </>
      }
    >
      <p className="text-sm text-muted-foreground">
        {t("task.confirmDetails")}
      </p>
    </DialogShell>
  );
}

function TaskHistoryDialog({
  task,
  events,
  hasMore,
  onLoadMore,
  loading,
  peopleById,
  onClose,
}: {
  task: ProcessWorkItem;
  events: ProcessWorkItemEvent[];
  hasMore: boolean;
  onLoadMore: () => void;
  loading: boolean;
  peopleById: Map<string, TaskAssigneeOption>;
  onClose: () => void;
}) {
  const t = useMessages();
  const { date, relativeTime } = useFormatters();
  return (
    <DialogShell
      size="sm"
      title={t("task.historyTitle")}
      description={task.title}
      onOpenChange={(open) => { if (!open) onClose(); }}
      footer={<>{hasMore && <Button variant="outline" tooltip={false} disabled={loading} onClick={onLoadMore}>{t("task.historyMore")}</Button>}
        <Button variant="outline" tooltip={false} onClick={onClose}>{t("action.close")}</Button></>}
    >
      {loading ? (
        <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> {t("task.historyLoading")}
        </div>
      ) : events.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">{t("task.historyEmpty")}</p>
      ) : (
        <ol className="space-y-2">
          {events.map((event) => (
            <li key={event.id} className="flex gap-2 rounded-field border border-border px-3 py-2">
              <PersonAvatar
                person={event.actorId ? peopleById.get(event.actorId) : undefined}
                id={event.actorId}
                display={event.actor || t("task.system")}
                size="size-7"
              />
              <div className="min-w-0">
                <div className="text-sm text-foreground">{historyEventText(event, t)}</div>
                <div
                  className="mt-0.5 text-xs text-muted-foreground"
                  title={date(event.occurredAt, DATE_TIME) || undefined}
                >
                  {relativeTime(event.occurredAt)}
                  {event.reason ? ` · ${event.reason}` : ""}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </DialogShell>
  );
}

function DelegateTaskDialog({
  task,
  onClose,
  onDelegated,
}: {
  task: ProcessWorkItem;
  onClose: () => void;
  onDelegated: () => Promise<void>;
}) {
  const t = useMessages();
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<TaskAssigneeOption[]>([]);
  const [target, setTarget] = useState<TaskAssigneeOption | null>(null);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      void api.searchTaskAssignees(query).then((result) => {
        if (current) setOptions(result.filter((option) => option.actorId !== task.assigneeId));
      }).catch(() => {
        if (current) setOptions([]);
      });
    }, 150);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query, task.assigneeId]);

  const submit = async () => {
    if (!target || !reason.trim()) return;
    setSubmitting(true);
    try {
      await api.delegateProcessTask(task.id, target.actorId, reason.trim());
      toast.success(t("task.delegated", { name: target.display }));
      await onDelegated();
    } catch (failure) {
      notifyError(failure, { fallback: t("task.delegateFailed") });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DialogShell
      title={t("task.delegateTitle")}
      description={task.title}
      onOpenChange={(open) => { if (!open && !submitting) onClose(); }}
      dismissable={!submitting}
      footer={
        <>
          <Button variant="outline" tooltip={false} onClick={onClose} disabled={submitting}>{t("action.cancel")}</Button>
          <Button
            tooltip={t(!target ? "task.delegateChoose" : !reason.trim() ? "task.delegateReason" : "task.delegateConfirm")}
            onClick={() => void submit()} disabled={!target || !reason.trim() || submitting}>
            {submitting ? <Loader2 className="animate-spin" /> : <UserRoundPlus />}
            {t("task.delegate")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <label htmlFor="task-assignee-search" className="text-sm font-medium">{t("task.employee")}</label>
          <Input
            id="task-assignee-search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setTarget(null);
            }}
            placeholder={t("task.employeeSearch")}
          />
          <div className="max-h-44 space-y-1 overflow-y-auto">
            {options.map((option) => (
              <button
                key={option.actorId}
                type="button"
                className={`w-full rounded-field border px-3 py-2 text-left text-sm ${
                  target?.actorId === option.actorId
                    ? "border-primary bg-primary/10"
                    : "border-border hover:bg-muted"
                }`}
                onClick={() => {
                  setTarget(option);
                  setQuery(option.display);
                }}
              >
                <span className="flex items-center gap-2">
                  <PersonAvatar
                    person={option}
                    id={option.actorId}
                    display={option.display}
                    size="size-8"
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{option.display}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {option.username}
                    </span>
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-2">
          <label htmlFor="task-delegation-reason" className="text-sm font-medium">{t("task.reason")}</label>
          <Textarea
            id="task-delegation-reason"
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t("task.reasonPlaceholder")}
          />
        </div>
      </div>
    </DialogShell>
  );
}

function PersonAvatar({
  person,
  id,
  display,
  size,
}: {
  person?: TaskAssigneeOption;
  id?: string | null;
  display: string;
  size: string;
}) {
  const seed = id || person?.actorId || display;
  return (
    <Avatar className={`${size} border border-border`}>
      <AvatarImage
        src={person?.avatarUrl || glassAvatar(seed)}
        alt={display}
      />
      <AvatarFallback
        className="text-white"
        style={{ backgroundColor: tint(seed) }}
      >
        {initials(display)}
      </AvatarFallback>
    </Avatar>
  );
}
