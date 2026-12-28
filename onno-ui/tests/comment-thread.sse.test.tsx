import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CommentThread } from "@/components/collaboration/comments";
import { queryClient } from "@/lib/query";
import { liveEvents } from "./live-events";

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

it("refreshes a comment thread opened under a differently cased route (#247)", async () => {
  const emit = liveEvents();
  let rows = [{
    id: "c1", authorName: "Alice", authorAvatarUrl: null, body: "Initial",
    parentId: null, mentions: [], reactions: [], createdAt: "2026-10-29T10:00:00Z",
    editedAt: null, mine: false, canDelete: false,
  }];
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ rows, nextCursor: null, hasMore: false }), {
    headers: { "Content-Type": "application/json" },
  }));
  vi.stubGlobal("fetch", fetcher);

  render(<CommentThread target={{ kind: "documents", name: "SALES_ORDERS", id: "o1" }} />);
  expect(await screen.findByText("Initial")).toBeTruthy();
  fetcher.mockClear();

  rows = [...rows, {
    id: "c2", authorName: "Bob", authorAvatarUrl: null, body: "Live reply",
    parentId: null, mentions: [], reactions: [], createdAt: "2026-10-29T10:01:00Z",
    editedAt: null, mine: false, canDelete: false,
  }];
  act(() => {
    emit({ type: "created", entityType: "comment", entityName: "Other", id: "o1" });
    emit({ type: "created", entityType: "comment", entityName: "Sales Orders", id: "o2" });
    emit({ type: "updated", entityType: "document", entityName: "Sales Orders", id: "o1" });
  });
  expect(fetcher).not.toHaveBeenCalled();

  act(() => {
    emit({ type: "created", entityType: "comment", entityName: "Sales Orders", id: "o1" });
  });
  expect(await screen.findByText("Live reply")).toBeTruthy();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
