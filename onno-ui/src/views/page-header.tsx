import type { ReactNode } from "react";

/** The page header card: title, optional subtitle, optional controls on the right (`actions`). */
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header
      data-onno-page-header=""
      className="mb-1 flex w-full items-center gap-3 rounded-card border border-border bg-card px-4 py-3"
    >
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-2xl font-medium text-foreground">{title}</h1>
        {subtitle ? <p className="mt-0.5 text-[13px] text-muted-foreground">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
