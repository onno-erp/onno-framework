import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Badge, Button, Input, Label, RecordActions, RecordField, RecordFields, RecordLines, type RecordFormState } from "@onno/ui";
import { RecordFormHost } from "./record-host";

/**
 * The parts a custom record page is built from. `RecordFields` draws header fields (`fields`
 * picks and orders them, `overrides` restyles them on this page only); `RecordLines` draws one
 * tabular section's editor; `RecordField` binds a single field to the standard editor or to your
 * own control; `RecordActions` draws the header's action cluster from `form.actions`.
 */
const meta = {
  title: "Records/RecordFields",
  component: RecordFields,
  parameters: { layout: "padded" },
} satisfies Meta<typeof RecordFields>;

export default meta;
type Story = StoryObj<typeof meta>;

const args = { form: undefined as never };

/** Every visible header field, in the model's order. */
export const AllFields: Story = {
  args,
  render: () => <RecordFormHost entity="Books">{(form) => <RecordFields form={form} />}</RecordFormHost>,
};

/** Only the fields named, in that order, one restyled for this page. */
export const PickedAndOverridden: Story = {
  args,
  render: () => (
    <RecordFormHost entity="Orders">
      {(form) => (
        <RecordFields
          form={form}
          fields={["customer", "status", "note"]}
          overrides={{ note: { input: "textarea", label: "Notes for the warehouse", hint: "Shown on the pick list." } }}
        />
      )}
    </RecordFormHost>
  ),
};

/** One tabular section's editor, columns restyled for this page. */
export const Lines: Story = {
  args,
  render: () => (
    <RecordFormHost entity="Orders">
      {(form) => (
        <RecordLines
          form={form}
          section="items"
          overrides={{ book: { label: "Book", openButton: false }, quantity: { label: "Qty" }, unitPrice: { format: { money: "USD" } } }}
        />
      )}
    </RecordFormHost>
  ),
};

/** `RecordField` with the standard editor, and with an app-drawn control over the same binding. */
export const SingleField: Story = {
  args,
  render: () => (
    <RecordFormHost entity="Orders">
      {(form) => (
        <div className="grid max-w-xl gap-4">
          <RecordField form={form} field="customer" />
          <RecordField form={form} field="note">
            {(binding) => (
              <div className="space-y-1">
                <Label htmlFor="note">{binding.label} <Badge variant="secondary">custom control</Badge></Label>
                <Input
                  id="note"
                  value={String(binding.value ?? "")}
                  disabled={binding.disabled}
                  onChange={(e) => binding.onChange(e.target.value as never)}
                />
                {binding.error ? <p className="text-xs text-destructive">{binding.error}</p> : null}
              </div>
            )}
          </RecordField>
        </div>
      )}
    </RecordFormHost>
  ),
};

function FormInspector({ form }: { form: RecordFormState }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <RecordActions items={form.actions} />
        <Button size="toolbar" variant="outline" onClick={() => setShown((v) => !v)}>{shown ? "Hide" : "Show"} form state</Button>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        <Badge variant={form.dirty ? "warning" : "secondary"}>{form.dirty ? "dirty" : "clean"}</Badge>
        <Badge variant="secondary">{form.isNew ? "new" : "saved"}</Badge>
        <Badge variant="secondary">{form.posted ? "posted" : "draft"}</Badge>
        <Badge variant="secondary">{form.readOnly ? "read-only" : "editable"}</Badge>
      </div>
      <RecordFields form={form} fields={["customer", "status"]} />
      {shown ? (
        <pre className="max-h-80 overflow-auto rounded-field border bg-muted p-3 text-xs">
          {JSON.stringify({ id: form.id, kind: form.kind, name: form.name, values: form.values, errors: form.errors }, null, 2)}
        </pre>
      ) : null}
    </div>
  );
}

/** `useRecordForm`'s state (what a custom record page receives as `form`) and its actions cluster. */
export const FormStateAndActions: Story = {
  args,
  render: () => <RecordFormHost entity="Orders">{(form) => <FormInspector form={form} />}</RecordFormHost>,
};
