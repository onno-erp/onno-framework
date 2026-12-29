import { useEffect, useId, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "../../lib/api";
import { useCommandFeedback } from "../../lib/command-feedback";
import { cn } from "../../lib/utils";
import { Notice } from "../ui/blocks";
import { Spinner } from "../ui/spinner";
import { DialogShell } from "../ui/dialog-shell";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Textarea } from "../ui/textarea";
import { DatePicker } from "../fields/date-picker";
import { RefSelect } from "../fields/ref-select";
import { LINE_ACTION_WIDTH, LINE_NUMBER_WIDTH, choiceWidth, lineHeaderWidth, lineTableWidth, type LineColumn } from "../entities/line-grid";
import { useMessages } from "../../providers/messages-provider";
import type { CommandFeedback } from "../../lib/types";

/**
 * One scalar input of a command's form dialog — the client shape of a server-declared command
 * {@code input(...)} (a command descriptor's {@code form} item of {@code kind: "field"}).
 */
export type CommandFormField = {
  kind?: "field";
  key: string;
  label: string;
  /** `longText` is free text that may run to several lines (drawn as a textarea). */
  type: "text" | "longText" | "date" | "number" | "select" | "reference";
  options?: string[];
  value?: string;
  required?: boolean;
  /** For a {@code reference} field: the target catalog/document's logical name. */
  reference?: string;
  /** For a {@code reference} field: whether the target is a catalog or a document. */
  refKind?: "catalog" | "document";
};

/**
 * A repeatable row group — a transient tabular grid (add/remove rows) whose columns are scalar
 * inputs (a command's {@code inputRows(...)}). {@code required} gates submit on at least one row;
 * a column's own {@code required} gates that cell in every kept row.
 */
export type CommandFormGroup = {
  kind: "group";
  key: string;
  label: string;
  required?: boolean;
  columns: CommandFormField[];
};

/** A form item is either a scalar field or a repeatable row group. */
export type CommandFormItem = CommandFormField | CommandFormGroup;

/** A collected row group's value: one {column → value} object per row. */
export type CommandFormRow = Record<string, string>;

/** Submitted form values: scalars are strings, row groups are arrays of {column → value} rows. */
export type CommandFormValues = Record<string, string | CommandFormRow[]>;

// Radix reserves the empty string for the trigger placeholder, so optional selects use a stable
// non-empty option value that is normalized back to an empty action input.
const NO_SELECTION_VALUE = "__onno_no_selection__";

function isGroup(item: CommandFormItem): item is CommandFormGroup {
  return item.kind === "group";
}

/** A row is "empty" (dropped on submit) when every cell is blank. */
function rowIsBlank(row: CommandFormRow): boolean {
  return Object.values(row).every((v) => (v ?? "").trim() === "");
}

/** Whether a kept row satisfies every required column. */
function rowComplete(group: CommandFormGroup, row: CommandFormRow): boolean {
  return group.columns.every((c) => !c.required || (row[c.key] ?? "").trim() !== "");
}

/**
 * The modal a command with declared inputs opens before it runs: collects the values and hands
 * them to {@code onSubmit} (which POSTs them as the command's {@code inputs}). Scalar inputs
 * submit as strings; repeatable row groups submit as arrays of row objects (read back server-side
 * via {@code CommandContext.inputRows(key)}). The command's title titles the dialog and its submit
 * button; its description, when present, sits under the title. Used by the list's toolbar, row and
 * context-menu commands and the record header's cluster alike. Esc / backdrop / Cancel dismiss (unless a
 * submit is in flight); submit is gated on every {@code required} field and row group. Rendered
 * into {@code document.body} so no wrapper can clip or swallow it.
 */
export function CommandFormDialog({
  title,
  fields,
  busy,
  defaultsSource,
  description,
  onSubmit,
  onClose,
}: {
  title: string;
  fields: CommandFormItem[];
  /** True while the action POST runs — locks the dialog and spins the submit button. */
  busy?: boolean;
  /** The command's description, shown under the title. */
  description?: string;
  /**
   * Set when the command declares server-computed opening values (descriptor dynamicForm: true):
   * the dialog fetches GET /api/commands/{kind}/{name}/{key}/defaults?id= on open and seeds the scalar
   * inputs / row groups from the response before becoming editable. A fetch failure falls back to
   * the static defaults — the dialog must never be blocked by a broken hook.
   */
  defaultsSource?: { kind: string; name: string; key: string; id?: string };
  onSubmit: (values: CommandFormValues) => Promise<unknown> | unknown;
  onClose: () => void;
}) {
  const t = useMessages();
  const commandFeedback = useCommandFeedback();
  const scalars = useMemo(() => fields.filter((f): f is CommandFormField => !isGroup(f)), [fields]);
  const groups = useMemo(() => fields.filter(isGroup), [fields]);

  // Unique per dialog: an open record behind it has fields of its own.
  const formId = useId();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(scalars.map((f) => [f.key, f.value ?? ""]))
  );
  // Each group starts with one blank row so the grid is visible and directly editable.
  const [rows, setRows] = useState<Record<string, CommandFormRow[]>>(() =>
    Object.fromEntries(groups.map((g) => [g.key, [blankRow(g)]]))
  );
  // While the server-computed opening values load, the dialog shows a busy shell (no flash of
  // blank inputs that then repopulate under the user's cursor).
  const [seeding, setSeeding] = useState(!!defaultsSource);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<CommandFeedback | null>(null);

  useEffect(() => {
    if (!defaultsSource) return;
    let cancelled = false;
    api
      .getCommandDefaults(defaultsSource.kind, defaultsSource.name, defaultsSource.key, defaultsSource.id)
      .then((d) => {
        if (cancelled) return;
        if (d?.values && Object.keys(d.values).length) {
          setValues((prev) => ({ ...prev, ...d.values }));
        }
        if (d?.rows) {
          setRows((prev) => {
            const next = { ...prev };
            for (const g of groups) {
              const seeded = d.rows[g.key];
              if (Array.isArray(seeded) && seeded.length) {
                // Overlay each fetched row onto the column defaults so unmentioned cells keep them.
                next[g.key] = seeded.map((r) => ({ ...blankRow(g), ...r }));
              }
            }
            return next;
          });
        }
      })
      .catch(() => {
        /* fall back to static defaults */
      })
      .finally(() => {
        if (!cancelled) setSeeding(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one fetch per dialog open
  }, []);

  const canSubmit = useMemo(() => {
    const scalarsOk = scalars.every((f) => !f.required || (values[f.key] ?? "").trim() !== "");
    const groupsOk = groups.every((g) => {
      const kept = (rows[g.key] ?? []).filter((r) => !rowIsBlank(r));
      if (g.required && kept.length === 0) return false;
      return kept.every((r) => rowComplete(g, r));
    });
    return scalarsOk && groupsOk;
  }, [scalars, groups, values, rows]);

  const set = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }));

  const setCell = (groupKey: string, rowIndex: number, col: string, value: string) =>
    setRows((prev) => {
      const list = (prev[groupKey] ?? []).map((r, i) => (i === rowIndex ? { ...r, [col]: value } : r));
      return { ...prev, [groupKey]: list };
    });

  const addRow = (g: CommandFormGroup) =>
    setRows((prev) => ({ ...prev, [g.key]: [...(prev[g.key] ?? []), blankRow(g)] }));

  const removeRow = (g: CommandFormGroup, rowIndex: number) =>
    setRows((prev) => {
      const list = (prev[g.key] ?? []).filter((_, i) => i !== rowIndex);
      // Keep at least one blank row (with its column defaults) so the grid never collapses.
      return { ...prev, [g.key]: list.length ? list : [blankRow(g)] };
    });

  const submit = async () => {
    if (!canSubmit || locked) return;
    const out: CommandFormValues = { ...values };
    for (const g of groups) out[g.key] = (rows[g.key] ?? []).filter((r) => !rowIsBlank(r));
    setFeedback(null);
    let pending = false;
    try {
      const result = onSubmit(out);
      if (result && typeof (result as PromiseLike<unknown>).then === "function") {
        pending = true;
        setSubmitting(true);
        await result;
      }
      onClose();
    } catch (error) {
      // A rejection is shown here, in the still-open form, with the user's values kept. Any other
      // failure is reported once, and the form stays open for a retry.
      const rejected = commandFeedback.fromError(error, true);
      if (rejected) setFeedback(rejected);
      else commandFeedback.notifyError(error);
    } finally {
      if (pending) setSubmitting(false);
    }
  };

  const locked = busy || submitting || seeding;

  // The controls of the record form, with the same clear buttons, sizes and error borders.
  const cellControl = (
    f: CommandFormField,
    value: string,
    onChange: (v: string) => void,
    { autoFocus = false, id, invalid = false, inRow = false }: { autoFocus?: boolean; id?: string; invalid?: boolean; inRow?: boolean } = {}
  ) => {
    // Scalars are also labelled by their <Label htmlFor>; row-group cells have only a column
    // header, so every control carries its field label as its accessible name.
    const common = {
      id,
      value,
      disabled: locked,
      autoFocus,
      "aria-label": f.label,
      "aria-required": f.required || undefined,
      "aria-invalid": invalid || undefined,
    };
    if (f.type === "reference" && f.reference) {
      return (
        <RefSelect
          id={id}
          aria-label={f.label}
          fieldLabel={f.label}
          disabled={locked}
          invalid={invalid}
          targetName={f.reference}
          refKind={f.refKind ?? "catalog"}
          value={value || undefined}
          clearable={!f.required}
          onChange={(id) => onChange(id ?? "")}
        />
      );
    }
    if (f.type === "longText") {
      return <Textarea {...common} rows={inRow ? 1 : 4} className={cn(inRow && "max-h-40 min-h-9 resize-none py-[7px] [field-sizing:content]")} onChange={(e) => onChange(e.target.value)} />;
    }
    if (f.type === "select") {
      return (
        <Select
          value={value}
          disabled={locked}
          onValueChange={(next) => onChange(next === NO_SELECTION_VALUE ? "" : next)}
        >
          <SelectTrigger id={id} autoFocus={autoFocus} aria-label={f.label} aria-invalid={invalid || undefined} aria-required={f.required || undefined}
            onClear={f.required ? undefined : value ? () => onChange("") : null}>
            {/* The value is given, not read from the option: on a phone the options mount only once opened. */}
            <SelectValue placeholder={t("form.select", { name: f.label })}>{value || undefined}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {!f.required ? (
              <SelectItem value={NO_SELECTION_VALUE}>{t("form.noSelection")}</SelectItem>
            ) : null}
            {(f.options ?? []).map((o) => (
              <SelectItem key={o} value={o}>
                {o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    }
    if (f.type === "date") {
      return <DatePicker value={value} onChange={onChange} aria-label={f.label} isRequired={f.required} isDisabled={locked} isInvalid={invalid} />;
    }
    return (
      <Input
        {...common}
        type={f.type === "number" ? "number" : "text"}
        // "any": a command declares no scale, and the browser's default step refuses decimals.
        step={f.type === "number" ? "any" : undefined}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) void submit();
        }}
      />
    );
  };

  const requiredMark = <span aria-hidden="true" className="ml-1 text-destructive">*</span>;
  const errorsOf = (key: string) => (feedback?.fieldErrors?.[key] ?? []).map((error) => (
    <p key={error} className="text-xs text-destructive-text" role="alert">{error}</p>
  ));

  const scalarField = (f: CommandFormField, index: number) => {
    const id = `${formId}-${f.key}`;
    return (
      <div key={f.key} className="grid min-w-0 gap-1.5">
        <Label htmlFor={id} className="min-w-0 break-words leading-tight">
          {f.label}
          {f.required ? requiredMark : null}
        </Label>
        {cellControl(f, values[f.key] ?? "", (v) => set(f.key, v),
          { autoFocus: index === 0, id, invalid: !!feedback?.fieldErrors?.[f.key]?.length })}
        {errorsOf(f.key)}
      </div>
    );
  };

  // The record form's line items: the same table, borderless cells, remove button and "Add row".
  const groupGrid = (g: CommandFormGroup) => {
    const list = rows[g.key] ?? [];
    return (
      <div key={g.key} className="onno-lines min-w-0 pt-2">
        <h3 className="flex min-h-8 items-center pb-2 text-sm font-medium">
          {g.label}
          {g.required ? requiredMark : null}
          <span className="ml-2 text-xs font-normal tabular-nums text-muted-foreground">{list.length}</span>
        </h3>
        <div className="overflow-x-auto border-y border-border">
          <table className="w-full table-fixed border-collapse text-sm"
            style={{ minWidth: lineTableWidth(g.columns.map(groupColumn), 1).min }}>
            <caption className="sr-only">{g.label}</caption>
            <colgroup>
              <col style={{ width: LINE_NUMBER_WIDTH }} />
              {g.columns.map((c) => <col key={c.key} style={{ width: groupColumn(c).grow ? undefined : groupColumn(c).width }} />)}
              <col style={{ width: LINE_ACTION_WIDTH + 8 }} />
            </colgroup>
            <thead className="border-b border-border">
              <tr>
                <th scope="col" className="px-2 py-2 text-xs font-medium text-muted-foreground">#</th>
                {g.columns.map((c) => (
                  <th key={c.key} scope="col" className={cn("break-words px-[15px] py-2 align-bottom text-xs font-medium text-muted-foreground", c.type === "number" ? "text-right" : "text-left")}>
                    {c.label}{c.required ? <span aria-hidden="true" className="ml-0.5 text-destructive">*</span> : null}
                  </th>
                ))}
                <th scope="col"><span className="sr-only">{t("form.rowActions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {list.map((row, ri) => (
                <tr key={ri} className="border-t border-border/70 first:border-t-0">
                  <th scope="row" className="px-2 py-0.5 align-top text-xs font-normal tabular-nums text-muted-foreground">
                    <span className="flex h-9 items-center justify-center">{ri + 1}</span>
                  </th>
                  {g.columns.map((c) => (
                    <td key={c.key} data-numeric={c.type === "number" || undefined} className="px-0.5 py-0.5 align-top"
                      data-missing={(c.required && !(row[c.key] ?? "").trim()) || undefined}>
                      {cellControl(c, row[c.key] ?? "", (v) => setCell(g.key, ri, c.key, v), { inRow: true })}
                    </td>
                  ))}
                  <td className="px-1 py-0.5 align-top">
                    <Button
                      data-remove-row={ri}
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={locked}
                      onClick={() => removeRow(g, ri)}
                      aria-label={t("form.removeRow", { row: ri + 1 })}
                      tooltip={t("form.removeRow", { row: ri + 1 })}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid justify-items-start gap-1.5 pt-2">
          {errorsOf(g.key)}
          <Button type="button" variant="ghost" size="toolbar" className="-ml-3" tooltip={t("tooltip.form.addRow")} disabled={locked} onClick={() => addRow(g)}>
            <Plus aria-hidden="true" />{t("action.addRow")}
          </Button>
        </div>
      </div>
    );
  };

  const formErrors = [...(feedback?.formErrors ?? []), ...(feedback?.details ?? [])];
  const inlineTitle = feedback?.title || null;
  const inlineMessage = feedback?.message || null;
  return (
    <DialogShell
      title={title}
      description={description || undefined}
      tone="info"
      size={groups.length ? "lg" : "sm"}
      dismissable={!locked}
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            tooltip={false}
            disabled={locked}
            onClick={onClose}
          >
            {t("action.cancel")}
          </Button>
          <Button
            type="button"
            tooltip={!canSubmit ? t("tooltip.command.submitBlocked") : description || false}
            disabled={!canSubmit || locked}
            onClick={() => void submit()}
          >
            {locked ? <Spinner /> : null}
            {title}
          </Button>
        </>
      }
    >
      {seeding ? (
        <div className="flex min-h-24 items-center justify-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          {t("loading.working")}
        </div>
      ) : (
        <fieldset disabled={locked} className="grid min-w-0 gap-4">
          {inlineTitle || inlineMessage || formErrors.length ? (
            <Notice tone="danger" title={inlineTitle ?? undefined}>
              {inlineMessage ? <p>{inlineMessage}</p> : null}
              {formErrors.length ? (
                <ul className={cn("list-disc pl-5", inlineMessage && "mt-1")}>
                  {formErrors.map((error) => <li key={error}>{error}</li>)}
                </ul>
              ) : null}
            </Notice>
          ) : null}
          {scalars.map((f, i) => scalarField(f, i))}
          {groups.map((g) => groupGrid(g))}
        </fieldset>
      )}
    </DialogShell>
  );
}

/** A row group's column, sized as in the record form's line items. */
function groupColumn(c: CommandFormField): LineColumn {
  const fixed = c.type === "number" ? 128 : c.type === "date" ? 168 : c.type === "select" ? choiceWidth(c.options ?? []) : undefined;
  return { width: Math.max(fixed ?? 220, lineHeaderWidth(c.label, c.required ? 0.6 : 0)), grow: fixed === undefined };
}

/** A fresh row seeded from each column's default value. */
function blankRow(g: CommandFormGroup): CommandFormRow {
  return Object.fromEntries(g.columns.map((c) => [c.key, c.value ?? ""]));
}
