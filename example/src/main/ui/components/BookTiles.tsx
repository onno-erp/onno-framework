import { Badge, formatMoney, type ListRendererProps } from "@onno/ui";
import { BookCover } from "./BookCover";

/**
 * The Books "Shelf" view: entities/books.ts passes this component as the list's custom view
 * (`custom: { component: BookTiles, label: "Shelf" }`), which puts a Table ⇄ Shelf toggle in the
 * toolbar. It renders the *same* rows — searched, filtered, sorted and paged by the framework's
 * list — as cover tiles. The build runs Tailwind over the app's own source.
 */

export function BookTiles({ rows, open }: ListRendererProps) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
      {rows.map((row) => {
        const cover = row.coverUrl ? String(row.coverUrl) : null;
        const p = formatMoney(row.price, "USD");
        return (
          <button
            key={String(row.id)}
            type="button"
            onClick={() => open(row)}
            className="group min-w-0 overflow-hidden rounded-panel border border-border bg-card text-left transition-colors hover:bg-accent/40"
          >
            <div className="flex items-center justify-center bg-muted/60 px-[18%] py-[12%]">
              <div className="w-full motion-safe:transition-transform motion-safe:group-hover:-translate-y-1">
                <BookCover title={String(row.description ?? "")} url={cover} />
              </div>
            </div>
            <div className="px-2.5 pb-2.5 pt-2">
              <div className="truncate text-[13px] font-medium text-foreground">
                {String(row.description ?? "")}
              </div>
              <div className="truncate text-[11px] text-muted-foreground">{String(row.author ?? "")}</div>
              {p ? (
                <Badge variant="secondary" className="mt-1.5 tabular-nums font-medium">
                  {p}
                </Badge>
              ) : null}
            </div>
          </button>
        );
      })}
    </div>
  );
}

