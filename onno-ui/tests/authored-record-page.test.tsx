import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { ModelEntity } from "@/lib/app-model";
import { AppConfigProvider, usePageRoute } from "@/lib/app-config";
import { EntityList } from "@/components/pages/page-blocks";
import { appModel } from "./app-shell-fixtures";

const entity = vi.hoisted(() => ({ kind: "documents", name: "receipts", logicalName: "Receipts", title: "Receipts", context: "", route: "/documents/receipts", canWrite: true }));
vi.mock("@/lib/model-store", async (original) => ({ ...await original<typeof import("@/lib/model-store")>(), useModel: () => appModel([entity as ModelEntity]) }));
vi.mock("@/components/entities/record-form", () => ({
  RecordForm: ({ form }: { form: { singular?: string } }) => <h1>New {form.singular ?? "Things"}</h1>,
}));

afterEach(cleanup);


function Screen() {
  const matched = usePageRoute(`${entity.route}/new`);
  if (!matched) return null;
  return <matched.Component path={`${entity.route}/new`} params={matched.params} query={new URLSearchParams()}
    view={{ form: { kind: entity.kind, name: entity.name } } as never} renderDefault={() => null} />;
}

it("calls a record on an app's own page by the entity's singular", async () => {
  const app = { entities: { Receipts: { singular: "thing" } }, pages: [{ record: "Receipts", component: () => null }] };
  render(<MemoryRouter><AppConfigProvider app={app as never}><Screen /></AppConfigProvider></MemoryRouter>);
  expect(await screen.findByRole("heading", { name: "New thing" })).toBeInTheDocument();
});

it("holds no place for a list the viewer may not read", () => {
  const { container } = render(<MemoryRouter><EntityList entity={"Nothing here" as never} /></MemoryRouter>);
  expect(container).toBeEmptyDOMElement();
});
