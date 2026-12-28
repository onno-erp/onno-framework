vi.mock("@/hooks/use-ui-events", () => ({ useUiEvents: () => {} }));
import { ReadOnlyContext } from "@/lib/read-only";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ config: vi.fn(), search: vi.fn(), add: vi.fn(), resolve: vi.fn(), list: vi.fn() }));
vi.mock("@/lib/api", () => ({api: {getConfig: mocks.config, searchMentions: mocks.search, addComment: mocks.add, resolveMention: mocks.resolve, listComments: mocks.list}, ApiError: class extends Error {}}));
import { CommentComposer, CommentBody, CommentThread } from "../src/components/collaboration/comments";
import { MessagesProvider } from "@/providers/messages-provider";
const id = "12345678-1234-1234-1234-123456789012";
afterEach(() => {cleanup(); vi.clearAllMocks();});
it("reuses people/record lookup, serializes references and posts only an internal comment", async () => {
  mocks.search.mockImplementation((_q, kind) => Promise.resolve([{kind: kind === "people" ? "catalogs" : "documents", name: kind === "people" ? "agents" : "quotes", id, display: kind === "people" ? "Alice" : "Quote 42", entity: kind === "people" ? "Agent" : "Quote", avatarUrl: null}]));
  mocks.add.mockResolvedValue({id: "note", body: "Saved", mentions: [], reactions: []});
  const posted = vi.fn();
  render(<CommentComposer target={{kind:"catalogs", name:"crm_conversations", id}} onPosted={posted} />);
  const input = screen.getByRole("textbox", {name:"Write an internal note"});
  fireEvent.change(input, {target:{value:"@Al", selectionStart:3}});
  fireEvent.mouseDown(await screen.findByRole("option"));
  expect(input).toHaveProperty("value", "@Alice ");
  fireEvent.change(input, {target:{value:"@Alice #Qu", selectionStart:10}});
  await waitFor(() => expect(mocks.search).toHaveBeenLastCalledWith("Qu", undefined));
  fireEvent.keyDown(input, {key:"Enter"});
  fireEvent.click(screen.getByRole("button", {name:"Send internal note"}));
  await waitFor(() => expect(mocks.add).toHaveBeenCalledWith("catalogs", "crm_conversations", id, `@[Alice](catalogs/agents/${id}) #[Quote 42](documents/quotes/${id})`, null));
  expect(posted).toHaveBeenCalledOnce();
  expect(mocks.list).not.toHaveBeenCalled();
});
it("renders permitted records as links and denied references as plain labels", async () => {
  mocks.resolve.mockImplementation((kind, name, recordId) => Promise.resolve({kind,name,id:recordId,readable:name === "quotes",display:name === "quotes" ? "Quote 42" : null,entity:null,avatarUrl:null}));
  render(<CommentBody body={`See #[Quote 42](documents/quotes/${id}) and @[Alice](catalogs/agents/22345678-1234-1234-1234-123456789012)`} />);
  expect(await screen.findByRole("button", {name:"Quote 42"})).toBeTruthy();
  expect(screen.queryByRole("button", {name:"Alice"})).toBeNull();
});

it("keeps comments and reaction counts readable without editing controls", async () => {
  mocks.list.mockResolvedValue({ rows: [{
    id: "c1", body: "Approved", createdAt: new Date().toISOString(), canDelete: true,
    mentions: [], reactions: [{ emoji: "👍", count: 2, mine: true }],
  }], nextCursor: null });
  render(<ReadOnlyContext.Provider value={true}>
    <CommentThread target={{ kind: "catalogs", name: "Customers", id }} />
  </ReadOnlyContext.Provider>);
  expect(await screen.findByText("Approved")).toBeTruthy();
  expect(screen.getByText("👍 2")).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: /reply|delete comment|reaction/i })).toBeNull();
});

it("localizes the thread, the comment time and reaction accessibility labels", async () => {
  mocks.config.mockResolvedValue({
    locale: "ru-RU",
    messages: {
      "comments.title": "Комментарии",
      "comments.reply": "Ответить",
      "comments.removeReaction": "Убрать реакцию {emoji}",
    },
  });
  mocks.list.mockResolvedValue({
    rows: [{
      id: "comment-1", authorName: "Анна", createdAt: "2000-02-01T12:00:00",
      body: "Текст", mentions: [], reactions: [{ emoji: "👍", count: 1, mine: true }],
    }],
    total: 1, nextCursor: null, hasMore: false,
  });
  render(<MessagesProvider><CommentThread target={{ kind: "documents", name: "quotes", id }} /></MessagesProvider>);

  expect(await screen.findByRole("heading", { name: "Комментарии" })).toBeInTheDocument();
  expect(await screen.findByRole("button", { name: "Убрать реакцию 👍" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Ответить" })).toBeInTheDocument();
  expect(screen.getByText(/1 февр\. 2000/)).toHaveAttribute("title", expect.stringContaining("февр."));
});
