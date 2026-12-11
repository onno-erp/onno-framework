import { useState } from "react";
import { Button, Card, CardContent, HintIcon, Input, Label, Page, Row, toast, useConstant, useSetConstants } from "@onno/ui";
import { PrintTemplates } from "@onno/print";

/** Editing store settings requires the settings.edit permission. */
export function SettingsPage() {
  return (
    <Page title="Settings">
      <Row>
        <StoreNameForm />
        <div />
      </Row>
      <PrintTemplates title="Print templates" hint="Edit the Word and Excel files behind the Print menu." />
    </Page>
  );
}

export function StoreNameForm() {
  const storeName = useConstant("Store Name");
  const save = useSetConstants();
  const [draft, setDraft] = useState<string | null>(null);
  const savedName = typeof storeName.data === "string" ? storeName.data : "";
  const value = draft ?? savedName;
  const canSave = storeName.isSuccess && !save.isPending && value !== savedName;

  return (
    <Card>
      <CardContent className="p-5">
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          if (!canSave) return;
          save.mutate({ "Store Name": value }, {
            onSuccess: async () => {
              await storeName.refetch({ cancelRefetch: false });
              setDraft((current) => current === value ? null : current);
              toast.success("Setting saved");
            },
          });
        }}>
          <div className="flex items-center gap-1.5">
            <Label htmlFor="store-name">Store name</Label>
            <HintIcon text="The trading name of the shop, shown across the app." />
          </div>
          {storeName.isError ? <p role="alert" className="text-sm text-destructive-text">Could not load the store name.</p> : null}
          <div className="flex items-center gap-2">
            <Input id="store-name" value={value} onChange={(event) => setDraft(event.target.value)} disabled={!storeName.isSuccess || save.isPending} />
            <Button type="submit" size="sm" disabled={!canSave} tooltip={false}>{save.isPending ? "Saving…" : "Save"}</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
