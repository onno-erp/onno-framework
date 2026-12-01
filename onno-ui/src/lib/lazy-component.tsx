import { lazy, Suspense, type ComponentType } from "react";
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

/** Declare at module scope. The implementation is fetched only when this component first renders. */
export function lazyComponent<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
  label: string,
  loadingHeight = 160,
): ComponentType<P> {
  const Component = lazy(load);
  return function LazyComponent(props: P) {
    return (
      <ErrorBoundary label={label}>
        <Suspense fallback={<LoadingComponent height={loadingHeight} />}>
          <Component {...props} />
        </Suspense>
      </ErrorBoundary>
    );
  };
}
