import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { displayCellValue, rawCellValue, type ListColumn, type ListDescriptor } from "../components/lists/entity-list";
import { api } from "./api";
import { useEntityCustomizations } from "./app-config";
import { formatValue, isImageInput } from "./cell-format";
import { applyList, type EntityCustomization } from "./entity-customizations";
import { logicalEntityKey } from "./entity-keys";
import { isRestrictedRef } from "../components/fields/restricted-ref";
import type { Translate } from "./messages";
import { findEntity, useModel } from "./model-store";
import { queryClient } from "./query";
import { shortRecordNumber } from "./record-number";
import { SECRET_SET, type EntityRecord } from "./types";
import { useMessages } from "../providers/messages-provider";
import { toSnakeCase } from "./utils";

/** The target's descriptor as `GET /api/ui/pickers/{kind}/{name}` sends it. */
export type PickerDescriptor = ListDescriptor & { hierarchical?: boolean };

/** How many details an option shows when nobody said which. Named fields all show. */
const DEFAULT_DETAILS = 2;

const field = (col: ListColumn) => logicalEntityKey(col.fieldName || col.columnName);

/** What a record is called: its description, else its code or number, else its id. */
export function referenceName(row: EntityRecord): string {
  const description = row.description ?? row._description;
  if (typeof description === "string" && description.trim()) return description;
  const number = row.code ?? row._code ?? row.number ?? row._number;
  return number == null || number === "" ? String(row.id ?? row._id ?? "") : shortRecordNumber(number);
}

/** A value on the details line, as the target's own list would show it. Empty for what says nothing. */
function detail(row: EntityRecord, col: ListColumn, t: Translate): string {
  const key = field(col);
  if (isRestrictedRef(row, key)) return "";
  const value = row[key];
  // A yes/no reads as its label when it holds: "VIP", never "true".
  if (typeof value === "boolean" && key !== "posted") return value ? col.label : "";
  const raw = rawCellValue(row, { ...col, fieldName: key }, t);
  if (!raw.trim() || raw === SECRET_SET) return "";
  // A bare date has no list default: the locale's medium one, not ISO.
  if (!col.format && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return formatValue(raw, { date: "medium" }) ?? raw;
  return displayCellValue(raw, col).replace(/\s+/g, " ").trim();
}

/** The columns worth telling records apart by: no media, colours, yes/no, or bare measurements. */
function informative(col: ListColumn): boolean {
  if (["id", "description", "code", "number", "posted"].includes(field(col))) return false;
  if (isImageInput(col.input) || col.input === "images" || col.input === "file" || col.input === "color" || col.input === "map") return false;
  return col.type !== "boolean" && (col.type !== "number" || !!col.format);
}

/** How a target's records read in a picker. */
export type ReferencePresentation = {
  /** The target's title, as the model has it. */
  title: string;
  /** What one record is called, else the title. */
  singular: string;
  /** The muted line under an option: enough to tell two records of one name apart. */
  details: (row: EntityRecord) => string[];
  /** The record's photo, from the target's own photo field. */
  avatar: (row: EntityRecord) => string | undefined;
};

/** The target's list descriptor: one request per target, shared by its dropdown and its dialog. */
export function usePickerDescriptor(kind: "catalogs" | "documents", name: string, enabled: boolean) {
  return useQuery({
    queryKey: ["onno-picker-list", kind, toSnakeCase(name)],
    queryFn: async () => api.getPickerList<PickerDescriptor>(kind, name),
    enabled,
    staleTime: Infinity,
    retry: false,
  }, queryClient);
}

/**
 * The secondary fields a picker shows: the field's own choice, else the target's
 * `reference.secondary`, else (undefined) the default from its metadata.
 */
export function resolveSecondary(
  own: string | readonly string[] | undefined,
  customizations: readonly EntityCustomization[],
): string[] | undefined {
  const chosen = own ?? customizations.reduce<string | string[] | undefined>((last, c) => c.reference?.secondary ?? last, undefined);
  return chosen === undefined ? undefined : (typeof chosen === "string" ? [chosen] : [...chosen]).filter(Boolean);
}

/** The details of one record, from the target's columns (see {@link ReferencePresentation.details}). */
export function referenceDetails(
  row: EntityRecord, columns: { all: ListColumn[]; listed: ListColumn[] }, secondary: string[] | undefined, t: Translate,
): string[] {
  const seen = new Set([referenceName(row)]);
  const out: string[] = [];
  const add = (col: ListColumn, authored: boolean) => {
    const text = detail(row, col, t);
    if (!text || seen.has(text) || (!authored && /^(https?:\/\/|\/)/.test(text))) return;
    seen.add(text);
    out.push(text);
  };
  if (secondary) {
    for (const name of secondary) {
      const key = logicalEntityKey(name);
      add(columns.all.find((c) => field(c) === key) ?? { columnName: key, fieldName: key, label: "", width: "" }, true);
    }
    return out;
  }
  for (const col of columns.listed) {
    if (out.length >= DEFAULT_DETAILS) break;
    if (informative(col)) add(col, false);
  }
  if (out.length < DEFAULT_DETAILS) {
    for (const key of ["code", "number"]) add({ columnName: key, fieldName: key, label: "", width: "" }, false);
  }
  return out;
}

/** How `targetName`'s records present in a picker, from the model, the app's customization and the field. */
export function useReferencePresentation(
  kind: "catalogs" | "documents",
  targetName: string,
  secondaryField: string | readonly string[] | undefined,
  load: boolean,
): ReferencePresentation {
  const t = useMessages();
  const model = useModel();
  const customizations = useEntityCustomizations(kind, targetName);
  const { data: descriptor } = usePickerDescriptor(kind, targetName, load);
  const secondaryKey = secondaryField === undefined ? undefined : JSON.stringify(secondaryField);
  return useMemo(() => {
    const own = secondaryKey === undefined ? undefined : JSON.parse(secondaryKey) as string | string[];
    const secondary = resolveSecondary(own, customizations);
    const title = findEntity(model, targetName, kind)?.title ?? targetName;
    const singular = customizations.reduce<string | undefined>((last, c) => c.singular || last, undefined) ?? title;
    const columns = {
      // Naming a field shows it even where the list hides it; its label and format still apply.
      all: descriptor ? applyList(descriptor, customizations.map((c) => ({
        fields: c.fields && Object.fromEntries(Object.entries(c.fields).map(([k, f]) => [k, { ...f, hidden: false, hideInList: false }])),
      }))).columns : [],
      listed: descriptor ? applyList(descriptor, pickerCustomizations(customizations)).columns : [],
    };
    const photo = columns.all.find((c) => c.input === "avatar");
    return {
      title,
      singular,
      details: (row) => referenceDetails(row, columns, secondary, t),
      avatar: (row) => {
        const url = (photo && row[field(photo)]) ?? row.avatarUrl;
        return typeof url === "string" && url.trim() ? url : undefined;
      },
    };
  }, [model, customizations, descriptor, secondaryKey, targetName, kind, t]);
}

/**
 * The part of an entity's list customization its picker shares: what shows and how. Its own `where`,
 * grouping and views stay behind, since the dialog offers exactly the records the dropdown does.
 */
export function pickerCustomizations(customizations: readonly EntityCustomization[]): EntityCustomization[] {
  return customizations.map(({ list, fields, rowStyle }) => ({
    fields,
    rowStyle,
    list: list && { columns: list.columns, labels: list.labels, sort: list.sort, filters: list.filters },
  }));
}
