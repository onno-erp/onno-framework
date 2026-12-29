import { isHidden } from "./hidden-record";
import { QueryClient, useMutation, useQuery, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { allRegisterRows, api } from "./api";
import { subscribeUiEvents } from "./ui-event-bus";
import { findEntity, modelOutsideReact, useModel } from "./model-store";
import { modelEntities, type ModelEntity } from "./app-model";
import { changesKey, entityNameKey, entityTarget, routeTarget, ENTITY_DEBOUNCE_MS, type ChangeIds, type EntityChange } from "./entity-events";
import type { EntityRecord } from "./types";
import type { CommandInputs, CommandResult } from "./types";
import type { AggregateBuckets } from "./aggregate-data";
import { aggregateParams, type GroupSpec, type MeasureSpec, type WhereClause } from "./measure";

/**
 * The app's server state: one TanStack Query client shared by the shell and every app component
 * (the `@onno/ui/vite` preset dedupes `@tanstack/react-query`, like React, so an app shares this instance). Entity data is
 * keyed `["onno", logicalName, …]`; the server's live event stream invalidates exactly the entity
 * that changed, so every query over it refetches — no polling, no manual reloads.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Live updates arrive over SSE, so data stays fresh until an event says otherwise.
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

/** Query keys for entity data. `entityKey(name)` prefixes all of them (what an event invalidates). */
export const queryKeys = {
  entity: (logicalName: string) => ["onno", logicalName] as const,
  records: (logicalName: string, where?: WhereClause, page?: { sort?: string; limit?: number }) =>
    ["onno", logicalName, "records", where ?? null, page?.sort ?? null, page?.limit ?? null] as const,
  record: (logicalName: string, id: string) => ["onno", logicalName, "record", id] as const,
  aggregate: (logicalName: string, params: Record<string, string>) => ["onno", logicalName, "aggregate", params] as const,
};

const IN_PLACE = new Set(["updated", "posted", "unposted", "changed"]);

function signal(key: readonly unknown[], ids: ChangeIds, live?: AbortSignal): void {
  queryClient.setQueryData<EntityChange>(key, prev => ({ seq: (prev?.seq ?? 0) + 1, ids, live }));
}

/** Resolve the query prefix without changing the route used by the caller or the public query keys. */
function resolveEntity(name: string, kind?: ModelEntity["kind"]) {
  const model = modelOutsideReact();
  const key = entityNameKey(name);
  const matches = model ? modelEntities(model).filter(e =>
    entityNameKey(e.name) === key || entityNameKey(e.logicalName) === key) : [];
  const candidates = kind ? matches.filter(e => e.kind === kind) : matches;
  // Different kinds can share a normalized spelling. Prefer the actual logical name or route.
  return candidates.find(e => e.logicalName === name)
    ?? candidates.find(e => e.name === name)
    ?? candidates[0]
    // An embedded view may be missing from the model. Never invalidate another kind's prefix.
    ?? { kind, name, logicalName: matches.length ? undefined : name };
}

/** A local command or mutation refreshes immediately, through the same cache as live changes. */
export function invalidateEntity(entity: string | ModelEntity, ids?: readonly string[]): void {
  const route = typeof entity === "string" ? routeTarget(entity) : null;
  const { kind, name, logicalName } = typeof entity === "string"
    ? resolveEntity(route?.name ?? entity, route?.kind)
    : entity;
  const changed = ids?.length ? ids : null;
  if (kind) {
    signal(changesKey(kind, name), changed);
  } else {
    // Embedded lists can be absent from the model. A bare name then has no known kind.
    const key = entityNameKey(name);
    for (const q of queryClient.getQueryCache().findAll({ queryKey: ["onno-changes"] })) {
      if (q.queryKey[2] === key) signal(q.queryKey, changed);
    }
  }
  if (logicalName) void queryClient.invalidateQueries({ queryKey: queryKeys.entity(logicalName) });
}

let invalidationStarted = false;

// A view can mount with an older server snapshot while its entity's refetch is pending.
// Retain the matching ids only for that window, including across collection changes.
type Pending = { ids: Set<string>; collection: boolean; at: number; timer: number; live: AbortSignal };
const pending = new Map<string, Pending>();

export function pendingEntityChange(kind: ModelEntity["kind"], name: string) {
  return pending.get(`${kind}/${entityNameKey(name)}`);
}

/**
 * One bus subscription for all entity data. Signal the change immediately so each mounted
 * view can batch its own matching ids. Query refetches batch independently, never serially.
 */
export function startQueryInvalidation(): () => void {
  if (invalidationStarted) return () => {};
  invalidationStarted = true;
  const session = new AbortController();
  const schedule = (kind: ModelEntity["kind"], name: string, logicalName: string | undefined, ids: ChangeIds) => {
    const key = `${kind}/${entityNameKey(name)}`;
    const batch = pending.get(key) ?? { ids: new Set<string>(), collection: false, at: 0, timer: 0, live: session.signal };
    if (ids) for (const id of ids) batch.ids.add(id);
    else batch.collection = true;
    batch.at = Date.now();
    window.clearTimeout(batch.timer);
    batch.timer = window.setTimeout(() => {
      pending.delete(key);
      if (logicalName) void queryClient.invalidateQueries({ queryKey: logicalName === "*" ? ["onno"] : queryKeys.entity(logicalName) });
    }, ENTITY_DEBOUNCE_MS);
    pending.set(key, batch);
    if (name !== "*") signal(changesKey(kind, name), ids, session.signal);
  };

  const off = subscribeUiEvents(event => {
    if (event.type === "resync") {
      // Which records changed while the connection was down is unknown: every view loads again.
      for (const q of queryClient.getQueryCache().findAll({ queryKey: ["onno-changes"] })) signal(q.queryKey, null, session.signal);
      void queryClient.invalidateQueries({ queryKey: ["onno"] });
      return;
    }
    const target = entityTarget(event);
    if (!target) return;
    if (target.name === "*") {
      // Posting supplies the document id, never a register row id.
      if (target.kind !== "registers") return;
      const model = modelOutsideReact();
      const registers = new Map<string, string>();
      if (model) {
        for (const e of modelEntities(model)) if (e.kind === target.kind) registers.set(entityNameKey(e.name), e.logicalName);
      }
      // Include embedded register lists even when absent from the model.
      for (const q of queryClient.getQueryCache().findAll({ queryKey: ["onno-changes", target.kind] })) {
        const key = String(q.queryKey[2]);
        if (!registers.has(key)) schedule(target.kind, key, undefined, null);
      }
      for (const [name, logicalName] of registers) schedule(target.kind, name, logicalName, null);
      // Until the model loads the query cache can't identify register queries.
      if (!model) schedule(target.kind, "*", "*", null);
      return;
    }
    const { name, logicalName } = resolveEntity(target.name, target.kind);
    const ids = event.id && IN_PLACE.has(event.type) ? [event.id] : null;
    schedule(target.kind, name, logicalName, ids);
  });
  return () => {
    invalidationStarted = false;
    session.abort();
    for (const batch of pending.values()) window.clearTimeout(batch.timer);
    pending.clear();
    off();
  };
}

type EntityQuery<T> = UseQueryResult<T> & { entity: ModelEntity | null };

/**
 * An entity's records, live: those `where` selects, in `sort` order (a field name, `-` prefix for
 * descending; default the server's), at most `limit` (default and cap 500).
 *
 *   const { data: orders = [], isPending } = useRecords("Orders", { where: { open: true }, sort: "-date", limit: 20 });
 */
export function useRecords(
  entity: string,
  options: { where?: WhereClause; sort?: string; limit?: number } = {},
): EntityQuery<EntityRecord[]> {
  const e = findEntity(useModel(), entity);
  const where = options.where && Object.keys(options.where).length ? options.where : undefined;
  const page = { sort: options.sort, limit: options.limit };
  const result = useQuery({
    queryKey: queryKeys.records(e?.logicalName ?? entity, where, page),
    enabled: !!e && e.kind !== "registers",
    queryFn: () =>
      e!.kind === "documents"
        ? api.listDocuments(e!.name, undefined, undefined, where, page)
        : api.listCatalog(e!.name, where, page),
  });
  return Object.assign(result, { entity: e ?? null });
}

/** One record by id, live. */
export function useRecord(entity: string, id: string | null | undefined): EntityQuery<EntityRecord> {
  const e = findEntity(useModel(), entity);
  const result = useQuery({
    queryKey: queryKeys.record(e?.logicalName ?? entity, id ?? ""),
    enabled: !!e && !!id && e.kind !== "registers",
    queryFn: () => (e!.kind === "documents" ? api.getDocument(e!.name, id!) : api.getCatalogItem(e!.name, id!)),
  });
  return Object.assign(result, { entity: e ?? null });
}

/**
 * A number (or one per group) over an entity's records, live — what the charts and stats read.
 *
 *   const { data } = useAggregate(sum("Orders", "total", { posted: true }), { date: "week" });
 *   data?.buckets.map((b) => [b.label, b.value]);
 */
export function useAggregate(measure: MeasureSpec, by?: GroupSpec): EntityQuery<AggregateBuckets> {
  const e = findEntity(useModel(), measure.entity);
  const params = aggregateParams(measure, by);
  const result = useQuery({
    queryKey: queryKeys.aggregate(e?.logicalName ?? measure.entity, params),
    enabled: !!e,
    queryFn: () => api.aggregate(e!.kind, e!.name, params),
  });
  return Object.assign(result, { entity: e ?? null });
}

// ---- registers -------------------------------------------------------------------------------------

/** A register's balances — current, or `asOf` an ISO date(-time) — the rows `where` selects, live. */
export function useBalance(register: string, options: { where?: WhereClause; asOf?: string } = {}): EntityQuery<EntityRecord[]> {
  const e = findEntity(useModel(), register, "registers");
  const result = useQuery({
    queryKey: [...queryKeys.entity(e?.logicalName ?? register), "balance", options.where ?? null, options.asOf ?? null],
    enabled: !!e,
    queryFn: () => allRegisterRows((page) => api.getBalance(e!.name, { ...options, ...page })),
  });
  return Object.assign(result, { entity: e ?? null });
}

/** A register's turnover between two ISO dates over the movements `where` selects, live. */
export function useTurnover(register: string, options: { from: string; to: string; where?: WhereClause }): EntityQuery<EntityRecord[]> {
  const e = findEntity(useModel(), register, "registers");
  const result = useQuery({
    queryKey: [...queryKeys.entity(e?.logicalName ?? register), "turnover", options.from, options.to, options.where ?? null],
    enabled: !!e,
    queryFn: () => allRegisterRows((page) => api.getTurnover(e!.name, { ...options, ...page })),
  });
  return Object.assign(result, { entity: e ?? null });
}

/** A register's movements (newest first), optionally between two ISO dates and narrowed by `where`, live. */
export function useMovements(register: string, options: { from?: string; to?: string; where?: WhereClause } = {}): EntityQuery<EntityRecord[]> {
  const e = findEntity(useModel(), register, "registers");
  const result = useQuery({
    queryKey: [...queryKeys.entity(e?.logicalName ?? register), "movements", options.from ?? null, options.to ?? null, options.where ?? null],
    enabled: !!e,
    queryFn: () => allRegisterRows((page) => api.getMovements(e!.name, { ...options, ...page })),
  });
  return Object.assign(result, { entity: e ?? null });
}

// ---- information registers and settings ------------------------------------------------------------

/**
 * An information register's slice of last values — per dimension tuple, the record in force `at`
 * an ISO date-time (default now) — narrowed by `where`. `register` is its logical name.
 *
 *   const { data: rates = [] } = useInformationRegister("Exchange Rates", { where: { currency: "EUR" } });
 */
export function useInformationRegister(register: string, options: { where?: WhereClause; at?: string } = {}): UseQueryResult<EntityRecord[]> {
  const model = useModel();
  const known = !!model?.informationRegisters.some((r) => r.logicalName === register);
  return useQuery({
    queryKey: ["onno", register, "slice-last", options.where ?? null, options.at ?? null],
    enabled: known,
    queryFn: () => api.getInformationSlice(register, options),
  });
}

/** The settings query: every `@Constant` with its value (`settings.edit` only, like the endpoint). */
export const settingsKey = ["onno", "settings"] as const;

/** One `@Constant`'s value, live across `Setting` editors and `useSetConstant`. */
export function useConstant(name: string): UseQueryResult<unknown> {
  const model = useModel();
  return useQuery({
    queryKey: settingsKey,
    enabled: !!model?.constants.some((c) => c.name === name),
    queryFn: () => api.getSettings(),
    select: (all) => all.find((s) => s.name === name)?.value,
  });
}

/** Set `@Constant` values by name: `set.mutate({ "Store Name": "Books & Co" })`. */
export function useSetConstants(): UseMutationResult<void, Error, Record<string, unknown>> {
  return useMutation({
    mutationFn: (values) => api.saveSettings(values),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: settingsKey }),
  });
}

// ---- writes ----------------------------------------------------------------------------------------

type Mutation<V, R> = UseMutationResult<R, Error, V> & { entity: ModelEntity | null };

/**
 * Every write goes through the same server path as the default forms (lifecycle hooks, rules,
 * access checks) and invalidates the entity's queries on success, so every view of it refreshes.
 */
function useEntityMutation<V, R>(entity: string, run: (e: ModelEntity, vars: V) => Promise<R>): Mutation<V, R> {
  const e = findEntity(useModel(), entity);
  const result = useMutation<R, Error, V>({
    mutationFn: (vars) => {
      if (!e) throw new Error(`Unknown or unreadable entity: ${entity}`);
      return run(e, vars);
    },
    onSuccess: () => {
      if (e) invalidateEntity(e);
    },
  });
  return Object.assign(result, { entity: e ?? null });
}

/** Create a record: `create.mutate({ customer, items: [...] })`. Resolves to the saved record. */
export function useCreateRecord(entity: string): Mutation<EntityRecord, EntityRecord> {
  return useEntityMutation(entity, (e, values) =>
    e.kind === "documents" ? api.createDocument(e.name, values) : api.createCatalogItem(e.name, values));
}

/** Partially update a record: `update.mutate({ id, values: { status } })` — omitted fields keep their value. */
export function useUpdateRecord(entity: string): Mutation<{ id: string; values: EntityRecord }, EntityRecord> {
  return useEntityMutation(entity, (e, { id, values }) =>
    e.kind === "documents" ? api.updateDocument(e.name, id, values) : api.updateCatalogItem(e.name, id, values));
}

/** Delete (soft-delete) a record by id. */
export function useDeleteRecord(entity: string): Mutation<string, void> {
  return useEntityMutation(entity, (e, id) =>
    e.kind === "documents" ? api.deleteDocument(e.name, id) : api.deleteCatalogItem(e.name, id));
}

const visible = (answer: EntityRecord): EntityRecord | undefined => (isHidden(answer) ? undefined : answer);

/**
 * Post a document (or repost a posted one): writes its register movements. Resolves to the document, or to
 * undefined when posting took it out of the user's sight.
 */
export function usePostDocument(entity: string): Mutation<string, EntityRecord | undefined> {
  return useEntityMutation(entity, async (e, id) => visible(await api.postDocument(e.name, id)));
}

/** Unpost a document: reverses its register movements. Resolves like {@link usePostDocument}. */
export function useUnpostDocument(entity: string): Mutation<string, EntityRecord | undefined> {
  return useEntityMutation(entity, async (e, id) => visible(await api.unpostDocument(e.name, id)));
}

/**
 * Run one of the entity's commands (a `Commands` bean's) by key — a record command with the
 * record's `id`, a collection command without — with the inputs it declares. Resolves to the
 * command's result ({ refresh, feedback }); a rejection (HTTP 422) rejects with its feedback.
 */
export function useCommand(entity: string, key: string): Mutation<{ id?: string; inputs?: CommandInputs } | void, CommandResult> {
  return useEntityMutation(entity, (e, vars) =>
    api.runCommand(e.kind, e.name, key, vars ? vars.id : undefined, vars ? vars.inputs : undefined));
}
