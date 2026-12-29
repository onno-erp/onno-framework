import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AgentComponentScope, AgentComponents, useAgentTools } from "@/lib/agent-tools";
import { SurfacePathContext } from "@/lib/tab-titles";

afterEach(cleanup);

const proposal = { component: "books.inbox", action: "draft", input: { text: "Hello" }, automatic: false };

function Inbox({ id, run }: { id: string; run: (text: string) => void }) {
  useAgentTools({
    name: "books.inbox",
    context: () => ({ id }),
    actions: {
      draft: {
        title: "Insert draft", description: "Append to the open reply", parameters: { text: "string" },
        run: ({ text }) => run(text),
      },
    },
  });
  return null;
}

it("captures only explicit screen data and binds a single-use action to the original component", async () => {
  const scope = new AgentComponents();
  const run = vi.fn();
  const view = (id: string, active = true) => <AgentComponentScope value={active ? scope : null}>
    <Inbox id={id} run={run} />
  </AgentComponentScope>;
  const page = render(view("a"));
  expect(scope.capture(false).components).toEqual([{ name: "books.inbox", context: { id: "a" }, actions: [] }]);
  expect(scope.capture(false).bind(proposal)).toBeUndefined();
  const captured = scope.capture(true);
  expect(captured.components[0].actions).toEqual([
    { name: "draft", description: "Append to the open reply", parameters: { text: "string" } },
  ]);
  expect(captured.bind({ ...proposal, component: "other" })).toBeUndefined();
  expect(captured.bind({ ...proposal, action: "constructor" })).toBeUndefined();
  expect(captured.bind({ ...proposal, input: { text: 123 } })).toBeUndefined();
  expect(captured.bind({ ...proposal, input: { ...proposal.input, send: true } })).toBeUndefined();
  const accepted = captured.bind(proposal)!;
  expect(await accepted.apply()).toBe("done");
  expect(await accepted.apply()).toBe("stale");
  expect(run).toHaveBeenCalledWith("Hello");
  const changed = scope.capture(true).bind(proposal)!;
  page.rerender(view("b"));
  expect(await changed.apply()).toBe("stale");
  const hidden = scope.capture(true).bind(proposal)!;
  page.rerender(view("b", false));
  expect(scope.capture(true).components).toHaveLength(0);
  page.rerender(view("b"));
  expect(await hidden.apply()).toBe("stale");
  expect(run).toHaveBeenCalledTimes(1);
});

it("expires after a route change, rejects ambiguous names and handles component failures locally", async () => {
  const scope = new AgentComponents();
  const fail = () => { throw new Error("Too long"); };
  const page = (path: string, duplicate = false) => <AgentComponentScope value={scope}>
    <SurfacePathContext value={path}>
      <Inbox id="a" run={fail} />
      {duplicate && <Inbox id="b" run={fail} />}
    </SurfacePathContext>
  </AgentComponentScope>;
  const view = render(page("/sales"));
  const request = scope.capture(true);
  view.rerender(page("/support"));
  expect(request.bind(proposal)).toBeUndefined();
  expect(await scope.capture(true).bind(proposal)!.apply()).toBe("failed");
  view.rerender(page("/support", true));
  expect(() => scope.capture(true)).toThrow("Duplicate");
  view.unmount();
  expect(scope.capture(true).components).toEqual([]);
});
