import { Button, openRecord, useModel } from "@onno/ui";
import { Plus } from "@onno/ui/icons";

export function NewOrderButton() {
  const canCreate = useModel()?.entities.find(
    (entity) => entity.logicalName === "Orders",
  )?.canWrite;
  if (!canCreate) return null;
  return (
    <Button tooltip={false} onClick={() => openRecord("Orders")}>
      <Plus size={15} /> New order
    </Button>
  );
}
