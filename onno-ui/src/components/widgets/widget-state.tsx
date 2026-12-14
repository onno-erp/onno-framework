import { RotateCw } from "lucide-react";
import type { LoadStatus } from "../../lib/aggregate-data";
import { useMessages } from "../../providers/messages-provider";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";

/**
 * A placeholder bar for a figure or a chart that is still loading. Loading is never drawn as "0"
 * or "No data yet": those are answers, and the component has none yet.
 */
export function WidgetSkeleton({ className }: { className?: string }) {
  const t = useMessages();
  return (
    <div aria-busy="true" aria-label={t("loading.generic")}
      className={cn("animate-pulse rounded-field bg-muted motion-reduce:animate-none", className)} />
  );
}

/** A failed read, shown in the component's own space with a way to try again (no toast). */
export function WidgetError({ onRetry, className }: { onRetry?: () => void; className?: string }) {
  const t = useMessages();
  return (
    <div role="alert" className={cn("flex flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground", className)}>
      <span>{t("widget.loadError")}</span>
      {onRetry ? (
        <Button variant="ghost" size="toolbar" className="h-7 px-2" tooltip={false} onClick={onRetry}>
          <RotateCw /> {t("error.retry")}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The body of a data component by the state of its read: a skeleton while loading, the error with
 * retry when it failed, `empty` when it answered with nothing, else the children.
 */
export function WidgetBody({ status, retry, isEmpty, empty, className, children }: {
  status: LoadStatus;
  retry?: () => void;
  isEmpty?: boolean;
  /** The empty-state text (a real, loaded "nothing"). */
  empty?: React.ReactNode;
  /** Sizes the skeleton / error / empty box to the space the content takes. */
  className?: string;
  children: React.ReactNode;
}) {
  if (status === "loading") return <WidgetSkeleton className={className} />;
  if (status === "error") return <WidgetError onRetry={retry} className={className} />;
  if (isEmpty) return <div className={cn("flex items-center justify-center text-xs text-muted-foreground", className)}>{empty}</div>;
  return <>{children}</>;
}
