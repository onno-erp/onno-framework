import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AiAgent } from "@/components/shell/ai-agent";
import { AiAgentChat } from "@/components/shell/ai-agent-chat";
import { api, ApiError, type AiAgentConversation } from "@/lib/api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function ChatHarness() {
  const [open, setOpen] = useState(false);
  return <AiAgentChat open={open} onOpenChange={setOpen} onReconnect={vi.fn()} onDisconnect={vi.fn()}
    disconnecting={false} connectionError="" />;
}

it("switches chat tabs, distinguishes minimize and close, and can delete a chat from history", async () => {
  const chats = new Map([
    ["first", { id: "first", title: "First chat", updatedAt: new Date().toISOString(), messages: [{ role: "assistant", text: "First reply" }] }],
  ]);
  const beforeScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
  let finishReply!: (response: Response) => void;
  const pendingReply = new Promise<Response>(resolve => { finishReply = resolve; });
  const send = vi.fn();
  const remove = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/ai-agent/models") {
      return Response.json({ rows: [{ id: "listed-model", label: "Listed Model", efforts: ["medium", "high"], defaultEffort: "medium" }], nextCursor: null, hasMore: false });
    }
    const suffix = path.replace("/api/ai-agent/conversations", "");
    if (suffix === "") return Response.json({ rows: [...chats.values()], nextCursor: null, hasMore: false });
    if (suffix === "/messages") {
      const payload = JSON.parse(String(init?.body)) as { text: string };
      send(payload);
      const { text } = payload;
      const chat = {
        id: "second", title: text, updatedAt: new Date().toISOString(),
        messages: [{ role: "user", text }, { role: "assistant", text: "Second reply" }],
      };
      const response = await pendingReply;
      chats.set(chat.id, chat);
      return response;
    }
    if (init?.method === "DELETE") {
      remove(suffix.slice(1));
      chats.delete(suffix.slice(1));
      return new Response(null, { status: 204 });
    }
    return Response.json(chats.get(suffix.slice(1)));
  }));

  try {
    render(<ChatHarness />);
    const agent = screen.getByRole("button", { name: "Agent" });
    const history = screen.getByRole("button", { name: "Chat history" });
    const tabs = () => within(screen.getByRole("group", { name: "Open chats" }));
    expect(screen.queryByRole("group", { name: "Open chats" })).toBeNull();
    fireEvent.click(agent);
    fireEvent.click(agent);
    expect(screen.queryByRole("dialog", { name: "New chat" })).toBeNull();
    fireEvent.click(agent);
    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    expect(screen.queryByRole("dialog", { name: "New chat" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Open chats" })).toBeNull();
    fireEvent.click(agent);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "New chat" })).toBeNull();
    expect(chats.size).toBe(1);

    fireEvent.click(agent);
    await waitFor(() => expect(history).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    fireEvent.click(await screen.findByRole("button", { name: "Listed Model" }));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    fireEvent.click(await screen.findByRole("button", { name: "High" }));
    fireEvent.click(screen.getByRole("button", { name: "Mode" }));
    fireEvent.click(screen.getByRole("button", { name: /^Plan/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Write a message" }), { target: { value: "Hello from chat two" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const pendingTab = tabs().getByRole("button", { name: "New chat" });
    expect(pendingTab.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Waiting for a reply…")).toBeTruthy();
    expect(screen.getByText("Hello from chat two")).toBeTruthy();
    fireEvent.click(pendingTab);
    expect(screen.queryByRole("dialog", { name: "New chat" })).toBeNull();

    finishReply(Response.json({
      id: "second", title: "Hello from chat two", updatedAt: new Date().toISOString(),
      messages: [{ role: "user", text: "Hello from chat two" }, { role: "assistant", text: "Second reply" }],
    }));
    const unread = await tabs().findByRole("button", { name: "Hello from chat two" });
    expect(unread.getAttribute("aria-description")).toBe("Unread reply");
    expect(unread.getAttribute("aria-busy")).toBeNull();
    fireEvent.click(unread);
    await screen.findByText("Second reply");
    expect(unread.getAttribute("aria-description")).toBeNull();
    expect(send).toHaveBeenCalledWith({ text: "Hello from chat two", mode: "plan", model: "listed-model", effort: "high" });

    const secondTab = tabs().getByRole("button", { name: "Hello from chat two" });
    expect(secondTab.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    expect(screen.queryByRole("dialog", { name: "Hello from chat two" })).toBeNull();
    expect(tabs().getByRole("button", { name: "Hello from chat two" })).toBe(secondTab);
    fireEvent.click(secondTab);
    await screen.findByText("Second reply");
    fireEvent.click(tabs().getByRole("button", { name: "Close tab Hello from chat two" }));
    expect(screen.queryByRole("dialog", { name: "Hello from chat two" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Open chats" })).toBeNull();

    fireEvent.click(history);
    fireEvent.click(within(screen.getByRole("dialog", { name: "" })).getByRole("button", { name: "Hello from chat two" }));
    await screen.findByText("Second reply");
    const restoredSecondTab = tabs().getByRole("button", { name: "Hello from chat two" });

    fireEvent.click(history);
    expect(screen.getByText("Today")).toBeTruthy();
    const historyMenu = within(screen.getByRole("dialog", { name: "" }));
    fireEvent.change(historyMenu.getByRole("textbox", { name: "Search chats" }), { target: { value: "first" } });
    expect(historyMenu.queryByRole("button", { name: "Hello from chat two" })).toBeNull();
    fireEvent.click(historyMenu.getByRole("button", { name: "First chat" }));
    await screen.findByText("First reply");
    expect(screen.queryByText("Second reply")).toBeNull();
    fireEvent.click(restoredSecondTab);
    await screen.findByText("Second reply");
    chats.get("first")!.messages.push({ role: "user", text: "Other tab" }, { role: "assistant", text: "Updated reply" });
    fireEvent.click(tabs().getByRole("button", { name: "First chat" }));
    await screen.findByText("Updated reply");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(tabs().queryByRole("button", { name: "First chat" })).toBeNull();
    expect(remove).not.toHaveBeenCalled();

    fireEvent.click(history);
    fireEvent.click(screen.getByRole("button", { name: "First chat" }));
    await screen.findByText("First reply");
    expect(tabs().getByRole("button", { name: "First chat" })).toBeTruthy();
    fireEvent.click(history);
    fireEvent.click(screen.getByRole("button", { name: "Delete chat First chat" }));
    const confirmation = await screen.findByRole("alertdialog", { name: "Delete chat" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(tabs().queryByRole("button", { name: "First chat" })).toBeNull());
    expect(remove).toHaveBeenCalledWith("first");
  } finally {
    if (beforeScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", beforeScroll);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});

it("allows two first messages in flight and keeps a closed tab closed when its reply arrives", async () => {
  const emptyPage = { rows: [], nextCursor: null, hasMore: false };
  vi.spyOn(api, "listAiAgentModels").mockResolvedValue(emptyPage);
  vi.spyOn(api, "listAiAgentConversations").mockResolvedValue(emptyPage);
  const replies = new Map<string, (chat: AiAgentConversation) => void>();
  vi.spyOn(api, "sendAiAgentMessage").mockImplementation((_id, text) => (
    new Promise(resolve => { replies.set(text, resolve); })
  ));
  render(<ChatHarness />);
  const agent = screen.getByRole("button", { name: "Agent" });
  await waitFor(() => expect(screen.getByRole("button", { name: "Chat history" })).toHaveProperty("disabled", false));

  function send(text: string) {
    fireEvent.click(agent);
    fireEvent.change(screen.getByRole("textbox", { name: "Write a message" }), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
  }

  send("First prompt");
  send("Second prompt");
  const tabs = within(screen.getByRole("group", { name: "Open chats" }));
  expect(tabs.getAllByRole("button", { name: "New chat" })).toHaveLength(2);
  fireEvent.click(tabs.getAllByRole("button", { name: "Close tab New chat" })[0]);
  replies.get("First prompt")?.({
    id: "first", title: "First saved", messages: [{ role: "assistant", text: "First response" }],
  });
  replies.get("Second prompt")?.({
    id: "second", title: "Second saved", messages: [{ role: "assistant", text: "Second response" }],
  });

  await screen.findByText("Second response");
  expect(tabs.queryByRole("button", { name: "First saved" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Chat history" }));
  expect(screen.getByRole("button", { name: "First saved" }).getAttribute("aria-description")).toBe("Unread reply");
});

it("opens the composer with server credentials and offers ChatGPT sign-in in the fallback mode", async () => {
  const page = { rows: [], nextCursor: null, hasMore: false };
  vi.spyOn(api, "listAiAgentModels").mockResolvedValue(page);
  vi.spyOn(api, "listAiAgentConversations").mockResolvedValue(page);
  const status = vi.spyOn(api, "getAiAgentStatus").mockResolvedValue({ authentication: "api-key", ready: true });
  const start = vi.spyOn(api, "startChatGptConnection");

  const active = render(<AiAgent />);
  fireEvent.click(await screen.findByRole("button", { name: "Agent" }));
  expect(screen.getByRole("textbox", { name: "Write a message" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Connect ChatGPT" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Chat settings" })).toBeNull();
  expect(start).not.toHaveBeenCalled();

  active.unmount();
  status.mockResolvedValue({ authentication: "chatgpt", ready: false });
  render(<AiAgent />);
  fireEvent.click(await screen.findByRole("button", { name: "Agent" }));
  expect(screen.getByRole("dialog", { name: "Connect ChatGPT" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Continue in browser" })).toBeTruthy();
});

it("prompts for sign-in after the server rejects a ChatGPT session", async () => {
  const page = { rows: [], nextCursor: null, hasMore: false };
  vi.spyOn(api, "getAiAgentStatus").mockResolvedValue({ authentication: "chatgpt", ready: true });
  vi.spyOn(api, "listAiAgentModels").mockResolvedValue(page);
  vi.spyOn(api, "listAiAgentConversations").mockResolvedValue(page);
  vi.spyOn(api, "sendAiAgentMessage").mockRejectedValue(new ApiError("chatgpt.error.reconnect", 409));
  render(<AiAgent />);
  fireEvent.click(await screen.findByRole("button", { name: "Agent" }));
  const field = screen.getByRole("textbox", { name: "Write a message" });
  await waitFor(() => expect(field).toHaveProperty("disabled", false));
  fireEvent.change(field, { target: { value: "Hello" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("dialog", { name: "Connect ChatGPT" });
});

it("warns about unconfirmed revocation after local disconnect", async () => {
  const page = { rows: [], nextCursor: null, hasMore: false };
  vi.spyOn(api, "getAiAgentStatus").mockResolvedValue({ authentication: "chatgpt", ready: true });
  vi.spyOn(api, "listAiAgentModels").mockResolvedValue(page);
  vi.spyOn(api, "listAiAgentConversations").mockResolvedValue(page);
  vi.spyOn(api, "disconnectChatGpt").mockRejectedValue(new ApiError("chatgpt.error.revocation", 502));
  render(<AiAgent />);
  fireEvent.click(await screen.findByRole("button", { name: "Agent" }));
  fireEvent.click(screen.getByRole("button", { name: "Chat settings" }));
  fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
  const dialog = await screen.findByRole("dialog", { name: "Connect ChatGPT" });
  expect(within(dialog).getByRole("alert").textContent).toContain("Revocation could not be confirmed");
});
