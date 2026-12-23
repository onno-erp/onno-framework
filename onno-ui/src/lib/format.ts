/// <reference lib="es2021.intl" />
import { isValid, parseISO } from "date-fns";
import type { EntityRecord } from "./types";

/**
 * Shared value-formatting helpers for the data components (list, calendar, chart, and
 * the stat card). Centralising them keeps number/currency rendering and the `{field}`
 * title templating consistent across every component, rather than hardcoded ($ + toFixed(2)).
 */

export interface NumberFormatOptions {
  /** ISO 4217 code (e.g. "EUR"); when set, render as currency. */
  currency?: string;
  /**
   * An explicit unit/symbol label (e.g. "E", "kg", "pcs", "€"). Unlike {@link currency}
   * it is not validated against ISO 4217, and it takes precedence over `currency`: the
   * number renders plainly and the label is placed on the {@link unitPosition} side.
   */
  unit?: string;
  /**
   * Where the {@link unit} sits relative to the number. "suffix" (default) → "100 E";
   * "prefix" → "$100". Suffixes get a separating space, prefixes do not.
   */
  unitPosition?: "prefix" | "suffix" | string;
  /** "integer" | "decimal" — fraction-digit policy when not a currency. */
  format?: string;
  /** BCP-47 locale; defaults to the runtime/browser locale. */
  locale?: string;
}

/** Place a unit label on either side of an already-formatted number. */
function attachUnit(num: string, unit: string, position?: string): string {
  return position === "prefix" ? `${unit}${num}` : `${num} ${unit}`;
}

/** A plain grouped number, honouring the integer/decimal fraction-digit policy. */
function formatPlain(value: number, opts: NumberFormatOptions): string {
  const locale = opts.locale || undefined;
  if (opts.format === "integer") {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
  }
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

/**
 * A compact rendering of a number for tight spaces — chart axis ticks and KPI tile headlines —
 * where a full grouped figure (`€147,110.90`) clips or wraps. Uses Intl compact notation
 * (`€147K`, `1.2M`) while honouring the same currency/unit/locale options as {@link formatNumber}.
 */
export function formatCompact(value: number, opts: NumberFormatOptions = {}): string {
  const locale = opts.locale || undefined;
  const unit = opts.unit?.trim();
  if (unit) {
    const n = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
    return attachUnit(n, unit, opts.unitPosition);
  }
  if (opts.currency) {
    try {
      return new Intl.NumberFormat(locale, {
        notation: "compact",
        style: "currency",
        currency: opts.currency,
        maximumFractionDigits: 1,
      }).format(value);
    } catch {
      // Invalid currency code — fall through to a plain compact number.
    }
  }
  return new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumFractionDigits: opts.format === "integer" ? 0 : 1,
  }).format(value);
}

/** Coerce a cell value to a number, or null when it isn't numeric. */
export function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Format a number as currency (when a code is given) or a grouped decimal/integer. */
export function formatNumber(value: number, opts: NumberFormatOptions = {}): string {
  const locale = opts.locale || undefined;
  // An explicit unit wins over a currency code: render a plain grouped number and place
  // the label on the configured side (suffix by default, e.g. "100 E"; prefix → "$100").
  const unit = opts.unit?.trim();
  if (unit) {
    return attachUnit(formatPlain(value, opts), unit, opts.unitPosition);
  }
  if (opts.currency) {
    try {
      return new Intl.NumberFormat(locale, { style: "currency", currency: opts.currency }).format(value);
    } catch {
      // Invalid currency code — fall through to plain number formatting.
    }
  }
  return formatPlain(value, opts);
}

/**
 * Format an amount using the configured currency/unit. Without either, it is a plain grouped
 * decimal; the UI no longer guesses USD for an unconfigured business.
 */
export function formatAmount(value: number, opts: NumberFormatOptions = {}): string {
  return formatNumber(value, opts);
}

/** Split a comma-separated config value ("a, b ,c") into trimmed field names. */
export function splitFields(cfg: string | undefined | null): string[] {
  return cfg ? cfg.split(",").map((s) => s.trim()).filter(Boolean) : [];
}

/** First field whose value is a non-empty string/number. */
export function pickField(row: EntityRecord, fields: string[]): string | undefined {
  for (const f of fields) {
    const v = row[f];
    if (typeof v === "string" && v.trim()) return v;
    if (typeof v === "number") return String(v);
  }
  return undefined;
}

/** Expand a "{guest} — {property}" template against a row; unknown fields render empty. */
export function applyTemplate(template: string, row: EntityRecord): string {
  return template
    .replace(/\{([^}]+)\}/g, (_, key: string) => {
      const v = row[key.trim()];
      return v == null ? "" : String(v);
    })
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Resolve a composite label from config: an explicit `{field}` template wins, else a
 * comma-list of fields joined by " — " (non-empty only), else the first of `fallbacks`.
 */
export function resolveText(
  row: EntityRecord,
  opts: { template?: string | null; fields?: string[]; fallbacks?: string[] }
): string {
  if (opts.template) return applyTemplate(opts.template, row);
  if (opts.fields && opts.fields.length) {
    const parts = opts.fields
      .map((f) => row[f])
      .filter((v) => v != null && String(v).trim() !== "")
      .map(String);
    if (parts.length) return parts.join(" — ");
  }
  return opts.fallbacks ? pickField(row, opts.fallbacks) ?? "" : "";
}

/** The currency code for a row: an explicit code wins, else the value at `currencyField`. */
export function resolveCurrency(
  row: EntityRecord,
  currencyField?: string | null,
  currency?: string | null
): string | undefined {
  if (currency && currency.trim()) return currency.trim();
  if (currencyField) {
    const v = row[currencyField];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

/** Accept regional tags from Java configuration and use the runtime locale for malformed tags. */
export function normalizeLocale(value?: string): string | undefined {
  const tag = value?.trim().replace(/_/g, "-");
  if (!tag) return undefined;
  try {
    return Intl.getCanonicalLocales(tag)[0];
  } catch {
    return undefined;
  }
}

const RELATIVE_UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31536000], ["month", 2592000], ["week", 604800],
  ["day", 86400], ["hour", 3600], ["minute", 60],
];

/** Share Intl date formatters across rows and keep explicit number-format locale overrides. */
export function createFormatters(appLocale?: string) {
  const locale = normalizeLocale(appLocale);
  const dates = new Map<string, Intl.DateTimeFormat>();
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  const dateFormatter = (options: Intl.DateTimeFormatOptions) => {
    const key = JSON.stringify(options);
    let formatter = dates.get(key);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat(locale, options);
      dates.set(key, formatter);
    }
    return formatter;
  };
  return {
    locale,
    date: (value: Date | string | null | undefined, options: Intl.DateTimeFormatOptions) => {
      const date = typeof value === "string" ? parseISO(value.trim().replace(" ", "T")) : value;
      return date && isValid(date) ? dateFormatter(options).format(date) : "";
    },
    dateRange: (start: Date, end: Date, options: Intl.DateTimeFormatOptions) => {
      if (!isValid(start) || !isValid(end) || start.getTime() > end.getTime()) return "";
      return dateFormatter(options).formatRange(start, end);
    },
    relativeTime: (value: string | null | undefined, options: { now?: number; absoluteAfterDays?: number } = {}) => {
      if (!value) return "";
      const date = parseISO(value.trim().replace(" ", "T"));
      if (!isValid(date)) return "";
      const elapsed = (date.getTime() - (options.now ?? Date.now())) / 1000;
      if (!Number.isFinite(elapsed)) return "";
      if (options.absoluteAfterDays != null && Math.abs(elapsed) >= options.absoluteAfterDays * 86400) {
        return dateFormatter(SHORT_DATE).format(date);
      }
      const seconds = Math.trunc(elapsed);
      for (const [unit, size] of RELATIVE_UNITS) {
        if (Math.abs(seconds) >= size) return relative.format(Math.trunc(seconds / size), unit);
      }
      return relative.format(seconds === 0 ? 0 : seconds, "second");
    },
    percentage: (ratio: number, override?: string, digits?: number) =>
      new Intl.NumberFormat(normalizeLocale(override) ?? locale, {
        style: "percent", minimumFractionDigits: digits ?? 0, maximumFractionDigits: digits ?? 1,
      }).format(ratio),
    number: (value: number, options?: NumberFormatOptions) =>
      formatNumber(value, { ...options, locale: normalizeLocale(options?.locale) ?? locale }),
    compact: (value: number, options?: NumberFormatOptions) =>
      formatCompact(value, { ...options, locale: normalizeLocale(options?.locale) ?? locale }),
  };
}

export type Formatters = ReturnType<typeof createFormatters>;

export const DATE_TIME = { dateStyle: "medium", timeStyle: "medium" } as const;
export const SHORT_DATE = { year: "numeric", month: "short", day: "numeric" } as const;
export const SHORT_DAY = { month: "short", day: "numeric" } as const;
export const CLOCK_TIME = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
