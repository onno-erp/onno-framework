import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { AppConfigProvider, usePageRoute } from "@/lib/app-config";
import { appModel } from "./app-shell-fixtures";

const model = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/model-store", async (original) => ({
  ...await original<typeof import("@/lib/model-store")>(), useModel: () => model.current,
}));

function Screen() {
  const matched = usePageRoute("/reports");
  if (!matched) return null;
  return <matched.Component path="/reports" params={matched.params} query={new URLSearchParams()}
    view={null} renderDefault={() => null} />;
}

afterEach(cleanup);

it("says a page is not available only once that is known", async () => {
  let answer: (ok: boolean) => void = () => {};
  const when = () => new Promise<boolean>((resolve) => { answer = resolve; });
  const app = { pages: [{ path: "/reports", component: () => <p>Report</p>, when }] };
  const tree = () => <MemoryRouter><AppConfigProvider app={app}><Screen /></AppConfigProvider></MemoryRouter>;

  model.current = null;
  const view = render(tree());
  expect(document.body).not.toHaveTextContent("not available");

  model.current = appModel();
  view.rerender(tree());
  await act(async () => {});
  expect(document.body).not.toHaveTextContent("not available");

  await act(async () => answer(false));
  expect(screen.getByText("This page is not available.")).toBeInTheDocument();
});
