import { DefaultHome } from "@onno/ui";

/**
 * The home page. It starts as the framework's default (entity cards grouped by context);
 * replace it with your own. Start from a finished page, not an empty file:
 *
 *   cp node_modules/@onno/ui/recipes/OverviewPage.tsx pages/HomePage.tsx
 *
 * then swap its constants for `useRecords("Orders", { where: { open: true } })`, `useQuery` or
 * `<Stat measure={count("Orders", { open: true })} />`.
 */
export function HomePage() {
  return <DefaultHome />;
}
