import type { ReactNode } from "react";
import { useTabTitle } from "../lib/tab-titles";
import { cn } from "../lib/utils";

/** The page header (its title also names the page's workspace tab): title, optional subtitle, optional controls on the right (`actions`). */
export function PageHeader({ title, subtitle, status, actions, tabs }: {
  title: string;
  subtitle?: ReactNode;
  /** The record's state, beside the title: a `Badge`. */
  status?: ReactNode;
  actions?: ReactNode;
  /** The page's `Tabs`, on the line under the header. */
  tabs?: ReactNode;
}) {
  useTabTitle(title);
  return (
    <div className={cn("flex w-full flex-col gap-3", tabs ? "mb-1" : "mb-2")}>
      <header className="flex w-full flex-wrap items-center gap-x-4 gap-y-3 pt-1">
        {/* The phone's back button mounts beside the title, so actions keep the full width below. */}
        <div data-onno-page-header="" className="min-w-[min(100%,16rem)] flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="min-w-0 text-2xl font-medium text-foreground md:truncate">{title}</h1>
            {status}
          </div>
          {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      {tabs}
    </div>
  );
}
