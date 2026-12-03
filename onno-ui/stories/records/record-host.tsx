import type { ReactNode } from "react";
import { useDefaultView, useRecordForm, useRecords, type FormDescriptor, type RecordFormState } from "@onno/ui";

/**
 * Story plumbing: records come from the recorded bookstore data, never a hard-coded id. These
 * helpers find a real record and build its form the way the default record host does — the
 * server's record view (`GET /api/ui/view/<route>/<id>`) carries the {@link FormDescriptor}, and
 * {@link useRecordForm} turns it into the live form custom record pages receive.
 */

const Waiting = ({ what }: { what: string }) => <p className="p-4 text-sm text-muted-foreground">Loading {what}…</p>;

/** The first record of an entity (its id and route), handed to `children`. */
export function WithFirstRecord({ entity, children }: {
  entity: string;
  children: (record: { id: string; route: string; kind: "catalogs" | "documents"; name: string }) => ReactNode;
}) {
  const records = useRecords(entity, { limit: 1 });
  const row = records.data?.[0];
  const e = records.entity;
  if (!row || !e || e.kind === "registers") return <Waiting what={entity} />;
  return <>{children({ id: String(row.id), route: e.route, kind: e.kind, name: e.name })}</>;
}

/** The form descriptor of a route (`/documents/orders/<id>` or `/documents/orders/new`). */
export function WithFormDescriptor({ path, children }: { path: string; children: (form: FormDescriptor) => ReactNode }) {
  const { view, error } = useDefaultView(path);
  if (error) return <p className="p-4 text-sm text-destructive">The record view failed ({error}).</p>;
  if (!view || !("form" in view)) return <Waiting what="the record" />;
  return <>{children(view.form as unknown as FormDescriptor)}</>;
}

function FormState({ descriptor, children }: { descriptor: FormDescriptor; children: (form: RecordFormState) => ReactNode }) {
  const form = useRecordForm(descriptor);
  return <>{children(form)}</>;
}

/** The live form of an entity's first record — or of a new one with `isNew`. */
export function RecordFormHost({ entity, isNew = false, children }: {
  entity: string;
  isNew?: boolean;
  children: (form: RecordFormState) => ReactNode;
}) {
  return (
    <WithFirstRecord entity={entity}>
      {({ id, route }) => (
        <WithFormDescriptor path={`${route}/${isNew ? "new" : id}`}>
          {(descriptor) => <FormState descriptor={descriptor}>{children}</FormState>}
        </WithFormDescriptor>
      )}
    </WithFirstRecord>
  );
}
