import { parsePastedDate } from "../ui/date-input";
import { displayTimeZone, instantToWall, isInstantString, normalizeInstant, wallToInstant } from "../../lib/time-zone";
import type { AttributeMeta } from "../../lib/types";

/** What a grid of line items needs of a column: how wide it must be, and whether it takes spare width. */
export interface LineColumn {
  width: number;
  grow?: boolean;
}

/** The row number and the row's buttons. */
export const LINE_NUMBER_WIDTH = 48;
export const LINE_ACTION_WIDTH = 36;

const TYPE_WIDTH: Record<string, number> = {
  boolean: 72, Boolean: 72, LocalTime: 128, LocalDate: 168, LocalDateTime: 216, Instant: 280,
};

/** The narrowest a header may get before its longest word breaks. */
export function lineHeaderWidth(label: string, marks = 0): number {
  return Math.max(0, ...label.split(/\s+/).map((word) => word.length)) * 7.5 + 32 + marks * 18;
}

export function choiceWidth(labels: string[]): number {
  return Math.min(280, Math.max(168, Math.max(0, ...labels.map((label) => label.length)) * 7.5 + 96));
}

/**
 * Text and references take the spare width; numbers, dates and choices keep to what they hold.
 * A customization's `width` decides instead: `"full"` grows, `"half"` does not.
 */
export function lineColumn(attr: AttributeMeta): LineColumn {
  const type = attr.javaType.split(".").pop() ?? "";
  const number = isNumberType(type) && !attr.isRef && !attr.isEnum;
  const fixed = attr.isEnum ? choiceWidth((attr.enumValues ?? []).map((o) => o.label ?? o.name))
    : attr.isPolymorphicRef || attr.isRef ? undefined
      : number ? 128 : TYPE_WIDTH[type];
  const base = fixed ?? (attr.isPolymorphicRef ? 360 : 220);
  const width = Math.max(base, lineHeaderWidth(attr.displayName, (attr.required && !attr.readOnly ? 0.6 : 0) + (attr.hint ? 1 : 0)));
  return { width, grow: attr.width ? attr.width === "full" : fixed === undefined };
}

/** The widths of the whole table, from its columns. `<col>`s of growing columns stay unset. */
export function lineTableWidth(columns: LineColumn[], actions: number): { min: number; max: number } {
  const chrome = LINE_NUMBER_WIDTH + (actions ? actions * LINE_ACTION_WIDTH + 8 : 0);
  const min = columns.reduce((sum, column) => sum + column.width, chrome);
  // Any laptop pane is filled edge to edge; past that a short row would come apart.
  return { min, max: Math.max(1120, columns.reduce((sum, column) => sum + (column.grow ? 560 : column.width), chrome)) };
}

const isNumberType = (type: string) => /^(?:BigDecimal|BigInteger|Integer|int|Long|long|Short|short|Double|double|Float|float)$/.test(type);

/** The cells of a copied spreadsheet range. A cell holding a tab, a line break or a quote comes quoted. */
export function parseClipboardCells(text: string): string[][] {
  const rows: string[][] = [[]];
  const cell = /(?:"((?:[^"]|"")*)"(?=[\t\r\n]|$)|([^\t\r\n]*))(\t|\r\n|\r|\n|$)/y;
  const source = text.replace(/(?:\r\n|\r|\n)$/, "");
  while (cell.lastIndex <= source.length) {
    const match = cell.exec(source);
    if (!match) break;
    rows[rows.length - 1].push(match[1] !== undefined ? match[1].replace(/""/g, '"') : match[2]);
    if (!match[3]) break;
    if (match[3] !== "\t") rows.push([]);
  }
  return rows;
}

/** The digits that carry a number's value, without its sign, point and outer zeros. */
const significantDigits = (plain: string) => plain.replace(/e.*$|[-.]/gi, "").replace(/^0+|0+$/g, "");

/**
 * Whole thousands: "1 234 567", "1,234", or "12,34,567" as India writes it. Null when the groups
 * are uneven or start with a zero: "0,250" is a quarter in any language.
 */
function ungroup(text: string, mark: string): string | null {
  if (!text.includes(mark)) return text;
  const at = `[${mark}]`;
  const even = new RegExp(`^(?:[1-9]\\d{0,2}(?:${at}\\d{3})+|[1-9]\\d?(?:${at}\\d{2})+${at}\\d{3})$`).test(text);
  return even ? text.split(mark).join("") : null;
}

/** `exact` refuses a number that a JavaScript number, which the form holds, would round. */
function parseNumber(text: string, locale: string | undefined, exact: boolean): number | undefined {
  const [, sign, body] = /^([-\u2212]?)[ \u00a0]*([\d.,'’ \u00a0\u2009\u202f]+)$/.exec(text.trim()) ?? [];
  if (!body) return undefined;
  const s = body.replace(/[\u00a0\u2009\u202f]/g, " ").replace(/’/g, "'");
  const comma = s.lastIndexOf(",");
  const dot = s.lastIndexOf(".");
  // Both are there: the last one is the decimal separator.
  let decimal = Math.max(comma, dot);
  if (decimal >= 0 && (comma < 0 || dot < 0)) {
    // "1,234" is a thousand and more in English, and one and a bit in Russian. "1.234" is a thousand
    // and more in German only: Russian groups with a space. Seven digits, as Spanish leaves four ungrouped.
    const parts = new Intl.NumberFormat(locale).formatToParts(1234567.5);
    const separator = (type: string) => parts.find((part) => part.type === type)?.value;
    const groups = comma >= 0 ? separator("decimal") !== "," : separator("group") === ".";
    if (groups && ungroup(s, s[decimal]) !== null) decimal = -1;
  }
  const whole = decimal < 0 ? s : s.slice(0, decimal);
  const fraction = decimal < 0 ? "" : s.slice(decimal + 1);
  const mark = /\D/.exec(whole)?.[0];
  // "1.2.3" has no decimal separator, and "1,23.45" is a slip rather than 123.45.
  if (mark && mark === s[decimal]) return undefined;
  const digits = mark ? ungroup(whole, mark) : whole;
  if (digits === null || !/^\d*$/.test(fraction) || !(digits + fraction)) return undefined;
  const plain = `${sign ? "-" : ""}${digits || "0"}.${fraction || "0"}`;
  const number = Number(plain);
  if (!Number.isFinite(number)) return undefined;
  return exact && significantDigits(plain) !== significantDigits(number.toExponential()) ? undefined : number;
}

const isBinary = (type: string) => /^(?:double|float)$/i.test(type);

/** Whether a number's text says more than the column's control would keep of it, which would then round it unnoticed. */
export function losesNumber(attr: AttributeMeta, raw: string, locale?: string): boolean {
  const text = raw.trim();
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)e[-+]?\d+$/i.test(text)) {
    const number = Number(text);
    return !Number.isFinite(number)
      || !isBinary(attr.javaType.split(".").pop() ?? "") && significantDigits(text.replace("+", "")) !== significantDigits(number.toExponential());
  }
  return /^[\s\d.,'’\u2212-]*\d[\s\d.,'’-]*$/.test(text) && cellFromText(attr, raw, locale) === undefined;
}

const TRUE = /^(?:true|yes|y|1|x|\+|✓|да|истина)$/i;
const FALSE = /^(?:false|no|n|0|-|нет|ложь)$/i;

/**
 * A pasted cell as this column's value, or undefined when the column does not take it: a reference,
 * an upload, a locked column, or text that is not such a value.
 */
export function cellFromText(attr: AttributeMeta, raw: string, locale?: string): unknown {
  if (attr.readOnly || attr.isRef || attr.isPolymorphicRef || attr.secret) return undefined;
  if (attr.input && attr.input !== "textarea" && attr.input !== "switch") return undefined;
  const text = raw.trim();
  const type = attr.javaType.split(".").pop() ?? "";
  if (/^boolean$/i.test(type)) return TRUE.test(text) ? true : !text || FALSE.test(text) ? false : undefined;
  if (attr.isEnum) {
    if (!text) return null;
    const wanted = text.toLocaleLowerCase();
    return attr.enumValues?.find((o) => (o.label ?? o.name).toLocaleLowerCase() === wanted || o.name.toLocaleLowerCase() === wanted)?.id;
  }
  if (!text) return "";
  if (isNumberType(type)) {
    const number = parseNumber(text, locale, !isBinary(type));
    return /^(?:BigInteger|Integer|int|Long|long|Short|short)$/.test(type) && !Number.isSafeInteger(number) ? undefined : number;
  }
  if (type === "LocalTime") {
    const [, hour, minute] = /^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(text) ?? [];
    return hour ? `${hour.padStart(2, "0")}:${minute}` : undefined;
  }
  if (type === "LocalDate" || type === "LocalDateTime" || type === "Instant") {
    // The moment itself: as wall time it would lose which of two repeated hours it was in.
    if (type === "Instant" && isInstantString(text)) return normalizeInstant(text) || undefined;
    const order = new Intl.DateTimeFormat(locale).formatToParts().map((part) => part.type)
      .filter((part) => part === "day" || part === "month" || part === "year");
    const wall = type !== "LocalDate" && isInstantString(text) ? instantToWall(normalizeInstant(text), displayTimeZone()) : text;
    const parsed = parsePastedDate(wall, order as Parameters<typeof parsePastedDate>[1]);
    if (!parsed) return undefined;
    if (type === "LocalDate") return parsed.date;
    const at = `${parsed.date}T${parsed.time ?? "00:00"}`;
    return type === "Instant" ? wallToInstant(at, displayTimeZone()) : at;
  }
  if (type !== "String") return undefined;
  return attr.length > 0 && text.length > attr.length ? undefined : text;
}
