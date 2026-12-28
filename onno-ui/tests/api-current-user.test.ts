import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";

afterEach(() => vi.unstubAllGlobals());

it("asks who is signed in anew each time, never sharing a request already under way", async () => {
  const answers: ((response: Response) => void)[] = [];
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { answers.push(resolve); })));
  const before = api.getCurrentUser();
  const after = api.getCurrentUser();
  expect(answers).toHaveLength(2);
  answers[1](new Response(JSON.stringify({ authenticated: false })));
  expect((await after).authenticated).toBe(false);
  answers[0](new Response(JSON.stringify({ authenticated: true })));
  expect((await before).authenticated).toBe(true);
});
