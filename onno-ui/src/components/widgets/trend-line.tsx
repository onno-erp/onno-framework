import { lazyComponent } from "../../lib/lazy-component";

export const TrendLine = lazyComponent(
  async () => ({ default: (await import("./trend-line-renderer")).TrendLine }),
  "Trend",
  44,
);
