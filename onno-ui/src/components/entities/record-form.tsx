import { shortRecordNumber } from "../../lib/record-number";
import { Boundary } from "../pages/boundary";
import { ShellBackContext } from "../../lib/shell-back";
import { matchesKey, shortcutLabel } from "../../lib/keybindings";
import { CommentThread } from "../collaboration/comments";
import { RecordHistoryButton, RecordHistoryDrawer } from "../collaboration/record-history";
import { findEntity, useModel } from "../../lib/model-store";
import { useRoomForTitle } from "../../lib/use-room-for-title";
import { useViewport } from "../../lib/viewport";
import { closeRoute, openRoute } from "../../lib/navigation";
import { isHidden } from "../../lib/hidden-record";
import { ExtensionSlot } from "../../lib/ui-extensions";
import type { ExtensionContext } from "../../lib/extension-types";
import { useCallback, useEffect, useLayoutEffect, useContext, useMemo, useRef, useState, useId, memo, type ClipboardEvent, type KeyboardEvent, type ReactNode, type ComponentType } from "react";
import { CircleCheck, Undo2, Plus, RefreshCw, Trash2, Copy, RotateCcw, List, History } from "lucide-react";
import { SECRET_SET, type AttributeMeta, type EntityRecord, type SystemColumnMeta, type TabularSectionMeta } from "../../lib/types";
import { useEntityEvents } from "../../hooks/use-entity-events";
import type { WhereClause } from "../../lib/measure";
import { api, ApiError, type FormFeedback } from "../../lib/api";
import { applyForm, type EntityCustomization, type FieldCustomization, type RecordPanel, type RelationCustomization } from "../../lib/entity-customizations";
import {
  commandIcon,
  presentCommands,
  presentRecordActions,
  type CommandDescriptor,
  type CommandPresentation,
  type RecordActionDescriptor,
} from "../../lib/commands";
import { notifyError } from "../../lib/notify-error";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { HintIcon } from "../ui/hint-icon";
import { Checkbox } from "../ui/checkbox";
import { Switch } from "../ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { RefSelect, type RefSelectProps } from "../fields/ref-select";
import { OptionLabel } from "../fields/select-field";
import { RestrictedRef, isRestrictedRef } from "../fields/restricted-ref";
import { DatePicker } from "../fields/date-picker";
import { DateTimePicker } from "../fields/date-time-picker";
import { TimePicker } from "../fields/time-picker";
import { InstantPicker } from "../fields/instant-picker";
import { LINE_ACTION_WIDTH, LINE_NUMBER_WIDTH, cellFromText, lineColumn, lineTableWidth, losesNumber, parseClipboardCells } from "./line-grid";
import { localeOutsideReact } from "../../lib/messages-outside-react";
import { lazyComponent } from "../../lib/lazy-component";
import { ImagePicker, GalleryPicker } from "../fields/image-picker";
import { FilePicker } from "../fields/file-picker";
import { ColorPicker } from "../fields/color-picker";
import { Textarea } from "../ui/textarea";
import { useMessages } from "../../providers/messages-provider";
import type { Translate } from "../../lib/messages";
import { ReferenceLabelsProvider, referenceLabels } from "../../lib/reference-labels";
import { useQuickCreate } from "../../lib/quick-create";
import { useFormDirty } from "../../lib/dirty-forms";
import { useDraftHistory } from "../../lib/draft-history";
import { toast } from "../ui/toast";
import { toastUndoable } from "../../lib/undo";
import { undoHistory } from "../../lib/undo-history";
import { useTabTitle } from "../../lib/tab-titles";
import { RecordActions, type RecordAction, type RecordMenuItem } from "../actions/record-actions";
import { ErrorBoundary } from "../../lib/error-boundary";
import { useRecordRelations } from "./record-relations";

const MapEditor = lazyComponent(async () => ({ default: (await import("../maps/map-editor")).MapEditor }), "Map editor", 380);

// Radix Select reserves the empty string for "no value", so an optional enum needs a stable
// non-empty item value that we normalize back to null before updating form state.
const NO_SELECTION_VALUE = "__onno_no_selection__";

// The portable form descriptor the server emits as the onno-form custom component.
export type FormDescriptor = {
  /** Components shown under the saved record's form (the app's record panels). */
  panels?: RecordPanel[];
  /** The entity's name for one record, as it reads mid-sentence (the customization's `singular`). */
  singular?: string;
  /** Many-to-many relations edited on the form (the entity's `relations` customization). */
  relations?: Record<string, RelationCustomization>;
  /** The header fields the default layout shows, in order (the entity's `form.fields` customization). */
  fieldOrder?: string[];
  kind: "documents" | "catalogs";
  name: string;
  id: string | null;
  /**
   * A "Duplicate" form: {@code id} identifies the source record (so the host closes the right
   * pane), but the form submits as a create into a brand-new record. {@code initial} carries the
   * source's attributes/line items minus its identity (see UiViewController#duplicateDraft).
   */
  duplicate?: boolean;
  /**
   * The combined record surface rendered for a viewer without write access (or with
   * onno.web.read-only on): every control disables and the Save/Post footer disappears.
   */
  readOnly?: boolean;
  /**
   * The record actions the viewer may perform now (unpost / duplicate / delete / open in list +
   * extension contributions), keyed and without presentation; the `commands` customization places
   * and icons them (see {@link presentRecordActions}).
   */
  actions?: RecordActionDescriptor[];
  /** A document: whether the viewer may post it (absent on catalogs). */
  canPost?: boolean;
  /**
   * The entity's record commands available on this record (each with the record's title and
   * enabled state), offered in the same header cluster.
   */
  commands?: CommandDescriptor[];
  /** How commands and built-ins are offered (the entity's `commands` customization). */
  commandPresentation?: Record<string, CommandPresentation>;
  /** A saved record surface: its values, header actions and commands can be re-read in place. */
  refreshable?: boolean;
  /**
   * The entity records its change history (`history = true`): the record page shows it. Absent,
   * the model's entity flag decides.
   */
  history?: boolean;
  meta: {
    name: string;
    /** The entity's display title (falls back to `name`). */
    title?: string;
    autoNumber?: boolean;
    /** Documents that implement Postable can be posted from the form (1C-style). */
    postable?: boolean;
    attributes: AttributeMeta[];
    /** Built-in system columns (code/description, number/date/posted) with resolved, localizable labels. */
    systemColumns?: SystemColumnMeta[];
    tabularSections?: TabularSectionMeta[];
    /** Application-authored dependency-aware, debounced advisory validators. */
    formValidations?: FormValidationMeta[];
  };
  initial: EntityRecord | null;
};

type FormValidationMeta = {
  key: string;
  dependencies: string[];
  debounceMillis: number;
};

function valueAtDependency(values: EntityRecord, path: string): unknown {
  const [head, ...tail] = path.split(".");
  const value = values[head];
  if (tail.length === 0) return value;
  if (Array.isArray(value)) {
    return value.map((row) =>
      row && typeof row === "object" ? valueAtDependency(row as EntityRecord, tail.join(".")) : null
    );
  }
  return value && typeof value === "object"
    ? valueAtDependency(value as EntityRecord, tail.join("."))
    : null;
}

// One editable field: either a catalog system field (code/description) or an attribute.
type Field =
  | { kind: "system"; key: string; label: string }
  | { kind: "attr"; key: string; label: string; attr: AttributeMeta };

function isNumeric(javaType: string): boolean {
  return ["BigDecimal", "Integer", "Long", "Double", "Float", "Short", "int", "long", "double"].includes(
    javaType
  );
}

/**
 * Canonical write representation for temporal values loaded from the read API. LocalDateTime is a
 * wall-clock value: strip a transport offset/Z without shifting the displayed local fields.
 */
function canonicalTemporalSeed(value: unknown, javaType: string): unknown {
  if (value == null || (javaType !== "LocalDate" && javaType !== "LocalDateTime")) return value;
  const normalized = String(value).trim().replace(" ", "T");
  if (javaType === "LocalDate") return normalized.slice(0, 10);
  const local = normalized.match(
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?)/
  );
  return local?.[1] ?? normalized;
}

const MEDIA_INPUTS = ["images", "image", "avatar", "file"];

// Seed the top-level field state from a loaded record. Secret fields are write-only — never seeded
// (see the form's save path). Logical entity responses already use the form's field names.
// Module-scope + record-parameterised so a live SSE refetch can re-seed from a fresh record with the
// exact same rules as the initial mount.
function seedDataFrom(record: EntityRecord | null, fields: Field[]): EntityRecord {
  const seed: EntityRecord = {};
  if (!record) return seed;
  for (const f of fields) {
    if (f.kind === "attr" && f.attr.secret) continue;
    if (record[f.key] != null) {
      const javaType = f.kind === "attr" ? f.attr.javaType : f.key === "date" ? "LocalDateTime" : "";
      seed[f.key] = canonicalTemporalSeed(record[f.key], javaType);
    }
  }
  return seed;
}

// Seed tabular-section rows from the same logical field vocabulary as the document header.
function seedRowsFrom(
  record: EntityRecord | null,
  sections: TabularSectionMeta[]
): Record<string, EntityRecord[]> {
  const seed: Record<string, EntityRecord[]> = {};
  for (const ts of sections) {
    const raw = record?.[ts.name];
    seed[ts.name] = Array.isArray(raw)
      ? (raw as EntityRecord[]).map((r) => {
          const row: EntityRecord = {};
          if (ts.attributes.some((attr) => attr.readOnly) && r.id != null) row.id = r.id;
          for (const attr of ts.attributes) {
            if (attr.secret) continue; // write-only — see seedDataFrom
            if (r[attr.fieldName] != null) {
              row[attr.fieldName] = canonicalTemporalSeed(r[attr.fieldName], attr.javaType);
            }
          }
          return row;
        })
      : [];
  }
  return seed;
}

// A client error blocks Save, so this stays loose and the server reports anything stricter on save.
// No dot is required in the domain: the deprecated @Attribute(email) wants one, but Jakarta @Email
// accepts user@localhost. Quoted local parts that @Email allows ("john doe"@example.com) still fail here.
const EMAIL_RE = /^[^@\s]+@[^@\s]+$/;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const MAX_VARCHAR = 65535;

function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(n);
}

/** The tighter of the column length and the `@Size(max)` validation limit, if either bounds the text. */
function maxLengthOf(attr: AttributeMeta): number | undefined {
  const column = attr.length > 0 && attr.length <= MAX_VARCHAR ? attr.length : undefined;
  if (attr.maxLength && attr.maxLength > 0) return column === undefined ? attr.maxLength : Math.min(column, attr.maxLength);
  return column;
}

/**
 * Client-side mirror of the server's AttributeValidator (required, length, min/max, pattern,
 * email) for instant inline feedback. The server re-checks authoritatively before write — this
 * just avoids a round-trip for the common cases. Returns a message, or null when the value is ok.
 */
function validateField(attr: AttributeMeta, value: unknown, t: Translate): string | null {
  const field = attr.displayName;
  const empty =
    value == null || value === "" || (typeof value === "string" && value.trim() === "");
  if (attr.required && empty) return t("validation.required", { field });
  if (empty) return null;

  if (attr.input === "color" && !HEX_COLOR_RE.test(String(value))) {
    return t("validation.hexColor", { field });
  }

  if (typeof value === "string") {
    const limit = maxLengthOf(attr);
    if (limit !== undefined && value.length > limit) {
      return t("validation.maxLength", { field, n: limit });
    }
    if (attr.minLength && value.length < attr.minLength) {
      return t("validation.minLength", { field, n: attr.minLength });
    }
    if (attr.pattern) {
      // Anchor to a full match, matching the server's Pattern.matches semantics.
      let ok = true;
      try {
        ok = new RegExp(`^(?:${attr.pattern})$`).test(value);
      } catch {
        ok = true; // a malformed pattern shouldn't block the user; the server is authoritative
      }
      if (!ok) return t("validation.pattern", { field });
    }
    if (attr.email && !EMAIL_RE.test(value)) {
      return t("validation.email", { field });
    }
  }

  if (isNumeric(attr.javaType)) {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isNaN(n)) {
      if (attr.min != null && n < attr.min) return t("validation.min", { field, n: fmtNum(attr.min) });
      if (attr.max != null && n > attr.max) return t("validation.max", { field, n: fmtNum(attr.max) });
    }
  }
  return null;
}

/**
 * A cascading picker's `where` from the form's current values: `{ supplier: <this form's supplier> }`
 * for `filterBy: { supplier: "supplier" }`. While a source field is still empty the picker stays
 * unfiltered — a half-cascade would match nothing and read as a broken picker.
 */
function cascadeWhere(filterBy: Record<string, string> | undefined, values: EntityRecord): WhereClause | undefined {
  if (!filterBy) return undefined;
  const where: WhereClause = {};
  for (const [target, source] of Object.entries(filterBy)) {
    const v = values[source];
    if (v == null || v === "") return undefined;
    where[target] = v;
  }
  return where;
}

/** Shared picker contract for built-in controls and SDK field bindings. */
function referenceProps(attr: AttributeMeta, value: unknown, onChange: (value: unknown) => void,
  values: EntityRecord = {}, optionContext?: RefSelectProps["optionContext"], excludedIds?: string[]): RefSelectProps {
  return {
    targetName: attr.refTarget!, refKind: attr.refKind, secondaryField: attr.refSecondary,
    where: cascadeWhere(attr.refFilterBy, values), optionContext, excludedIds,
    value: value as string | null | undefined, clearable: attr.refClearButton ?? !attr.required,
    openButton: attr.refOpenButton ?? true, fieldLabel: attr.displayName, placeholder: attr.placeholder || undefined, onChange,
  };
}

// True when this attribute's picker cascades on `field` (one of its filterBy sources).
function cascadesOn(attr: AttributeMeta, field: string): boolean {
  return !!attr.refFilterBy && Object.values(attr.refFilterBy).includes(field);
}

/** The editable columns a row value narrows, the ones the form does not show included. */
function dependentCells(attributes: AttributeMeta[], field: string): string[] {
  return attributes.filter((a) => !a.readOnly && a.fieldName !== field && cascadesOn(a, field)).map((a) => a.fieldName);
}

/** A row with one new value: pickers that value narrows start over. */
function withCell(attributes: AttributeMeta[], row: EntityRecord, field: string, value: unknown): EntityRecord {
  const next = { ...row, [field]: value };
  for (const other of dependentCells(attributes, field)) delete next[other];
  return next;
}

export type RecordFieldBinding = {
  name: string;
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled: boolean;
  restricted: boolean;
  required: boolean;
  error?: string;
  feedback: FormFeedback[];
  attribute: AttributeMeta | null;
  section: TabularSectionMeta | null;
  reference: RefSelectProps | null;
  renderDefault: () => ReactNode;
};

export type RecordFormState = {
  id: string | null;
  kind: "catalogs" | "documents";
  name: string;
  title: string;
  meta: FormDescriptor["meta"];
  canPost: boolean;
  posted: boolean;
  dirty: boolean;
  stale: boolean;
  actions: RecordAction[];
  cancel: () => void;
  refresh: () => Promise<void>;
  reload: () => Promise<void>;
  bindField: (field: string, options?: FieldCustomization) => RecordFieldBinding;
  values: EntityRecord;
  errors: Record<string, string>;
  formErrors: string[];
  feedback: FormFeedback[];
  isNew: boolean;
  readOnly: boolean;
  saving: boolean;
  set: (field: string, value: unknown) => void;
  save: (post?: boolean) => Promise<void>;
  defaultLayout: ReactNode;
  renderPage: (children?: ReactNode, options?: RecordPageOptions) => ReactNode;
  renderFields: (fields?: string[], overrides?: Record<string, FieldCustomization>) => ReactNode;
  renderLines: (section: string, overrides?: Record<string, FieldCustomization>) => ReactNode;
};

type RecordPageOptions = {
  commands?: EntityCustomization["commands"];
  panels?: RecordPanel[];
  comments?: boolean;
  /** On the body under the sticky header, which always spans the page. */
  className?: string;
  /** The record's change history under the form (default: when the entity records history). */
  history?: boolean;
};
export function RecordPage({ form, children, className, ...options }: { form: RecordFormState; children?: ReactNode } & RecordPageOptions) {
  return <div className="w-full p-4">{form.renderPage(children, { ...options, className })}</div>;
}

/**
 * The record's header fields. `fields` picks which show, in order (default: the entity's
 * `form.fields`, else every visible field); `overrides` restyles fields on this page only, on top
 * of the entity's customization.
 */
export function RecordFields({ form, fields, overrides }: { form: RecordFormState; fields?: string[]; overrides?: Record<string, FieldCustomization> }) {
  return form.renderFields(fields, overrides);
}

/** One tabular section's editor; `overrides` restyles its columns (keyed by column) on this page only. */
export function RecordLines({ form, section, overrides }: { form: RecordFormState; section: string; overrides?: Record<string, FieldCustomization> }) {
  return form.renderLines(section, overrides);
}

/** Scrolls to the first field or message a failed save marked, and puts the caret there. */
function revealFirstError(root: HTMLElement | null) {
  const problem = root?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"], [data-form-error]');
  if (!root || !problem) return;
  const focusable = 'input:not([type="file"], [type="hidden"], :disabled), textarea:not(:disabled), '
    + 'button:not([data-onno-hint], :disabled), [tabindex]:not([tabindex="-1"], input, textarea, button)';
  const group = problem.closest('[role="group"], td');
  const control = problem.matches(focusable) ? problem : problem.querySelector<HTMLElement>(focusable)
    // Only the message is marked (a checkbox, an upload): its control shares the field's group or line cell.
    ?? group?.querySelector<HTMLElement>(focusable);
  // Nothing to type in: the message itself takes the focus, so it is announced.
  const target = control ?? group?.querySelector<HTMLElement>("[data-form-error]") ?? problem;
  if (!control) target.tabIndex = -1;
  // The answer can come after the user went on to another pane or a dialog: leave them there.
  // A menu that is closing (Post was chosen in it) still holds the focus, but no longer the user.
  const active = document.activeElement;
  if (active && active !== document.body && !root.contains(active) && !active.closest('[data-state="closed"]')) return;
  problem.scrollIntoView?.({ block: "center" });
  target.focus({ preventScroll: true });
}

/** The default host uses the same controller custom record hosts import from the SDK. */
export function RecordForm({ form, comments, component: Component }: {
  form: FormDescriptor;
  /** Shows the record's comments under the default layout; a custom page decides for itself. */
  comments?: boolean;
  component?: ComponentType<{ form: RecordFormState }>;
}) {
  const state = useRecordForm(form);
  return Component ? <Component form={state} /> : state.renderPage(undefined, { comments });
}

export function useRecordField(form: RecordFormState, field: string, options?: FieldCustomization): RecordFieldBinding {
  return form.bindField(field, options);
}

export function RecordField({ form, field, options, children }: {
  form: RecordFormState; field: string; options?: FieldCustomization;
  children?: (binding: RecordFieldBinding) => ReactNode;
}) {
  const binding = useRecordField(form, field, options);
  return children ? children(binding) : binding.renderDefault();
}

/** State, lifecycle and standard rendering primitives, independent of the chosen page component. */
export function useRecordForm(form: FormDescriptor): RecordFormState {
  // Render-local presentation: custom controls contribute picker options to this render's
  // event handlers. Nothing is registered globally or retained after the page unmounts.
  const presentation: Record<string, FieldCustomization> = {};
  const presentedMeta = () => applyForm(form, [{ fields: presentation }]).meta;
  const { kind, name, id, meta, initial, refreshable } = form;
  const shellBack = useContext(ShellBackContext);
  const model = useModel();
  const t = useMessages();
  // A duplicate carries the source id (for pane routing/close) but still creates a new record.
  const isDuplicate = form.duplicate === true;
  const isEdit = id != null && !isDuplicate;
  const [refreshedHeader, setRefreshedHeader] = useState<{
    actions: RecordActionDescriptor[];
    canPost?: boolean;
    commands: CommandDescriptor[];
    record: EntityRecord;
    readOnly: boolean;
  } | null>(null);
  const readOnly = refreshedHeader?.readOnly ?? (form.readOnly === true);
  const headerActions = useMemo(() => {
    const builtIns = presentRecordActions(refreshedHeader?.actions ?? form.actions, form.commandPresentation,
      (key) => t(`action.${key}`));
    if (!isEdit || !id) return builtIns;
    const commands = refreshedHeader?.commands ?? form.commands ?? [];
    return [...builtIns, ...commandItems(kind, name, id, commands, form.commandPresentation, refreshedHeader?.record ?? initial)];
  }, [refreshedHeader, form.actions, form.commands, form.commandPresentation, isEdit, kind, name, id, initial, t]);
  const formPath = `/${kind}/${name}/${isDuplicate ? `${id}/duplicate` : isEdit ? id : "new"}`;
  const dirty = useFormDirty(formPath);
  // A save may outlive its form; another form may be open under the same route by then.
  const onScreen = useRef(false);
  useEffect(() => {
    onScreen.current = true;
    return () => { onScreen.current = false; };
  }, []);
  const quickCreate = useQuickCreate();
  // Many-to-many join rows edited on the form and saved with it (the `relations` customization).
  const relationState = useRecordRelations(form.relations, isEdit ? id : null, dirty.mark);
  const { reset: resetRelations } = relationState;

  // Build the ordered field list: catalogs lead with code (unless auto-numbered) +
  // description; both then list the visible-in-form attributes by their order hint.
  const fields = useMemo<Field[]>(() => {
    const out: Field[] = [];
    // System-column labels are localizable via .field(name).label("…"); the server ships the
    // resolved displayName in meta.systemColumns, so read it instead of hardcoding English (#154).
    const sysLabel = (fieldName: string, fallback: string) =>
      meta.systemColumns?.find((c) => c.fieldName === fieldName)?.displayName || fallback;
    // The entity's `fields` customization hides a system field too (`code: { hideInForm: true }`).
    const sysShown = (fieldName: string) =>
      meta.systemColumns?.find((c) => c.fieldName === fieldName)?.visibleInDetail !== false;
    if (kind === "catalogs") {
      if (!meta.autoNumber && sysShown("code")) {
        out.push({ kind: "system", key: "code", label: sysLabel("code", "Code") });
      }
      if (sysShown("description")) {
        out.push({
          kind: "system",
          key: "description",
          label: sysLabel("description", "Description"),
        });
      }
    }
    if (kind === "documents") {
      if (meta.autoNumber === false && sysShown("number")) {
        out.push({ kind: "system", key: "number", label: sysLabel("number", "Number") });
      }
      if (sysShown("date")) out.push({ kind: "system", key: "date", label: sysLabel("date", "Date") });
    }
    const attrs = meta.attributes
      .filter((a) => a.visibleInForm !== false)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    for (const attr of attrs) {
      out.push({ kind: "attr", key: attr.fieldName, label: attr.displayName, attr });
    }
    return out;
  }, [kind, meta]);

  // Tabular sections (document child collections). The metadata already ships them and the
  // REST layer round-trips rows; this is the form's editable grid for each one.
  const sections = useMemo<TabularSectionMeta[]>(() => meta.tabularSections ?? [], [meta]);

  const panels = form.panels ?? [];

  // 1C-style posting: a postable document offers Write (save, no posting) alongside
  // Post / Re-post (save then post). Already-posted documents re-post. Catalogs and
  // non-postable documents keep the single Save button.
  // The record the form is currently rendering. Starts from the server-provided `initial`; a live
  // SSE change to this record (another user/tab/widget) re-seeds it in place (see the effect below),
  // so the open form reflects external writes instead of going stale until reopened (#244).
  const [record, setRecord] = useState<EntityRecord | null>(initial);
  const refLabels = useMemo(() => referenceLabels(record), [record]);

  const postable = kind === "documents" && meta.postable === true;
  const wasPosted = Boolean(record?.posted);
  const phone = useViewport() === "mobile";
  const [historyOpen, setHistoryOpen] = useState(false);
  const title = formTitle(form, t, record);
  // A New form is named by the shell from the navigation, unless the app gave the entity its singular.
  useTabTitle(isEdit || form.singular ? title : null, formPath);
  // The Post button: the viewer's posting right (#546), unless the app hides it (`commands.post`).
  const canPost = refreshedHeader?.canPost ?? form.canPost ?? true;
  const postPlacement = form.commandPresentation?.post?.placement;

  // A prefilled link cannot fill in media: the form does not show it before the first save, so the
  // user would store an address they never saw.
  const [data, setData] = useState<EntityRecord>(() => seedDataFrom(initial, isEdit || form.duplicate ? fields
    : fields.filter(field => field.kind !== "attr" || !MEDIA_INPUTS.includes(field.attr.input ?? ""))));

  // Rows per section are keyed by attribute fieldName. All attributes are seeded (not just the
  // visible ones) so hidden columns
  // survive the delete-and-reinsert.
  const [rowsBySection, setRowsBySection] = useState<Record<string, EntityRecord[]>>(() =>
    seedRowsFrom(initial, sections)
  );
  // Undo belongs to one draft. A saved or reloaded record can invalidate deleted row ids.
  const [sectionDraftId, setSectionDraftId] = useState(0);

  const [saving, setSaving] = useState(false);
  // Set when the open record changed elsewhere while the user has unsaved edits: we don't clobber
  // their input, we surface a non-destructive "record changed — reload?" banner instead (#244).
  const [staleExternal, setStaleExternal] = useState(false);
  // Inline validation messages, keyed by field key (attr fieldName / system "code"/"description").
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Live (as-you-type) server validation: the dry-run's per-field messages and form-level messages.
  // Kept apart from `errors` (the save attempt's verdict) so a background check never wipes or
  // fights the authoritative one; display merges them, save-set errors first.
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [serverFormErrors, setServerFormErrors] = useState<string[]>([]);
  // Application-authored advisory feedback (#274), replaced per validator so correcting a
  // dependency clears obsolete messages without touching any form values.
  const [asyncFeedbackByKey, setAsyncFeedbackByKey] = useState<Record<string, FormFeedback[]>>({});
  // Only fields the user has actually visited show a live server error — the dry-run also reports
  // "required" on every field the user simply hasn't reached yet, and painting those red while the
  // form is being filled top-to-bottom would be noise.
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  // Monotonic guard and timer handle so a slow or queued live validate can't overwrite Save's verdict.
  // Counts the times a section's rows were added, removed or moved: row numbers from before are not today's.
  const rowRevisions = useRef<Record<string, number>>({});
  const validateSeq = useRef(0);
  const validateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPendingValidation = useCallback(() => {
    if (validateTimer.current !== null) {
      clearTimeout(validateTimer.current);
      validateTimer.current = null;
    }
    ++validateSeq.current;
  }, []);
  const asyncValidateSeq = useRef<Record<string, number>>({});

  const set = (key: string, value: unknown) => {
    if (meta.attributes.some((attr) => attr.fieldName === key && attr.readOnly)) return;
    dirty.mark();
    // A change to a field that other pickers cascade on (a source in their filterBy) invalidates
    // whatever those pickers hold — clear them so the user re-picks from the narrowed options.
    const dependentFields = presentedMeta().attributes
      .filter((a) => !a.readOnly && a.fieldName !== key && cascadesOn(a, key))
      .map((a) => a.fieldName);
    setData((prev) => {
      const next = { ...prev, [key]: value };
      for (const f of dependentFields) next[f] = null;
      return next;
    });
    const dependentCells = (presentedMeta().tabularSections ?? [])
      .map((ts) => ({
        name: ts.name,
        cols: ts.attributes.filter((a) => !a.readOnly && cascadesOn(a, key)).map((a) => a.fieldName),
      }))
      .filter((s) => s.cols.length > 0);
    if (dependentCells.length > 0) {
      setRowsBySection((prev) => {
        const next = { ...prev };
        for (const { name: section, cols } of dependentCells) {
          next[section] = (next[section] ?? []).map((row) => {
            const r = { ...row };
            for (const c of cols) delete r[c];
            return r;
          });
        }
        return next;
      });
      // The emptied cells' messages were about the values they no longer hold.
      clearErrors((path) => dependentCells.some(({ name, cols }) =>
        path.startsWith(`${name}[`) && cols.some((col) => path.endsWith(`].${col}`))));
    }
    setTouched((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
    // Clear a field's error as soon as the user edits it; it re-checks on the next save (and the
    // live dry-run repaints it a debounce later if the value is still bad).
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setServerErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const refreshSeq = useRef(0);
  useEffect(() => () => {
    ++refreshSeq.current;
  }, [formPath]);

  // Re-seed the whole form from a freshly loaded record — the live-refresh equivalent of the initial
  // mount seed. Clears any pending errors, the stale banner, and the dirty flag (the on-screen values
  // now equal the stored record). Used both for a silent in-place refresh and the banner's Reload.
  const applyRecord = useCallback(
    (fresh: EntityRecord) => {
      cancelPendingValidation();
      ++refreshSeq.current;
      setRecord(fresh);
      setData(seedDataFrom(fresh, fields));
      setRowsBySection(seedRowsFrom(fresh, sections));
      for (const ts of sections) rowRevisions.current[ts.name] = (rowRevisions.current[ts.name] ?? 0) + 1;
      setSectionDraftId((id) => id + 1);
      setErrors({});
      setServerErrors({});
      setServerFormErrors([]);
      setAsyncFeedbackByKey({});
      setTouched(new Set());
      setStaleExternal(false);
      dirty.clear();
    },
    [cancelPendingValidation, fields, sections, dirty]
  );

  // Refresh the header and fields from the same saved row. A dirty form updates its actions
  // but keeps the draft until the user chooses Reload.
  const refetch = useCallback(async (preserveEdits = false) => {
    if (!isEdit || !id) return;
    if (preserveEdits && dirty.isDirty()) {
      setStaleExternal(true);
      if (!refreshable) return;
    }
    const seq = ++refreshSeq.current;
    try {
      const snapshot = refreshable ? await api.getRecordRefresh(kind, name, id) : null;
      const fresh = snapshot?.record ??
        (kind === "documents" ? await api.getDocument(name, id) : await api.getCatalogItem(name, id));
      if (seq !== refreshSeq.current) return;
      if (snapshot) {
        setRefreshedHeader({
          actions: snapshot.actions,
          canPost: snapshot.canPost,
          commands: snapshot.commands ?? [],
          record: snapshot.record,
          readOnly: snapshot.readOnly,
        });
      }
      // Typing can start after the request was sent. Background refreshes must not erase it.
      if (preserveEdits && dirty.isDirty()) setStaleExternal(true);
      else {
        if (!preserveEdits) resetRelations();
        applyRecord(fresh);
      }
    } catch {
      /* leave the current values in place */
    }
  }, [isEdit, id, kind, name, dirty, applyRecord, refreshable, resetRelations]);

  // Live refresh (#244): when *this* open record changes elsewhere, reflect it — with no unsaved
  // edits, refetch and update the fields in place; with unsaved edits, don't clobber: raise a
  // non-destructive banner offering a one-click reload. A change that names no records (a command's
  // refresh, a create) refreshes a clean form quietly and leaves a draft alone. Create/duplicate
  // forms have no id to reconcile.
  useEntityEvents(isEdit && id ? { kind, name, id } : null, (ids) => {
    if (ids || !dirty.isDirty()) void refetch(true);
  });

  // A line with nothing in it stays on screen and is not sent.
  const isSentRow = useCallback((ts: TabularSectionMeta, row: EntityRecord) =>
    (isEdit && row.id != null && ts.attributes.some((attr) => attr.readOnly)) ||
    ts.attributes.some((a) => !a.readOnly && row[a.fieldName] !== null && row[a.fieldName] !== undefined && row[a.fieldName] !== ""),
  [isEdit]);
  // The request body a save (or a dry-run validate) sends: the field state plus each tabular
  // section as rows keyed by fieldName (what insertTabularSections reads server-side).
  const buildPayload = useCallback((): EntityRecord => {
    const payload = { ...data };
    for (const attr of meta.attributes) {
      if (attr.readOnly) delete payload[attr.fieldName];
    }
    // A document's date travels only when it was set: a blank one is the server's to fill.
    if (kind === "documents" && (!payload.date || payload.date === canonicalTemporalSeed(record?.date, "LocalDateTime"))) {
      delete payload.date;
    }
    for (const ts of sections) {
      const trackRowId = isEdit && ts.attributes.some((attr) => attr.readOnly);
      const rows = (rowsBySection[ts.name] ?? [])
        .filter((row) => isSentRow(ts, row))
        .map((row) => {
          const out: EntityRecord = {};
          if (trackRowId) out.id = row.id ?? null;
          for (const a of ts.attributes) {
            if (a.readOnly) continue;
            const v = row[a.fieldName];
            // Only a matched row can keep its stored secret across a section replacement.
            if (a.secret && trackRowId && row.id != null && !v) {
              out[a.fieldName] = SECRET_SET;
              continue;
            }
            // Booleans map to primitive columns — always send true/false, never null.
            out[a.fieldName] = /^(boolean|Boolean)$/.test(a.javaType) ? v === true : v ?? null;
          }
          return out;
        });
      payload[ts.name] = rows;
    }
    return payload;
  }, [data, isEdit, kind, record?.date, meta.attributes, sections, rowsBySection, isSentRow]);

  const formValidations = meta.formValidations ?? [];
  const asyncDependencyKey = JSON.stringify(
    formValidations.map((validation) => {
      const payload = buildPayload();
      return [
        validation.key,
        validation.dependencies.length
          ? validation.dependencies.map((path) => valueAtDependency(payload, path))
          : payload,
      ];
    })
  );

  // Each authored validator owns its debounce and stale-response sequence. A dependency change
  // clears that validator's previous messages immediately; unrelated values are excluded from the
  // fingerprint and therefore do not trigger a request.
  useEffect(() => {
    if (readOnly || formValidations.length === 0) return;
    const payload = buildPayload();
    const timers = formValidations.map((validation) => {
      const seq = (asyncValidateSeq.current[validation.key] ?? 0) + 1;
      asyncValidateSeq.current[validation.key] = seq;
      setAsyncFeedbackByKey((prev) =>
        prev[validation.key] ? { ...prev, [validation.key]: [] } : prev
      );
      return window.setTimeout(() => {
        api
          .runCheck(kind, name, validation.key, isEdit ? id : null, payload)
          .then((feedback) => {
            if (asyncValidateSeq.current[validation.key] !== seq) return;
            setAsyncFeedbackByKey((prev) => ({ ...prev, [validation.key]: feedback }));
          })
          .catch(() => {
            /* advisory endpoint; the authoritative save path remains unchanged */
          });
      }, Math.max(0, validation.debounceMillis ?? 250));
    });
    return () => timers.forEach(window.clearTimeout);
    // asyncDependencyKey intentionally represents only declared dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asyncDependencyKey, readOnly, kind, name, isEdit, id]);

  const asyncFeedback = Object.values(asyncFeedbackByKey).flat();
  const feedbackFor = (field: string) => asyncFeedback.filter((item) => item.field === field);
  const asyncFormFeedback = asyncFeedback.filter((item) => !item.field);

  // Live server validation: after a pause in editing, dry-run the full write lifecycle server-side
  // (constraints + hooks + Validated business rules — e.g. a Java conflict check on a time slot)
  // and paint the verdict inline, without waiting for Save. Only fires once the user has actually
  // edited something; a stale (out-of-order) response is dropped via validateSeq. Errors are
  // swallowed — this is advisory; the save path re-checks authoritatively.
  useEffect(() => {
    if (readOnly || !dirty.isDirty()) return;
    validateTimer.current = setTimeout(() => {
      validateTimer.current = null;
      const seq = ++validateSeq.current;
      api
        .validateRecord(kind, name, isEdit ? id : null, buildPayload())
        .then((report) => {
          if (seq !== validateSeq.current) return;
          const mapped: Record<string, string> = {};
          for (const [field, messages] of Object.entries(report.fieldErrors ?? {})) {
            mapped[field] = Array.isArray(messages) ? messages[0] : String(messages);
          }
          setServerErrors(mapped);
          setServerFormErrors(report.formErrors ?? []);
        })
        .catch(() => {
          /* background check; Save re-validates for real */
        });
    }, 500);
    return () => {
      if (validateTimer.current !== null) {
        clearTimeout(validateTimer.current);
        validateTimer.current = null;
      }
    };
  }, [data, rowsBySection, readOnly, formPath, kind, name, isEdit, id, buildPayload]);

  // Validate every attribute field against its constraints; returns key -> message.
  const validateAll = (): Record<string, string> => {
    const errs: Record<string, string> = {};
    for (const f of fields) {
      if (f.kind !== "attr" || f.attr.readOnly) continue;
      const msg = validateField(f.attr, data[f.key], t);
      if (msg) errs[f.key] = msg;
    }
    return errs;
  };

  const clearErrors = (matches: (key: string) => boolean) => setErrors((prev) =>
    Object.keys(prev).some(matches) ? Object.fromEntries(Object.entries(prev).filter(([key]) => !matches(key))) : prev);
  const replaceRows = (section: string, rows: EntityRecord[]) => {
    dirty.mark();
    rowRevisions.current[section] = (rowRevisions.current[section] ?? 0) + 1;
    // Line errors are addressed by row number, which adding or removing a row shifts.
    clearErrors((key) => key.startsWith(`${section}[`));
    setRowsBySection((prev) => ({ ...prev, [section]: rows }));
  };
  const setCell = (section: string, idx: number, key: string, value: unknown) => {
    const attributes = presentedMeta().tabularSections?.find((ts) => ts.name === section)?.attributes ?? [];
    if (attributes.some((attr) => attr.fieldName === key && attr.readOnly)) return;
    dirty.mark();
    // Same-row cascade: a cell other cells' filterBy reads clears them in this row only.
    const changed = new Set([key, ...dependentCells(attributes, key)].map((column) => `${section}[${idx}].${column}`));
    clearErrors((path) => changed.has(path));
    setRowsBySection((prev) => ({
      ...prev,
      [section]: (prev[section] ?? []).map((row, i) => i === idx ? withCell(attributes, row, key, value) : row),
    }));
  };

  // Write sits in the sticky header, so what stopped it can be far off screen: go to the first problem.
  const rootRef = useRef<HTMLDivElement>(null);
  // Not while saving: "Saving…" is another width, and the bar should not change under the finger.
  const titleHasRoom = useRoomForTitle(rootRef, phone && postable && !saving);
  const [failedSaves, setFailedSaves] = useState(0);
  useEffect(() => {
    if (failedSaves) revealFirstError(rootRef.current);
  }, [failedSaves]);

  // Fields whose error a page draws itself, through `useRecordField` or by reading `form.errors`; the
  // standard ones are marked in the DOM.
  const boundFields = new Set<string>();
  let readsAllErrors = false;
  /** The messages of a failed save that no field on screen shows: they go to the form's banner. */
  const unplacedMessages = (failed: Record<string, string>) => {
    const root = rootRef.current;
    if (!root || readsAllErrors) return [];
    const shown = new Set([...root.querySelectorAll<HTMLElement>("[data-onno-field]")].map((node) => node.dataset.onnoField));
    return Object.entries(failed).filter(([path]) => !shown.has(path) && !boundFields.has(path)).map(([path, message]) => {
      const [, section, row, column] = /^([^[]+)\[(\d+)\]\.(.+)$/.exec(path) ?? [];
      const ts = sections.find((candidate) => candidate.name === section);
      const label = ts ? `${ts.label ?? ts.name} ${Number(row) + 1}, ${ts.attributes.find((a) => a.fieldName === column)?.displayName ?? column}`
        : meta.attributes.find((a) => a.fieldName === path)?.displayName;
      return !label || message.includes(label) ? message : `${label}: ${message}`;
    });
  };

  useDraftHistory({
    state: [data, rowsBySection, relationState.drafts],
    enabled: !readOnly && !saving,
    root: rootRef,
    dirty,
    restore: ([fields, rows, links]) => {
      setData(fields);
      setRowsBySection(rows);
      relationState.setDrafts(links);
      // Row numbers move: messages about lines, and the editors' own "undo remove", are about other rows now.
      for (const ts of sections) rowRevisions.current[ts.name] = (rowRevisions.current[ts.name] ?? 0) + 1;
      setSectionDraftId((draft) => draft + 1);
      setErrors({});
    },
  });

  const save = async (thenPost = false) => {
    if (readOnly || saving || (thenPost && (!postable || !canPost))) return;
    // Instant client-side check first — don't round-trip a form we already know is invalid.
    const clientErrors = validateAll();
    if (Object.keys(clientErrors).length > 0) {
      cancelPendingValidation();
      setErrors(clientErrors);
      setServerFormErrors(unplacedMessages(clientErrors));
      setFailedSaves((n) => n + 1);
      return;
    }
    // Discard any in-flight or queued live /validate so its older answer cannot clobber Save's result.
    cancelPendingValidation();
    setErrors({});
    setServerErrors({});
    setServerFormErrors([]);
    setSaving(true);
    const sentRevisions = { ...rowRevisions.current };
    // Save and post are one action, and posting cannot be taken back: ⌘Z must not offer the save alone.
    const undo = undoHistory.open();
    // A posted document is saved and reposted in one request: when it cannot be reposted, nothing is
    // saved, and the edits stay in the form to be corrected.
    const reposting = thenPost && isEdit && wasPosted;
    try {
      const payload = buildPayload();
      const related = relationState.payload();
      if (related.length) payload["@relations"] = related;
      // Silent: the form owns a failed save's feedback — inline field errors, or one
      // "Couldn't save" toast in the catch below (#505).
      let saved: EntityRecord;
      if (kind === "documents") {
        saved = isEdit
          ? await (reposting ? api.updateAndRepostDocument : api.updateDocument)(name, id!, payload, { silent: true, undo })
          : await api.createDocument(name, payload, { silent: true, undo });
      } else {
        saved = isEdit
          ? await api.updateCatalogItem(name, id!, payload, { silent: true, undo })
          : await api.createCatalogItem(name, payload, { silent: true, undo });
      }
      const savedId = String(isEdit ? id : saved.id);
      let hidden = isHidden(saved);
      // Confirm the save before posting, so a posting failure reported below is the toast in front.
      // Posting leaves nothing to undo.
      if (isEdit && thenPost) toast.success(t("toast.saved"));
      else if (isEdit) toastUndoable(t("toast.saved"), undo);
      // Post a draft after a successful save when requested. The document is already persisted, so
      // a posting failure (e.g. a validation/balance error) surfaces a toast but the saved
      // record still opens — the user can fix it and post again.
      if (thenPost && !reposting && kind === "documents") {
        try {
          hidden = isHidden(await api.postDocument(name, savedId, { undo }));
        } catch (error) {
          // Reported once: the api layer leaves a network error, field errors or typed feedback
          // to us. The saved record then opens as above.
          notifyError(error);
        }
      }
      undoHistory.close(undo);
      // A picker that waits for this record could not show it, and must not be given a later one.
      if (hidden && !isEdit) quickCreate.cancel(kind, name);
      if (!onScreen.current) {
        // Left while saving: the record is stored, and what is on screen now is not this form's to close.
        if (!isEdit && !quickCreate.consume(kind, name, savedId)) toastUndoable(t("toast.saved"), undo);
        return;
      }
      dirty.clear(); // saved — nothing left for the discard guard to protect
      resetRelations();
      if (hidden) {
        // Stored, but no longer the user's to see: there is no record to show here or to open.
        if (!isEdit) toast.success(t("toast.saved"));
        setSaving(false);
        closeRoute(formPath);
        return;
      }
      if (isEdit) {
        // The record route is the form: keep it open and re-seed from the authoritative saved row.
        applyRecord(saved);
        if (refreshable || (thenPost && kind === "documents")) await refetch(true);
        setSaving(false);
        return;
      }
      // A create that a ref picker is waiting on ("+ New" quick-create) hands the id back to
      // the picker and closes quietly — the user stays on the form they were filling in.
      // Otherwise open the saved record. Either way close the form pane (lists refresh over SSE).
      const pickedUp = quickCreate.consume(kind, name, savedId);
      if (!pickedUp) openRoute(`onno://${kind}/${name}/${savedId}`);
      closeRoute(formPath);
    } catch (e) {
      // A server-side validation error carries per-field messages — map them onto the inputs.
      // Anything else gets one "Couldn't save" toast; the save calls are silent, so the form
      // owns it.
      // A relation row's errors name the join entity's fields, not this form's: toast them.
      const formKeys = new Set([...fields.map((f) => f.key), ...sections.map((ts) => ts.name)]);
      // Form-level errors (several fields together) show in the alert banner under the fields.
      // A line's error is addressed as `items[0].quantity`.
      const ownFieldErrors = e instanceof ApiError && !!e.fieldErrors
        && Object.keys(e.fieldErrors).some((field) => formKeys.has(field.replace(/\[.*$/, "")));
      const formErrors = e instanceof ApiError ? (e.formErrors ?? []) : [];
      if (!onScreen.current) {
        // Nobody is looking at the fields any more, and the record was not saved.
        notifyError(e, { format: (error) => t("form.saveError", { error }) });
      } else if (e instanceof ApiError && (ownFieldErrors || formErrors.length)) {
        // Also discard any /validate started while the save request itself was in flight.
        cancelPendingValidation();
        // The server counts the rows it was sent; blank ones stayed behind, so count them back in.
        const sentRows = Object.fromEntries(sections.map((ts) =>
          [ts.name, (rowsBySection[ts.name] ?? []).flatMap((row, i) => (isSentRow(ts, row) ? [i] : []))]));
        const mapped: Record<string, string> = {};
        // The rows changed while the save was on its way: the message names a line, but no longer a known one.
        const movedOn: string[] = [];
        for (const [field, messages] of Object.entries(e.fieldErrors ?? {})) {
          const message = Array.isArray(messages) ? messages[0] : String(messages);
          const [, lineSection, column] = /^([^[]+)\[\d+\]\.(.+)$/.exec(field) ?? [];
          if (lineSection && rowRevisions.current[lineSection] !== sentRevisions[lineSection]) {
            const ts = sections.find((candidate) => candidate.name === lineSection);
            const label = `${ts?.label ?? lineSection}, ${ts?.attributes.find((a) => a.fieldName === column)?.displayName ?? column}`;
            movedOn.push(`${label}: ${message}`);
            continue;
          }
          const path = field.replace(/^([^[]+)\[(\d+)\]/, (sent, section: string, index: string) => {
            const row = sentRows[section]?.[Number(index)];
            return row === undefined ? sent : `${section}[${row}]`;
          });
          mapped[path] = message;
        }
        setErrors(mapped);
        setServerFormErrors([...formErrors, ...movedOn, ...unplacedMessages(mapped)]);
        setFailedSaves((n) => n + 1);
      } else {
        notifyError(e, { format: (error) => t("form.saveError", { error }) });
      }
      setSaving(false);
    } finally {
      undoHistory.close(undo);
    }
  };

  const cancel = () => {
    // Cancel is an explicit discard — clear the dirty flag first so nothing asks "discard?".
    dirty.clear();
    // Cancelling a create also cancels any ref-picker quick-create waiting on it.
    if (!isEdit) quickCreate.cancel(kind, name);
    closeRoute(formPath);
  };

  // Editing context under the title: the record's code/number + description, so the user
  // always knows *which* supplier/order they're deep inside of. A posted document shows its
  // status pill — re-posting an already-posted document is a different mental act than posting.
  const subtitleParts = isEdit
    ? [shortRecordNumber(record?.code), shortRecordNumber(record?.number), record?.description].filter(
        (v): v is string =>
          typeof v === "string" &&
          v.trim() !== "" &&
          // The title often already carries the number/name ("Orders SO-42"); only surface
          // identity the title doesn't show.
          !title.includes(v)
      )
    : [];

  // Fields with short values (dates, amounts, choices, references) pair up on wide screens; text
  // keeps the full row. The app's `width` overrides either.
  const isHalf = (f: Field) => f.kind === "system" ? f.key === "date"
    : f.attr.width ? f.attr.width === "half" : !f.attr.input && hasShortValue(f.attr);

  // The form's entity, naming the reference fields' owner so the server applies their PickerOptions.
  const owner: PickerOwner = { ownerKind: kind === "documents" ? "document" : "catalog", ownerName: meta.name, ownerId: isEdit ? id ?? undefined : undefined };
  const extensionContext: ExtensionContext = {surface:"entity-form",kind,name,recordId:isEdit ? id : undefined,record:record ?? undefined,permissions:{canWrite:!readOnly},openRecord:(kind,name,id)=>openRoute(`onno://${kind}/${name}/${id}`)};
  const renderFieldRow = (field: Field) => {
    const fieldDisabled = readOnly || (field.kind === "attr" && field.attr.readOnly === true);
    return (
      <fieldset disabled={fieldDisabled} className="contents" data-onno-field={field.key}>
        <FormFieldRow
          field={field}
          disabled={fieldDisabled}
          value={Object.prototype.hasOwnProperty.call(data, field.key) ? data[field.key] : record?.[field.key]}
          error={errors[field.key] ?? (touched.has(field.key) ? serverErrors[field.key] : undefined)}
          feedback={feedbackFor(field.key)}
          filterValues={data}
          documentId={kind === "documents" && isEdit ? id ?? undefined : undefined}
          owner={owner}
          restricted={isRestrictedRef(record, field.key) && data[field.key] == null}
          onChange={(value) => { if (!fieldDisabled) set(field.key, value); }}
        />
      </fieldset>
    );
  };
  const renderFields = (selection?: string[], overrides?: Record<string, FieldCustomization>) => {
    if (overrides) Object.assign(presentation, overrides);
    const customized = presentedMeta();
    const selected = selection ?? form.fieldOrder ?? null;
    const visible = fields.filter((f) => !selected || selected.includes(f.key)).map((f): Field => {
      if (f.kind === "system") return { ...f, label: presentation[f.key]?.label ?? f.label };
      const attr = customized.attributes.find((a) => a.fieldName === f.key) ?? f.attr;
      return { ...f, attr, label: attr.displayName };
    }).filter((f) => f.kind === "system" ? !presentation[f.key]?.hidden && !presentation[f.key]?.hideInForm : f.attr.visibleInForm !== false);
    if (selected) visible.sort((a, b) => selected.indexOf(a.key) - selected.indexOf(b.key));
    const grouped = new Map<string, Field[]>();
    for (const field of visible) {
      const title = field.kind === "attr" ? (field.attr.group ?? "").trim() : "";
      if (!grouped.has(title)) grouped.set(title, []);
      grouped.get(title)!.push(field);
    }
    const groups = Array.from(grouped, ([title, fields]) => ({ title, fields }));
    return <fieldset disabled={readOnly} className="contents">{groups.map((g, gi) => (
        <div
          key={g.title || "__default"}
          className={cn(gi > 0 && "mt-8")}
        >
          {g.title ? (
            <h2 className="mb-4 border-b border-border pb-2 text-sm font-medium text-foreground">{g.title}</h2>
          ) : null}
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            {g.fields.map((f) => (
              <div key={f.key} className={cn(!isHalf(f) && "sm:col-span-2")}>
                {renderFieldRow(f)}
              </div>
            ))}
          </div>
        </div>
      ))}</fieldset>;
  };
  const renderLines = (section?: string, overrides?: Record<string, FieldCustomization>) => {
    if (section && overrides) for (const [key, value] of Object.entries(overrides)) presentation[`${section}.${key}`] = value;
    const selectedSections = (presentedMeta().tabularSections ?? []).filter((ts) => !section || ts.name === section);
    return <>{selectedSections.map((ts) => (
        <TabularSectionEditor
          key={ts.name}
          section={ts}
          draftId={sectionDraftId}
          rows={rowsBySection[ts.name] ?? []}
          readOnly={readOnly}
          headerValues={data}
          documentId={isEdit ? id ?? undefined : undefined}
          owner={owner}
          feedback={asyncFeedback}
          errors={errors}
          onRows={(rows) => replaceRows(ts.name, rows)}
          onCell={(idx, key, value) => setCell(ts.name, idx, key, value)}
        />
      ))}{relationState.relations.filter((r) => r.section && (!section || r.key === section)).map((r) => (
        <TabularSectionEditor
          key={`relation:${r.key}`}
          section={r.section!}
          draftId={sectionDraftId}
          allowAdd={!r.viaReadOnly}
          rows={r.rows}
          readOnly={readOnly || r.readOnly || !r.loaded}
          feedback={[]}
          onRows={(rows) => relationState.setRows(r.key, rows)}
          onCell={(idx, key, value) => relationState.setRows(r.key,
            r.rows.map((row, i) => (i === idx ? { ...row, [key]: value } : row)))}
        />
      ))}</>;
  };
  const defaultLayout = <>{renderFields()}{renderLines()}</>;
  const grids = sections.length + relationState.relations.length;
  const renderPage = (children: ReactNode = defaultLayout, options: RecordPageOptions = {}) => {
    const actions = options.commands ? [
      ...presentRecordActions(refreshedHeader?.actions ?? form.actions, options.commands, (key) => t(`action.${key}`)),
      ...(isEdit && id ? commandItems(kind, name, id, refreshedHeader?.commands ?? form.commands ?? [], options.commands as Record<string, CommandPresentation>, refreshedHeader?.record ?? initial) : []),
    ] : headerActions;
    // Beside Write a phone has room for no command: they are all in the ⋯ menu, the prominent ones first.
    const shownActions = !phone ? actions : [...(actions ?? [])].sort((a, b) => Number(a.placement === "menu") - Number(b.placement === "menu"))
      .map((action) => ({ ...action, placement: "menu" as const }));
    const pagePanels = options.panels ?? panels;
    const showHistory = options.history ?? (form.history === true || findEntity(model, `${kind}/${name}`)?.history === true);
    const hasHistory = showHistory && isEdit && !!id;
    const showPost = postable && canPost && (options.commands?.post === "hidden" ? "hidden" : typeof options.commands?.post === "object" ? options.commands.post.placement : postPlacement) !== "hidden";
    // A phone's bar holds the title and the next step. History, and posting again what is posted, are in its ⋯ menu.
    // Post goes there too where the labels of a language would leave the title no room.
    const postInMenu = phone && showPost && (wasPosted || !titleHasRoom);
    const historyButton = hasHistory && !phone ? <RecordHistoryButton key={id} target={{ kind, name, id: id! }} /> : null;
    const phoneItems: RecordMenuItem[] = phone ? [
      ...(postInMenu && !readOnly ? [{ key: "post", label: t(wasPosted ? "action.repost" : "action.post"), icon: <CircleCheck className="size-4" aria-hidden="true" />, disabled: saving, onSelect: () => void save(true) }] : []),
      ...(hasHistory ? [{ key: "history", label: t("history.title"), icon: <History className="size-4" aria-hidden="true" />, onSelect: () => setHistoryOpen(true) }] : []),
    ] : [];
    return (
    <div ref={rootRef} className="w-full min-w-0">
      {/* The record's bar stays while its body scrolls: the title, then what can be done with it.
          Write is the one filled action. A phone has Back for Cancel. The negative margins cover the page's own gutter. */}
      <div data-record-header="" className="sticky top-0 z-20 -mx-4 -mt-4 border-b border-border bg-background px-4 py-2">
        <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 max-md:flex-nowrap max-md:gap-x-2">
          <div data-onno-page-header="" className="flex min-w-0 flex-1 items-center gap-2.5 max-md:flex-col max-md:items-start max-md:justify-center max-md:gap-0.5 md:min-w-[min(100%,14rem)]">
            <h1 className={cn("max-w-full text-base font-medium text-foreground", phone && !wasPosted ? "line-clamp-2 leading-tight" : "truncate")}>{title}</h1>
            {postable && wasPosted ? <Badge tone="success" className="gap-1 text-xs">
              <CircleCheck className="size-3" aria-hidden="true" />
              {t("status.posted")}
            </Badge> : null}
            {subtitleParts.length > 0 ? (
              <p className="min-w-0 truncate text-sm text-muted-foreground">{subtitleParts.join(" · ")}</p>
            ) : null}
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-2 max-md:shrink-0 max-md:flex-nowrap max-md:gap-1.5 max-md:[&_button]:min-h-10 max-md:[&_button]:min-w-10">
            <ExtensionSlot name="entity.form.actions" context={extensionContext} />
            {actions?.length || historyButton || phoneItems.length ? <RecordActions items={shownActions ?? []} beforeMenu={historyButton} menuItems={phoneItems} /> : null}
            {hasHistory && phone ? <RecordHistoryDrawer key={id} target={{ kind, name, id: id! }} open={historyOpen} onOpenChange={setHistoryOpen} /> : null}
            {readOnly ? null : <>
              <Button type="button" variant="ghost" size="sm" className={cn("text-muted-foreground", shellBack && "hidden")} tooltip={false} onClick={cancel} disabled={saving}>
                {t("action.cancel")}
              </Button>
              {showPost && !postInMenu ? (
                <Button type="button" variant="outline" size="sm" tooltip={false} onClick={() => save(true)} disabled={saving}>
                  <CircleCheck className="text-success-text" aria-hidden="true" />
                  {wasPosted ? t("action.repost") : t("action.post")}
                </Button>
              ) : null}
              <Button type="button" size="sm" tooltip={shortcutLabel({ key: "s", mod: true })} aria-keyshortcuts="Meta+S Control+S" onClick={() => save(false)} disabled={saving}>
                {saving ? t("action.saving") : postable || isEdit ? t("action.save") : t("action.create")}
              </Button>
            </>}
          </div>
        </div>
      </div>
      {/* The aside sits beside the form while the pane is wide enough for both, else under it. */}
      {/* `isolate`: a field's own layers (an upload, a timeline) stay under the sticky bar. */}
      <div className={cn("isolate flex w-full flex-wrap gap-x-10 gap-y-8 pb-4 pt-6", grids === 0 && "max-w-5xl", options.className)}>
      <div className={cn("min-w-0 flex-[999_1_min(100%,30rem)]", grids === 0 && "max-w-2xl")}>
      {/* The record changed elsewhere while the user has unsaved edits — offer a non-destructive
          reload rather than silently overwriting their input (#244). Reload re-seeds from the
          stored record, discarding the in-progress edits the user chose to abandon. */}
      {staleExternal ? (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-card border border-warning/30 bg-warning/10 px-4 py-2.5 text-sm">
          <span className="flex min-w-0 items-center gap-2 text-warning-text">
            <RefreshCw className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{t("form.staleChanged")}</span>
          </span>
          <Button type="button" variant="outline" size="toolbar" tooltip={false} className="shrink-0" onClick={() => void refetch()}>
            {t("form.reload")}
          </Button>
        </div>
      ) : null}
      <fieldset disabled={readOnly} className="contents"
        onKeyDown={(event) => {
          // Write sits above the fields, so the keyboard gets its own way to it. Comments, panels, portaled
          // pickers and an editor that handles the key itself are not the record's fields.
          if (event.defaultPrevented || event.nativeEvent.isComposing || !(event.metaKey || event.ctrlKey) || event.altKey
              || event.shiftKey || !matchesKey(event.nativeEvent, "s") || !event.currentTarget.contains(event.target as Node)) return;
          event.preventDefault();
          void save(false);
        }}>
      {children}
      </fieldset>
      {isEdit && id && record && pagePanels.length > 0 ? (
        <RecordPanels
          panels={pagePanels}
          kind={kind}
          name={name}
          id={id}
          record={record}
          readOnly={readOnly}
        />
      ) : null}
      {/* Cross-field rule failures from the live dry-run (e.g. "slot already booked") have no
          single input to attach to — surface them as a quiet form-level notice under the fields. It stays
          there so live validation never pushes the field being typed in; a failed save scrolls to it. */}
      {!readOnly && (serverFormErrors.length > 0 || asyncFormFeedback.length > 0) ? (
        <div
          data-form-error=""
          tabIndex={-1}
          className="mt-4 rounded-card border border-border bg-muted/30 px-4 py-2.5 text-sm outline-none"
          aria-live="polite"
          role={serverFormErrors.length > 0 || asyncFormFeedback.some((f) => f.severity === "ERROR") ? "alert" : "status"}
        >
          {serverFormErrors.map((msg, i) => (
            <p className="text-destructive-text" key={`server-${i}`}>{msg}</p>
          ))}
          <FeedbackMessages feedback={asyncFormFeedback} />
        </div>
      ) : null}
      {options.comments && model?.features.comments && isEdit && id ? <RecordComments kind={kind} name={name} id={id} /> : null}
      </div>
      <ExtensionSlot name="entity.form.aside" context={extensionContext} className="flex-[1_1_17.5rem]" />
      </div>
    </div>
  );
  };
  const setValue = (key: string, value: unknown) => {
    if (readOnly) return;
    if (sections.some((section) => section.name === key)) {
      if (Array.isArray(value)) replaceRows(key, value);
    } else set(key, value);
  };
  const values = { ...record, ...data, ...rowsBySection };
  const bindField = (key: string, options?: FieldCustomization): RecordFieldBinding => {
    if (options) presentation[key] = options;
    boundFields.add(key);
    const customized = presentedMeta();
    const attribute = customized.attributes.find((attr) => attr.fieldName === key) ?? null;
    const section = customized.tabularSections?.find((section) => section.name === key) ?? null;
    const original = fields.find((field) => field.key === key);
    const label = options?.label ?? attribute?.displayName ?? section?.label ?? original?.label ?? key;
    const field: Field | undefined = attribute ? { kind: "attr", key, label, attr: attribute }
      : original?.kind === "system" ? { ...original, label } : undefined;
    const restricted = isRestrictedRef(record, key) && data[key] == null;
    const disabled = readOnly || attribute?.readOnly === true;
    return {
      name: key, label, value: values[key], onChange: (value) => { if (!restricted) setValue(key, value); },
      disabled: disabled || restricted, restricted, required: attribute?.required === true,
      error: errors[key] ?? serverErrors[key], feedback: feedbackFor(key), attribute, section,
      reference: attribute?.isRef && attribute.refTarget && !restricted ? {
        ...referenceProps(attribute, values[key], (value) => setValue(key, value), data, {
          ...owner, fieldPath: key, formValues: data, documentId: kind === "documents" && isEdit ? id ?? undefined : undefined,
        }), disabled,
      } : null,
      renderDefault: () => field ? <fieldset disabled={readOnly} className="contents">{renderFieldRow(field)}</fieldset>
        : section ? renderLines(key) : null,
    };
  };
  const actionIcons = { "circle-check": CircleCheck, "rotate-ccw": RotateCcw, copy: Copy, "trash-2": Trash2, list: List };
  const resolvedActions = headerActions.map((action) => ({ ...action,
    icon: typeof action.icon === "string" ? actionIcons[action.icon as keyof typeof actionIcons] ?? action.icon : action.icon,
  }));
  const pageErrors = new Proxy<Record<string, string>>({ ...serverErrors, ...errors }, {
    get: (all, key) => { boundFields.add(String(key)); return all[key as string]; },
    ownKeys: (all) => { readsAllErrors = true; return Reflect.ownKeys(all); },
  });
  return {
    id: isEdit ? id : null, kind, name, title, meta, canPost: postable && canPost && !readOnly, posted: wasPosted,
    dirty: dirty.isDirty(), stale: staleExternal, actions: resolvedActions,
    cancel, refresh: () => refetch(true), reload: () => refetch(), bindField,
    values, errors: pageErrors, formErrors: serverFormErrors, feedback: asyncFeedback, isNew: !isEdit,
    readOnly, saving, set: setValue, save, defaultLayout, renderFields,
    renderPage: (children, options) => <ReferenceLabelsProvider value={refLabels}>{renderPage(children, options)}</ReferenceLabelsProvider>,
    renderLines: (section, options) => renderLines(section, options),
  };
}

/** The record's comments: apart from the form's state, so typing in a field never redraws the thread. */
const RecordComments = memo(function RecordComments({ kind, name, id }: { kind: FormDescriptor["kind"]; name: string; id: string }) {
  const t = useMessages();
  return <Boundary label={t("comments.title")}><CommentThread target={{ kind, name, id }} /></Boundary>;
});

/** The app's record panels under a saved record's form, each handed the record. */
function RecordPanels({
  panels,
  kind,
  name,
  id,
  record,
  readOnly,
}: {
  panels: RecordPanel[];
  kind: "catalogs" | "documents";
  name: string;
  id: string;
  record: EntityRecord;
  readOnly: boolean;
}) {
  const context = { kind, name, id, data: record, readOnly };
  return (
    <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
      {panels.map(({ component: Panel, title, width }, index) => {
        const half = /^(half|1\/2|50%?)$/i.test((width ?? "").trim());
        return (
          <div key={`${title ?? "panel"}:${index}`} className={cn(!half && "sm:col-span-2")}>
            <ErrorBoundary label={title || "Panel"}>
              <Panel record={context} title={title} />
            </ErrorBoundary>
          </div>
        );
      })}
    </div>
  );
}

// An editable grid for one tabular section: add/remove rows, with each cell rendered by the
// same AttrControl the top-level fields use (so Ref pickers, enum selects, dates and typed
// inputs all behave identically). Only visible-in-form attributes get a column.
export function TabularSectionEditor({
  section, rows, draftId, readOnly, allowAdd = true, headerValues, documentId, owner, feedback, errors, onRows, onCell,
}: {
  section: TabularSectionMeta;
  rows: EntityRecord[];
  draftId?: number;
  readOnly?: boolean;
  allowAdd?: boolean;
  headerValues?: EntityRecord;
  documentId?: string;
  /** The entity whose form holds this section (selects its fields' PickerOptions). */
  owner?: PickerOwner;
  feedback?: FormFeedback[];
  /** Messages of a refused save, keyed by path: `items[0].quantity`. */
  errors?: Record<string, string>;
  onRows: (rows: EntityRecord[]) => void;
  onCell: (idx: number, key: string, value: unknown) => void;
}) {
  const t = useMessages();
  const instanceId = useId();
  const root = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<{ row: number; column: number } | null>(null);
  // Keys belong to editor rows, never to their current index or persisted business values.
  const nextKey = useRef(0);
  const rowKeys = useRef<string[]>([]);
  while (rowKeys.current.length < rows.length) rowKeys.current.push(String(nextKey.current++));
  rowKeys.current.length = rows.length;
  const [removed, setRemoved] = useState<{ row: EntityRecord; index: number; key: string } | null>(null);
  const [pasted, setPasted] = useState<{ taken: number; cleared: number; skipped: number; changed: boolean; before: EntityRecord[] } | null>(null);
  useLayoutEffect(() => { setRemoved(null); setPasted(null); }, [draftId]);
  // Both undos put back old values, so they end with any change made elsewhere: a new header value that
  // the cells depend on, a reload. The header counts by itself, as it may find no cell left to clear.
  const ownChange = useRef(false);
  const changeRows = (next: EntityRecord[]) => { ownChange.current = true; onRows(next); };
  const headerKey = JSON.stringify(section.attributes.filter((a) => !a.readOnly)
    .flatMap((a) => Object.values(a.refFilterBy ?? {})).map((name) => headerValues?.[name] ?? null));
  const seen = useRef({ rows, headerKey });
  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = { rows, headerKey };
    const sameRows = rows.length === before.rows.length && rows.every((row, i) => row === before.rows[i]);
    if (headerKey !== before.headerKey || !sameRows && !ownChange.current) { setRemoved(null); setPasted(null); }
  }, [rows, headerKey]);
  useLayoutEffect(() => { ownChange.current = false; });
  const columns = useMemo(() => section.attributes
    .filter((a) => a.visibleInForm !== false)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), [section]);
  const title = section.label || section.name.charAt(0).toUpperCase() + section.name.slice(1).replace(/_/g, " ");
  const controls = (cell: Element) => Array.from(cell.querySelectorAll<HTMLElement>(
    'input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex="0"]'
    // A date field keeps inputs of its own that Tab never reaches.
  )).filter((el) => el.getAttribute("aria-disabled") !== "true" && !el.matches('input[tabindex="-1"]'));
  const focusCell = (row: number, column: number) => {
    const cell = root.current?.querySelector(`[data-row="${row}"][data-column="${column}"]`);
    const target = cell && controls(cell)[0];
    if (!target) return false;
    target.focus();
    if (target instanceof HTMLInputElement && /^(text|number|email|url|tel)$/.test(target.type)) target.select();
    return true;
  };
  useEffect(() => {
    const destination = pendingFocus.current;
    if (!destination) return;
    pendingFocus.current = null;
    if (destination.column >= 0 && focusCell(destination.row, destination.column)) return;
    // With no editable cells, focus Undo after removal and the restored row's action after undo.
    const fallback = addButton.current ?? undoButton.current
      ?? root.current?.querySelector<HTMLButtonElement>(`[data-remove-row="${destination.row}"]`);
    fallback?.focus();
  });
  const firstEditableColumn = columns.findIndex((c) => !c.readOnly);
  const canAdd = !readOnly && allowAdd && firstEditableColumn >= 0;
  const sizes = useMemo(() => columns.map(lineColumn), [columns]);
  const actions = readOnly ? 0 : canAdd ? 2 : 1;
  const table = lineTableWidth(sizes, actions);
  const grows = sizes.some((size) => size.grow);
  // `fit`: the page scrolls and the header sticks to it. `scroll`: too wide for the pane, so the table
  // scrolls in a frame of its own. `stack`: a phone or a narrow pane gets labelled fields per row.
  const [layout, setLayout] = useState<"fit" | "scroll" | "stack">("fit");
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      if (width) setLayout(width >= table.min ? "fit" : width < 600 ? "stack" : "scroll");
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [table.min]);
  const add = () => {
    if (!canAdd) return;
    setPasted(null);
    pendingFocus.current = { row: rows.length, column: firstEditableColumn };
    changeRows([...rows, {}]);
  };
  const remove = (index: number) => {
    setPasted(null);
    setRemoved({ row: rows[index], index, key: rowKeys.current[index] });
    rowKeys.current.splice(index, 1);
    pendingFocus.current = { row: Math.min(index, rows.length - 2), column: firstEditableColumn };
    changeRows(rows.filter((_, i) => i !== index));
  };
  const undo = () => {
    if (!removed) return;
    const index = Math.min(removed.index, rows.length);
    rowKeys.current.splice(index, 0, removed.key);
    pendingFocus.current = { row: index, column: firstEditableColumn };
    changeRows([...rows.slice(0, index), removed.row, ...rows.slice(index)]);
    setRemoved(null);
  };
  const duplicate = (index: number, column = firstEditableColumn) => {
    if (!canAdd) return;
    // Only what the user could type again: no row id, no locked values, no value that must be unique.
    const copy = Object.fromEntries(section.attributes
      .filter((a) => !a.readOnly && !a.secret && !a.uniqueWithinSection && rows[index][a.fieldName] != null)
      .map((a) => [a.fieldName, rows[index][a.fieldName]]));
    rowKeys.current.splice(index + 1, 0, String(nextKey.current++));
    pendingFocus.current = { row: index + 1, column };
    setPasted(null);
    setRemoved(null);
    changeRows([...rows.slice(0, index + 1), copy, ...rows.slice(index + 1)]);
  };
  /** Focuses the next cell that can be edited, `step` cells on; false past either end. */
  const moveCell = (row: number, column: number, step: 1 | -1): boolean => {
    for (let at = row * columns.length + column + step; at >= 0 && at < rows.length * columns.length; at += step) {
      if (!columns[at % columns.length].readOnly && focusCell(Math.floor(at / columns.length), at % columns.length)) return true;
    }
    return false;
  };
  const onCellKeyDown = (event: KeyboardEvent<HTMLElement>, row: number, column: number) => {
    const target = event.target as HTMLElement;
    // Portaled pickers, multi-line text and IME keep their native key behavior.
    if (readOnly || event.nativeEvent.isComposing || event.altKey || !event.currentTarget.contains(target)) return;
    if (event.metaKey || event.ctrlKey) {
      if (matchesKey(event.nativeEvent, "d") && !event.shiftKey && canAdd) {
        event.preventDefault();
        duplicate(row, column);
      } else if (event.key === "Backspace" && event.shiftKey) {
        event.preventDefault();
        remove(row);
      } else if (event.key === "Enter" && !event.shiftKey) {
        // The button Tab passes by; without one there is nothing to open.
        const open = Array.from(event.currentTarget.querySelectorAll("button")).find((el) => el.getAttribute("aria-label") === t("ref.open"));
        if (open) {
          event.preventDefault();
          open.click();
        }
      }
      return;
    }
    const checkbox = target.getAttribute("role") === "checkbox";
    // A checkbox cancels Enter itself, only so that it does not toggle.
    if (event.defaultPrevented && !(checkbox && event.key === "Enter")) return;
    if (event.key === "Tab") {
      // Between cells only: the clear, open and calendar buttons have keys of their own in the control.
      const stops = controls(event.currentTarget);
      if (!stops.some((el) => el.matches("input, textarea, .onno-field, [role=spinbutton], [role=checkbox], [role=switch]"))) return;
      const main = stops.filter((el) => !el.matches("button:not(.onno-field):not([role=checkbox]):not([role=switch])"));
      const index = main.indexOf(target);
      if (event.shiftKey ? index > 0 : index >= 0 && index < main.length - 1) return;
      if (moveCell(row, column, event.shiftKey ? -1 : 1)) event.preventDefault();
      else if (!event.shiftKey && addButton.current) {
        event.preventDefault();
        addButton.current.focus();
      }
      return;
    }
    const line = target instanceof HTMLInputElement;
    if (event.key === "Enter" && (line || checkbox || target.getAttribute("role") === "spinbutton")) {
      event.preventDefault();
      if (!moveCell(row, column, event.shiftKey ? -1 : 1) && !event.shiftKey) add();
    } else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.shiftKey
        && (line || checkbox || target.getAttribute("aria-haspopup") === "dialog" && target.matches(".onno-field"))) {
      // Also in a number, where the arrows would change the value unnoticed.
      event.preventDefault();
      focusCell(row + (event.key === "ArrowUp" ? -1 : 1), column);
    }
  };
  /** Cells copied from a spreadsheet land from this cell on; rows are added as needed. */
  const onCellPaste = (event: ClipboardEvent<HTMLElement>, row: number, column: number) => {
    const target = event.target as HTMLElement;
    if (readOnly || columns[column].readOnly || event.defaultPrevented || !event.currentTarget.contains(target)) return;
    const text = event.clipboardData.getData("text/plain");
    const cells = parseClipboardCells(text);
    const locale = localeOutsideReact();
    if (cells.length === 1 && cells[0].length === 1) {
      // The control would round a number too long to hold, unnoticed. Text around one stays its business.
      if (target instanceof HTMLInputElement && target.type === "number" && losesNumber(columns[column], cells[0][0], locale)) {
        event.preventDefault();
        setRemoved(null);
        setPasted({ taken: 0, cleared: 0, skipped: 1, changed: false, before: rows });
        return;
      }
      // One value is the control's own business, unless it cannot read it ("1 234,50" in a number).
      const plain = target instanceof HTMLTextAreaElement || target.getAttribute("role") === "spinbutton"
        || (target instanceof HTMLInputElement && (target.type !== "number" || /^\s*-?\d+\s*$/.test(text)));
      const value = plain ? undefined : cellFromText(columns[column], cells[0][0], locale);
      if (value === undefined || !text.trim()) return;
      event.preventDefault();
      editCell(row, columns[column].fieldName, value);
      return;
    }
    // Several lines without columns are one text where the control takes several lines.
    if (target instanceof HTMLTextAreaElement && !text.includes("\t")) return;
    event.preventDefault();
    const next = [...rows];
    let taken = 0;
    let cleared = 0;
    let skipped = 0;
    let changed = false;
    const plain = (value: unknown) => value == null || value === false ? "" : value;
    cells.forEach((line, r) => {
      const at = row + r;
      // Blank lines past the last row add nothing by themselves.
      if (canAdd && at < rows.length + MAX_PASTED_ROWS && line.some((raw) => raw.trim())) while (next.length <= at) next.push({});
      line.forEach((raw, c) => {
        const attr = columns[column + c];
        const value = attr && next[at] ? cellFromText(attr, raw, locale) : undefined;
        if (value === undefined) {
          if (raw.trim()) skipped++;
          return;
        }
        if (raw.trim()) taken++;
        // The value already there: nothing to change, nor to start over in the cells it narrows.
        // A blank cell equals an unset one; a pasted "no" does not, or its new line would count as empty.
        const held = next[at][attr.fieldName];
        if (value === held || !raw.trim() && plain(value) === plain(held)) return;
        next[at] = withCell(section.attributes, next[at], attr.fieldName, value);
        changed = true;
        if (!raw.trim()) cleared++;
      });
    });
    if (changed) changeRows(next);
    setRemoved(null);
    setPasted(taken || cleared || skipped ? { taken, cleared, skipped, changed, before: rows } : null);
  };
  const editCell = (row: number, key: string, value: unknown) => {
    if (pasted) setPasted(null);
    ownChange.current = true;
    onCell(row, key, value);
  };
  const cellProps = (row: number, column: number) => ({
    "data-row": row,
    "data-column": column,
    "data-onno-field": `${section.name}[${row}].${columns[column].fieldName}`,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => onCellKeyDown(event, row, column),
    onPaste: (event: ClipboardEvent<HTMLElement>) => onCellPaste(event, row, column),
  });
  const cellContent = (row: EntityRecord, idx: number, column: number) => {
    const attr = columns[column];
    const cellError = errors?.[`${section.name}[${idx}].${attr.fieldName}`];
    const cellFeedback = feedback?.filter((item) => item.field === `${section.name}.${attr.fieldName}`) ?? [];
    const feedbackId = `${instanceId}-${rowKeys.current[idx]}-${attr.fieldName}`;
    const locked = readOnly || attr.readOnly;
    const value = row[attr.fieldName];
    const boolean = /^(boolean|Boolean)$/.test(attr.javaType);
    return (
      <fieldset disabled={locked} aria-label={t("form.rowField", { row: idx + 1, field: attr.displayName })}
        aria-describedby={cellError || cellFeedback.length ? feedbackId : undefined}
        className={cn("min-w-0", boolean && layout !== "stack" && "[&>div:first-child]:justify-center")}>
        {locked && !boolean && (value == null || value === "") ? (
          // An empty control would still say "Select…" here.
          <div className={cn("flex h-9 items-center px-[13px] text-sm text-muted-foreground", isNumericAttr(attr) && layout !== "stack" && "justify-end")}>—</div>
        ) : (
          <AttrControl
            attr={attr}
            disabled={locked}
            value={value}
            compact
            placeholder={attr.placeholder}
            invalid={!!cellError || feedback?.some(
              (item) => item.field === `${section.name}.${attr.fieldName}` && item.severity === "ERROR"
            )}
            // Row values win over header values, so a cell can cascade on either.
            filterValues={{ ...headerValues, ...row }}
            optionContext={{
              ...owner,
              fieldPath: `${section.name}.${attr.fieldName}`,
              formValues: headerValues ?? {},
              section: section.name,
              rowIndex: idx,
              rowValues: row,
              documentId,
            }}
            excludedIds={
              attr.uniqueWithinSection
                ? rows
                    .filter((_, rowIndex) => rowIndex !== idx)
                    .map((sibling) => sibling[attr.fieldName])
                    .filter((candidate): candidate is string => typeof candidate === "string" && candidate !== "")
                : undefined
            }
            onChange={(v) => { if (!locked) editCell(idx, attr.fieldName, v); }}
          />
        )}
        {(cellError || cellFeedback.length > 0) && <div id={feedbackId} aria-live="polite">
          {cellError ? <p data-form-error="" className={cn("break-words pb-1 text-xs text-destructive-text", layout === "stack" ? "pt-1" : "px-[13px]")}>{cellError}</p> : null}
          <FeedbackMessages feedback={cellFeedback} /></div>}
      </fieldset>
    );
  };
  const columnLabel = (attr: AttributeMeta) => <>
    {attr.displayName}{attr.required && !attr.readOnly && !readOnly && <span aria-hidden="true" className="ml-0.5 text-destructive">*</span>}
    <HintIcon text={attr.hint} size={13} className="ml-1 align-[-2px]" />
  </>;
  // Not in the Tab order, so that Tab goes from cell to cell: ⌘D and ⌘⇧⌫ do the same from the row.
  const rowButtons = (idx: number) => {
    const size = layout === "stack" ? "size-10" : "size-9";
    return <>
      {canAdd && <Button data-duplicate-row={idx} tabIndex={-1} type="button" variant="ghost" size="icon" className={cn(size, "text-muted-foreground")} onClick={() => duplicate(idx)}
        aria-label={t("form.duplicateRow", { row: idx + 1 })} tooltip={`${t("form.duplicateRow", { row: idx + 1 })} (${DUPLICATE_KEYS})`}>
        <Copy className="size-4" />
      </Button>}
      <Button data-remove-row={idx} tabIndex={canAdd ? -1 : undefined} type="button" variant="ghost" size="icon" className={cn(size, "text-muted-foreground hover:text-destructive")} onClick={() => remove(idx)}
        aria-label={t("form.removeRow", { row: idx + 1 })} tooltip={`${t("form.removeRow", { row: idx + 1 })} (${REMOVE_KEYS})`}>
        <Trash2 className="size-4" />
      </Button>
    </>;
  };
  const scroll = layout === "scroll";
  // In a table that scrolls sideways the row number and the first column stay in sight.
  const frozen = (left: string) => scroll && cn("sticky z-[1] bg-background", left);

  return (
    <div ref={root} className="onno-lines mt-8 min-w-0">
      <div className="flex min-h-8 flex-wrap items-center gap-2 pb-2">
        <h2 className="flex shrink-0 items-center gap-2 whitespace-nowrap text-sm font-medium">
          {title}<span className="text-xs font-normal tabular-nums text-muted-foreground">{rows.length}</span>
        </h2>
        {canAdd && layout !== "stack" && <HintIcon text={t("form.tabularKeyboardHint", { open: OPEN_KEYS, duplicate: DUPLICATE_KEYS, remove: REMOVE_KEYS })} size={13} />}
      </div>
      {rows.length === 0 ? (
        <div className="border-y border-border py-6 text-sm text-muted-foreground">
          {t(canAdd ? "form.tabularEmptyHint" : "empty.noRows")}
        </div>
      ) : layout === "stack" ? (
        <ol aria-label={title} className="divide-y divide-border border-y border-border">
          {rows.map((row, idx) => (
            <li key={rowKeys.current[idx]} className="py-3">
              <div className="flex min-h-6 items-center justify-between">
                <span className="text-xs font-medium tabular-nums text-muted-foreground">{idx + 1}</span>
                {!readOnly && <div className="-my-2 -mr-2 flex">{rowButtons(idx)}</div>}
              </div>
              <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-3">
                {columns.map((attr, column) => (
                  <div key={attr.fieldName} {...cellProps(idx, column)} className={cn("min-w-0", (sizes[column].grow || sizes[column].width > 200) && "col-span-2")}>
                    <div className="mb-1 break-words text-xs text-muted-foreground">{columnLabel(attr)}</div>
                    {cellContent(row, idx, column)}
                  </div>
                ))}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        // A frame with a height only where it has to scroll sideways: its scrollbar stays in reach.
        <div className={cn("border-y border-border", scroll && "max-h-[min(40rem,75dvh)] overflow-auto overscroll-x-contain")} style={{ maxWidth: table.max }}>
          <table className="w-full table-fixed border-separate border-spacing-0 text-sm" style={{ minWidth: scroll ? table.min : undefined }}>
            <caption className="sr-only">{title}</caption>
            <colgroup>
              <col style={{ width: LINE_NUMBER_WIDTH }} />
              {columns.map((attr, i) => <col key={attr.fieldName} style={{ width: sizes[i].grow ? undefined : sizes[i].width }} />)}
              {/* With nothing to take the spare width the columns stay together and it goes after them. */}
              {!grows && <col />}
              {actions > 0 && <col style={{ width: actions * LINE_ACTION_WIDTH + 8 }} />}
            </colgroup>
            <thead data-lines-head="" className={cn("sticky z-10 bg-background [&_th]:border-b [&_th]:border-border", scroll && "top-0")}>
              <tr>
                <th scope="col" className={cn("px-2 py-2 align-bottom text-xs font-medium text-muted-foreground", frozen("left-0"))}>#</th>
                {columns.map((attr, i) => (
                  <th key={attr.fieldName} scope="col" className={cn("break-words px-[15px] py-2 align-bottom text-xs font-medium text-muted-foreground",
                    isNumericAttr(attr) ? "text-right" : /^(boolean|Boolean)$/.test(attr.javaType) ? "px-1 text-center" : "text-left", i === 0 && frozen("left-12"))}>
                    {columnLabel(attr)}
                  </th>
                ))}
                {!grows && <td aria-hidden="true" className="border-b border-border" />}
                {actions > 0 && <th scope="col"><span className="sr-only">{t("form.rowActions")}</span></th>}
              </tr>
            </thead>
            <tbody className="[&>tr+tr>*]:border-t [&>tr+tr>*]:border-border/70">
              {rows.map((row, idx) => (
                <tr key={rowKeys.current[idx]}>
                  <th scope="row" className={cn("px-2 py-0.5 align-top text-xs font-normal tabular-nums text-muted-foreground", frozen("left-0"))}>
                    <span className="flex h-9 items-center justify-center">{idx + 1}</span>
                  </th>
                  {columns.map((attr, column) => (
                    <td key={attr.fieldName} {...cellProps(idx, column)}
                      data-numeric={isNumericAttr(attr) || undefined}
                      data-missing={(attr.required && !attr.readOnly && !readOnly && (row[attr.fieldName] == null || row[attr.fieldName] === "")) || undefined}
                      className={cn("px-0.5 py-0.5 align-top", column === 0 && frozen("left-12"))}>
                      {cellContent(row, idx, column)}
                    </td>
                  ))}
                  {!grows && <td aria-hidden="true" />}
                  {actions > 0 && <td className="px-1 py-0.5 align-top"><div className="flex">{rowButtons(idx)}</div></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!readOnly && (canAdd || removed || pasted) && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2">
        {canAdd && <Button ref={addButton} type="button" variant="ghost" size="toolbar" className={cn("-ml-3", layout === "stack" && "h-10")} tooltip={t("tooltip.form.addRow")} onClick={add}
          onKeyDown={(event) => {
            if (event.key === "Tab" && event.shiftKey && moveCell(rows.length, 0, -1)) event.preventDefault();
          }}>
          <Plus className="size-4" />{t("action.addRow")}
        </Button>}
        {removed && <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span role="status">{t("form.rowRemoved")}</span>
          <Button ref={undoButton} type="button" variant="ghost" size="toolbar" tooltip={t("tooltip.form.undoRemoveRow")} onClick={undo}><Undo2 className="size-4" />{t("form.undoRemoveRow")}</Button>
        </div>}
        {pasted && <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span role="status">{pasted.taken || pasted.skipped
            ? t(pasted.skipped ? "form.pastedPartly" : "form.pasted", { count: pasted.taken, skipped: pasted.skipped })
            : t("form.pastedBlank", { count: pasted.cleared })}</span>
          {pasted.changed && <Button type="button" variant="ghost" size="toolbar" tooltip={t("tooltip.form.undoPaste")}
            onClick={() => { rowKeys.current.length = pasted.before.length; changeRows(pasted.before); setPasted(null); addButton.current?.focus(); }}><Undo2 className="size-4" />{t("form.undoPaste")}</Button>}
        </div>}
      </div>}
    </div>
  );
}

/** Each row is a set of live controls, so one paste cannot add any number of them. */
const MAX_PASTED_ROWS = 300;
const OPEN_KEYS = shortcutLabel({ mod: true, key: "Enter" });
const DUPLICATE_KEYS = shortcutLabel({ mod: true, key: "D" });
const REMOVE_KEYS = shortcutLabel({ mod: true, shift: true, key: "Backspace" }).replace("⇧Backspace", "⇧⌫");

const isNumericAttr = (attr: AttributeMeta) => !attr.isRef && !attr.isEnum && isNumeric(attr.javaType);

const SHORT_TYPES = /^(?:LocalDate|LocalDateTime|LocalTime|Instant|BigDecimal|Integer|int|Long|long|Double|double)$/;

/** Whether a field's control needs only half a row: a reference, a choice, a date or a number. */
function hasShortValue(attr: AttributeMeta): boolean {
  return attr.isRef || attr.isEnum || SHORT_TYPES.test(attr.javaType.split(".").pop() ?? "");
}

function FormFieldRow({
  field,
  value,
  error,
  feedback = [],
  filterValues,
  documentId,
  owner,
  restricted,
  disabled = false,
  onChange,
}: {
  field: Field;
  value: unknown;
  error?: string;
  feedback?: FormFeedback[];
  /** The form's current values, for a ref field's cascading `filterBy`. */
  filterValues?: EntityRecord;
  documentId?: string;
  owner?: PickerOwner;
  /** A ref whose target the viewer may not read: rendered as a locked chip, never submitted. */
  restricted?: boolean;
  disabled?: boolean;
  onChange: (value: unknown) => void;
}) {
  const t = useMessages();
  const fieldDisabled = disabled || (field.kind === "attr" && field.attr.readOnly === true);
  const required = field.kind === "attr" && field.attr.required && !field.attr.readOnly;
  const placeholder = field.kind === "attr" ? field.attr.placeholder : undefined;
  const hint = field.kind === "attr" ? field.attr.hint : field.key === "date" && !documentId ? t("form.documentDate.hint") : undefined;
  const invalid = !!error || feedback.some((item) => item.severity === "ERROR");
  // Unique per form: two records of one entity can be open side by side.
  const fieldId = useId();
  const labelId = `${fieldId}-label`;
  const feedbackId = `${fieldId}-feedback`;
  const control =
    field.kind === "system" && field.key === "date" ? (
      <DateTimePicker
        value={(value as string) ?? ""}
        onChange={onChange}
        aria-label={field.label}
        // A new document may leave it to the server (the hint says so); a saved one keeps a date.
        isRequired={!!documentId}
        isDisabled={fieldDisabled}
        isInvalid={invalid}
      />
    ) : field.kind === "system" ? (
      <Input
        id={fieldId}
        disabled={fieldDisabled}
        aria-invalid={invalid}
        className={cn(invalid && "border-destructive focus-visible:ring-destructive")}
        value={(value as string) ?? ""}
        onChange={(e) => onChange(e.target.value)}
      />
    ) : (
      <AttrControl
        attr={field.attr}
        id={fieldId}
        labelId={labelId}
        disabled={fieldDisabled}
        value={value}
        restricted={restricted}
        invalid={invalid}
        placeholder={placeholder}
        filterValues={filterValues}
        optionContext={
          field.kind === "attr"
            ? {
                ...owner,
                fieldPath: field.attr.fieldName,
                formValues: filterValues ?? {},
                documentId,
              }
            : undefined
        }
        onChange={onChange}
      />
    );

  // Booleans: a settings-style switch (label left, toggle right) with `input: "switch"`,
  // otherwise an inline checkbox that owns its label.
  if (field.kind === "attr" && /^(boolean|Boolean)$/.test(field.attr.javaType)) {
    if (field.attr.input === "switch") {
      return (
        <div role="group" aria-describedby={feedbackId}>
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-1.5">
              <Label id={labelId} htmlFor={fieldId}>{field.label}</Label>
              <HintIcon text={hint} size={13} />
            </div>
            <Switch id={fieldId} disabled={fieldDisabled} checked={!!value} onCheckedChange={(v) => onChange(v === true)} />
          </div>
          <div id={feedbackId} aria-live="polite">
            {error ? <p data-form-error="" className="mt-1 text-xs text-destructive-text">{error}</p> : null}
            <FeedbackMessages feedback={feedback.filter((item) => item.message !== error)} />
          </div>
        </div>
      );
    }
    return (
      <div role="group" aria-describedby={feedbackId}>
        <div className="flex items-center gap-2">
          <Checkbox
            id={fieldId}
            disabled={fieldDisabled}
            checked={!!value}
            onCheckedChange={(v) => onChange(v === true)}
          />
          <Label id={labelId} htmlFor={fieldId}>{field.label}</Label>
          <HintIcon text={hint} size={13} />
        </div>
        <div id={feedbackId} aria-live="polite">
          {error ? <p data-form-error="" className="mt-1 text-xs text-destructive-text">{error}</p> : null}
          <FeedbackMessages feedback={feedback.filter((item) => item.message !== error)} />
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-1.5" role="group" aria-describedby={feedbackId}>
      <div className="flex items-center gap-1.5">
        <Label id={labelId} htmlFor={fieldId} className="min-w-0 break-words leading-tight">
          {field.label}
          {required ? <span aria-hidden="true" className="ml-1 text-destructive">*</span> : null}
        </Label>
        <HintIcon text={hint} size={13} />
      </div>
      {control}
      <div id={feedbackId} aria-live="polite">
        {error ? <p data-form-error="" className="text-xs text-destructive-text">{error}</p> : null}
        <FeedbackMessages feedback={feedback.filter((item) => item.message !== error)} />
      </div>
    </div>
  );
}

function FeedbackMessages({ feedback }: { feedback: FormFeedback[] }) {
  return (
    <>
      {feedback.map((item, index) => (
        <p
          key={`${item.severity}-${item.field}-${index}`}
          className={cn(
            "mt-1 text-xs",
            item.severity === "ERROR" && "text-destructive-text",
            item.severity === "WARNING" && "text-warning-text",
            item.severity === "INFO" && "text-info-text"
          )}
        >
          {item.message}
        </p>
      ))}
    </>
  );
}

function AttrControl({
  attr,
  id,
  labelId,
  value,
  onChange,
  invalid,
  placeholder,
  compact,
  filterValues,
  optionContext,
  excludedIds,
  restricted,
  disabled = false,
}: {
  attr: AttributeMeta;
  /** The control's id and its label's, where a `<Label>` names it. */
  id?: string;
  labelId?: string;
  value: unknown;
  /** A ref the viewer may not read (see RestrictedRef). */
  restricted?: boolean;
  disabled?: boolean;
  onChange: (value: unknown) => void;
  invalid?: boolean;
  placeholder?: string;
  /** Grid-cell rendering (tabular sections): keep multi-line controls to a single-row height. */
  compact?: boolean;
  /** Current form/row values, for attr.refFilterBy's sources. */
  filterValues?: EntityRecord;
  /** The field's owner and live form/row state, for the field's server-side PickerOptions. */
  optionContext?: Partial<PickerOwner> & {
    fieldPath: string;
    formValues: EntityRecord;
    section?: string;
    rowIndex?: number;
    rowValues?: EntityRecord;
    documentId?: string;
  };
  excludedIds?: string[];
}) {
  const t = useMessages();
  const controlDisabled = disabled || attr.readOnly === true;
  const invalidCls = invalid ? "border-destructive focus-visible:ring-destructive" : undefined;
  if (/^(boolean|Boolean)$/.test(attr.javaType)) {
    const isSwitch = attr.input === "switch";
    return (
      <div className="flex h-9 items-center">
        {isSwitch ? (
          <Switch disabled={controlDisabled} checked={!!value} onCheckedChange={(v) => onChange(v === true)} />
        ) : (
          <Checkbox disabled={controlDisabled} checked={!!value} onCheckedChange={(v) => onChange(v === true)} />
        )}
      </div>
    );
  }

  // The map input wins over the type-based control. The editor stores a GeoJSON FeatureCollection
  // containing points, paths, or areas in a String attribute.
  if (attr.input === "map") {
    return <MapEditor disabled={controlDisabled} value={value as string | undefined} onChange={onChange} />;
  }

  // Media inputs stream the chosen file to POST /api/media and store only the returned reference
  // URL — so a plain String attribute holds it (no base64-sized TEXT). "avatar" is a small round
  // image variant; "images" stores several URLs newline-joined; "file" takes any type.
  const mediaInput = MEDIA_INPUTS.includes(attr.input ?? "");
  const mediaOwner = optionContext?.ownerId && optionContext.ownerKind && optionContext.ownerName
    ? { kind: optionContext.ownerKind === "document" ? "documents" as const : "catalogs" as const,
        name: optionContext.ownerName, id: optionContext.ownerId } : undefined;
  if (mediaInput && !mediaOwner) return <p className="text-sm text-muted-foreground">{t("form.saveBeforeUpload")}</p>;
  if (attr.input === "images") {
    return <GalleryPicker disabled={controlDisabled} owner={mediaOwner!} value={value as string | undefined} onChange={onChange} />;
  }
  if (attr.input === "image" || attr.input === "avatar") {
    return <ImagePicker disabled={controlDisabled} owner={mediaOwner!} variant={attr.input === "avatar" ? "avatar" : "image"} value={value as string | undefined} onChange={onChange} />;
  }
  if (attr.input === "file") {
    return <FilePicker disabled={controlDisabled} owner={mediaOwner!} value={value as string | undefined} onChange={onChange} />;
  }
  if (attr.input === "color") {
    return (
      <ColorPicker
        disabled={controlDisabled}
        value={(value as string | undefined) ?? ""}
        onChange={onChange}
        invalid={invalid}
        placeholder={placeholder}
      />
    );
  }

  if (restricted && (attr.isRef || attr.isPolymorphicRef)) {
    return (
      <div className="flex h-9 items-center">
        <RestrictedRef />
      </div>
    );
  }

  if (attr.isPolymorphicRef && attr.refTargets?.length) {
    return (
      <PolymorphicRefInput
        attr={attr}
        disabled={controlDisabled}
        value={value as string | undefined}
        invalid={invalid}
        onChange={onChange}
      />
    );
  }

  if (attr.isRef && attr.refTarget) {
    return (
      <RefSelect
        {...referenceProps(attr, value, onChange, filterValues, optionContext, excludedIds)}
        id={id}
        aria-labelledby={labelId}
        disabled={controlDisabled}
        invalid={invalid}
      />
    );
  }

  if (attr.isEnum && attr.enumValues) {
    const selected = attr.enumValues.find((option) => option.id === value);
    const selectedLabel = selected ? selected.label ?? selected.name : undefined;
    return (
      <Select
        disabled={controlDisabled}
        value={(value as string | null | undefined) ?? ""}
        onValueChange={(next) => onChange(next === NO_SELECTION_VALUE ? null : next)}
      >
        <SelectTrigger id={id} aria-invalid={invalid || undefined} aria-required={attr.required || undefined} aria-label={attr.displayName}
          onClear={attr.required ? undefined : selected ? () => onChange(null) : null}>
          {/* The label is given, not read from the option: on a phone the options mount only once opened. */}
          <SelectValue placeholder={placeholder || t("form.select", { name: attr.displayName })}>
            {selected ? <OptionLabel color={selected.color}>{selectedLabel}</OptionLabel> : undefined}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {!attr.required ? (
            <SelectItem value={NO_SELECTION_VALUE}>{t("form.noSelection")}</SelectItem>
          ) : null}
          {attr.enumValues.map(({ id, label, name, color }) => (
            <SelectItem key={id} value={id}><OptionLabel color={color}>{label ?? name}</OptionLabel></SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  if (attr.secret) {
    // Write-only password control. Never seeded from the loaded value; leaving it blank on
    // edit keeps the stored secret unchanged (the field is simply omitted from the save).
    return (
      <Input
        id={id}
        type="password"
        disabled={controlDisabled}
        autoComplete="new-password"
        aria-invalid={invalid}
        className={invalidCls}
        maxLength={attr.length > 0 ? attr.length : undefined}
        placeholder={placeholder || t("form.secretPlaceholder")}
        value={(value as string) ?? ""}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  if (attr.javaType === "LocalTime") {
    return (
      <TimePicker
        value={(value as string) ?? ""}
        onChange={onChange}
        aria-label={attr.displayName}
        isRequired={attr.required}
        isDisabled={controlDisabled}
        isInvalid={invalid}
      />
    );
  }

  if (attr.javaType === "Instant") {
    return (
      <InstantPicker
        value={(value as string) ?? ""}
        onChange={onChange}
        aria-label={attr.displayName}
        isRequired={attr.required}
        isDisabled={controlDisabled}
        isInvalid={invalid}
      />
    );
  }

  if (attr.javaType === "LocalDate" || attr.javaType === "LocalDateTime") {
    const Picker = attr.javaType === "LocalDateTime" ? DateTimePicker : DatePicker;
    return (
      <Picker
        value={(value as string) ?? ""}
        onChange={onChange}
        aria-label={attr.displayName}
        isRequired={attr.required}
        isDisabled={controlDisabled}
        isInvalid={invalid}
      />
    );
  }

  // Multi-line text: `input: "textarea"`, or any String long enough (length > 1000, or unbounded)
  // that a single-line input clearly wasn't meant — notes, addresses, comments.
  const longText =
    attr.javaType === "String" && !attr.input && (attr.length <= 0 || attr.length > 1000);
  if (attr.input === "textarea" || longText) {
    return (
      <Textarea
        id={id}
        aria-required={attr.required || undefined}
        rows={compact ? 1 : 4}
        disabled={controlDisabled}
        aria-invalid={invalid}
        // One line is as tall as the other cells; the cell grows with the text.
        className={cn(invalidCls, compact && "max-h-40 min-h-9 resize-none py-[7px] [field-sizing:content]")}
        placeholder={placeholder || undefined}
        maxLength={maxLengthOf(attr)}
        value={(value as string) ?? ""}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  const numeric = isNumeric(attr.javaType);
  return (
    <Input
      id={id}
      aria-required={attr.required || undefined}
      type={numeric ? "number" : "text"}
      disabled={controlDisabled}
      aria-invalid={invalid}
      className={invalidCls}
      placeholder={placeholder || undefined}
      step={numeric && attr.scale > 0 ? Math.pow(10, -attr.scale).toString() : undefined}
      min={numeric && attr.min != null ? attr.min : undefined}
      max={numeric && attr.max != null ? attr.max : undefined}
      maxLength={numeric ? undefined : maxLengthOf(attr)}
      value={(value as string) ?? ""}
      onChange={(e) => onChange(numeric ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value)}
    />
  );
}

function PolymorphicRefInput({
  attr,
  value,
  disabled = false,
  invalid,
  onChange,
}: {
  attr: AttributeMeta;
  value?: string;
  disabled?: boolean;
  invalid?: boolean;
  onChange: (value: unknown) => void;
}) {
  const t = useMessages();
  const targets = attr.refTargets ?? [];
  const separator = value?.lastIndexOf("|") ?? -1;
  const encodedType = separator > 0 ? value!.slice(0, separator) : "";
  const encodedId = separator > 0 ? value!.slice(separator + 1) : undefined;
  const [targetType, setTargetType] = useState(
    targets.some((target) => target.javaType === encodedType)
      ? encodedType
      : targets[0]?.javaType ?? ""
  );

  useEffect(() => {
    if (encodedType && encodedType !== targetType) {
      setTargetType(encodedType);
    }
  }, [encodedType, targetType]);

  const target = targets.find((candidate) => candidate.javaType === targetType) ?? targets[0];
  if (!target) return null;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(8rem,0.75fr)_minmax(0,1.25fr)] gap-2">
      <Select
        disabled={disabled}
        value={target.javaType}
        onValueChange={(next) => {
          setTargetType(next);
          onChange(null);
        }}
      >
        <SelectTrigger>
          {/* The label is given, not read from the option: on a phone the options mount only once opened. */}
          <SelectValue placeholder={t("form.select", { name: attr.displayName })}>{target.title || target.name}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {targets.map((candidate) => (
            <SelectItem key={candidate.javaType} value={candidate.javaType}>
              {candidate.title || candidate.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <RefSelect
        key={target.javaType}
        disabled={disabled}
        invalid={invalid}
        targetName={target.name}
        refKind={target.kind}
        value={encodedType === target.javaType ? encodedId : undefined}
        clearable={!attr.required}
        showAll={false}
        onChange={(id) => onChange(id ? `${target.javaType}|${id}` : null)}
      />
    </div>
  );
}

/** The entity whose form holds a reference field (see RefOptionSearch). */
type PickerOwner = { ownerKind: "catalog" | "document"; ownerName: string; ownerId?: string };

/**
 * The record commands as header items: hidden ones dropped, `primary` ones as prominent inline
 * buttons, the rest (`menu`, `row`) in the overflow menu. A per-record icon reads the saved record.
 */
function commandItems(
  kind: string,
  name: string,
  id: string,
  commands: CommandDescriptor[],
  presentation: Record<string, CommandPresentation> | undefined,
  record: EntityRecord | null,
): RecordAction[] {
  return presentCommands(commands, presentation)
    .filter((c) => c.target !== "collection" && c.placement !== "hidden")
    .map((c) => ({
      label: c.title,
      icon: commandIcon(c, record),
      url: `onno://command/${kind}/${name}/${c.key}/${id}`,
      tone: c.placement === "primary" ? "accent" : "normal",
      placement: c.placement === "primary" ? "primary" : "menu",
      disabled: c.enabled === false,
      description: c.description,
      form: c.form,
      dynamicForm: c.dynamicForm,
      group: c.group,
    }));
}

/**
 * A record form's heading, from the entity's title and the record: "New Orders" ("New order" with the
 * customization's `singular`),
 * "Duplicate Orders", a catalog item's description (else its code), a document's "Orders SO-42".
 */
export function formTitle(form: FormDescriptor, t: Translate, values: EntityRecord | null = form.initial): string {
  const title = form.meta.title || form.meta.name;
  if (form.duplicate) return t("form.duplicateTitle", { name: form.singular ?? title });
  if (!form.id) return t("form.newTitle", { name: form.singular ?? title });
  const entity = form.singular ? form.singular.charAt(0).toLocaleUpperCase() + form.singular.slice(1) : title;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));
  if (form.kind === "catalogs") return text(values?.description) || shortRecordNumber(text(values?.code)) || entity;
  return [entity, shortRecordNumber(text(values?.number))].filter(Boolean).join(" ");
}
