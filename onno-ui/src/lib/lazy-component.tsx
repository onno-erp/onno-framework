import { lazy, Suspense, useState, type ComponentType } from "react";
import { ErrorBoundary } from "./error-boundary";
import { useMessages } from "../providers/messages-provider";

function LoadingComponent({ height }: { height: number }) {
  const t = useMessages();
  return (
    <div role="status" aria-busy="true" className="flex w-full items-center justify-center rounded-panel bg-muted/30 text-sm text-muted-foreground" style={{ minHeight: height }}>
      {t("loading.generic")}
    </div>
  );
}

function LoadingError({ error, label, onRetry }: { error: Error; label: string; onRetry: () => void }) {
  const t = useMessages();
  return (
    <div role="alert" className="rounded-panel border border-dashed border-border p-4 text-xs text-muted-foreground">
      <p className="font-medium text-foreground">{label}: {t("error.generic.title")}</p>
      <p className="mt-1"><code>{error.message || String(error)}</code></p>
      <button type="button" className="mt-3 rounded-control border border-border px-3 py-2 text-foreground hover:bg-muted" onClick={onRetry}>
        {t("error.retry")}
      </button>
    </div>
  );
}

/** Declare at module scope. Successful loads are reused; retry replaces React.lazy's cached error. */
export function lazyComponent<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
  label: string,
  loadingHeight = 160,
): ComponentType<P> {
  let cached = lazy(load);
  return function LazyComponent(props: P) {
    const [attempt, setAttempt] = useState(() => ({ Component: cached, version: 0 }));
    const { Component } = attempt;
    const retry = () => {
      const next = lazy(load);
      cached = next;
      setAttempt((previous) => ({ Component: next, version: previous.version + 1 }));
    };
    return (
      <ErrorBoundary key={attempt.version} label={label} renderError={(error) => <LoadingError error={error} label={label} onRetry={retry} />}>
        <Suspense fallback={<LoadingComponent height={loadingHeight} />}>
          <Component {...props} />
        </Suspense>
      </ErrorBoundary>
    );
  };
}
