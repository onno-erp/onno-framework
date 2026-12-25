import type { GroupByDate } from "./aggregate-data";

/** App-wide time policy for dashboard ranges, server queries and date charts.
 * Callbacks read the current zones so the app may change them between renders.
 * Without a policy the UI keeps its standard local date handling.
 */
export interface TimeAxis {
  displayZone(): string;
  /** Calendar end dates are inclusive. Datetime ends are exclusive. */
  rangeBound(value: string | undefined, end: boolean): number;
  /** Serialize an instant for the server's query window. */
  serverWallTime(ms: number): string;
  /** Return null to fall back to the standard bucket parser. */
  bucket(value: string, unit: GroupByDate): { key: string; label: string; iso: string } | null;
  /** Disambiguate repeated clock labels, e.g. during a DST transition. */
  detailedLabel(iso: string): string;
  /** Exclusive end of a selected bucket, even when the next row is missing. */
  bucketEnd(iso: string, unit: GroupByDate): string;
}

// Like the UI locale, this is also consumed by non-React aggregation helpers.
export let timeAxis: TimeAxis | undefined;
export function configureTimeAxis(axis: TimeAxis | undefined) {
  timeAxis = axis;
}
