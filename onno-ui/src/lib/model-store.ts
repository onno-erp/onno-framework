import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { modelEntities, type AppModel, type ModelEntity } from "./app-model";
import { entityNameKey, routeTarget } from "./entity-events";
import { queryClient } from "./query";
import { shellBackend } from "./shell-backend";

/**
 * The business model as the signed-in user sees it (`GET /api/ui/model`, or the app backend's
 * `model`), as server state in the shell's TanStack Query cache. The shell loads it once ({@link useModelLoader}); everything else
 * reads the current one with {@link useModel}.
 */
const CURRENT = ["onno-model"] as const;
const LOADED = ["onno-model", "loaded"] as const;

function fetchModel(): Promise<AppModel> {
  return shellBackend().model();
}

/** Loads the model for the signed-in user (the shell calls this once it is authenticated). */
export function useModelLoader(): AppModel | null {
  const { data } = useQuery({
    queryKey: LOADED, queryFn: fetchModel, staleTime: Infinity,
    // Nothing works without the model, so a failed load is tried again until it answers.
    refetchInterval: (query) => query.state.status === "error" ? 5_000 : false,
  }, queryClient);
  useEffect(() => {
    if (data) queryClient.setQueryData(CURRENT, data);
  }, [data]);
  return data ?? null;
}

/** The business model as the signed-in user sees it, or null until it loads. */
export function useModel(): AppModel | null {
  const { data } = useQuery({ queryKey: CURRENT, queryFn: () => modelOutsideReact() as AppModel, enabled: false, staleTime: Infinity }, queryClient);
  return data ?? null;
}

/**
 * The current model for code outside React — the `onno://` link builders and `openRecord`, called
 * from handlers. Components read {@link useModel}.
 */
export function modelOutsideReact(): AppModel | null {
  return queryClient.getQueryData<AppModel>(CURRENT) ?? null;
}

/** Replace the current model (tests, and the shell after it loads one). */
export function setModel(model: AppModel | null): void {
  if (model) queryClient.setQueryData(CURRENT, model);
  else queryClient.removeQueries({ queryKey: CURRENT });
}

/** Forget every loaded model (sign-out), so the next user loads their own. */
export function clearModel(): void {
  queryClient.removeQueries({ queryKey: CURRENT });
}

/** Find a model entity by route kind + name, its logical name or its route. */
export function findEntity(model: AppModel | null, ref: string, kind?: string): ModelEntity | undefined {
  if (!model) return undefined;
  const r = ref.replace(/^\//, "");
  const entities = modelEntities(model).filter((e) => !kind || e.kind === kind);
  const exact = entities.find((e) =>
    e.name === r || e.logicalName === ref || e.route === "/" + r || `${e.kind}/${e.name}` === r);
  if (exact) return exact;
  const route = routeTarget(r);
  if (kind && route && route.kind !== kind) return undefined;
  const targetKind = kind ?? route?.kind;
  const key = entityNameKey(route?.name ?? r);
  if (!key) return undefined;
  return entities.find((e) =>
    (!targetKind || e.kind === targetKind) &&
    (entityNameKey(e.name) === key || entityNameKey(e.logicalName) === key));
}
