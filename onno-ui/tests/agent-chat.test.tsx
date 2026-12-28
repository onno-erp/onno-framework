import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AgentChat } from "@/components/shell/agent-chat";
import { api, type AgentConversation } from "@/lib/api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function ChatHarness() {
  const [open, setOpen] = useState(false);
  return <AgentChat open={open} onOpenChange={setOpen} />;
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
    if (path === "/api/agent/models") {
      return Response.json({ rows: [{ id: "listed-model", label: "Listed Model", efforts: ["medium", "high"], defaultEffort: "medium" }], nextCursor: null, hasMore: false });
    }
    const suffix = path.replace("/api/agent/conversations", "");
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
    const agent = screen.getByRole("button", { name: "New chat" });
    const history = screen.getByRole("button", { name: "Chat history" });
    const tabs = () => within(screen.getByRole("tablist", { name: "Open chats" }));
    expect(screen.queryByRole("tablist", { name: "Open chats" })).toBeNull();
    fireEvent.click(agent);
    fireEvent.click(agent);
    expect(screen.queryByRole("dialog", { name: "New chat" })).toBeNull();
    fireEvent.click(agent);
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("dialog", { name: "New chat" })).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Open chats" })).toBeNull();
    fireEvent.click(agent);
    fireEvent.click(screen.getByRole("button", { name: "Close chat" }));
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
    const pendingTab = tabs().getByRole("tab", { name: "Hello from chat two" });
    expect(pendingTab.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Waiting for a reply…")).toBeTruthy();
    expect(within(screen.getByRole("tabpanel")).getByText("Hello from chat two")).toBeTruthy();
    // The composer stays usable while the reply is on its way; only sending waits.
    const composer = screen.getByRole("textbox", { name: "Write a message" });
    expect(composer).toHaveProperty("disabled", false);
    fireEvent.change(composer, { target: { value: "Next thought" } });
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
    fireEvent.click(pendingTab);
    expect(screen.queryByRole("dialog", { name: "Hello from chat two" })).toBeNull();

    finishReply(Response.json({
      id: "second", title: "Hello from chat two", updatedAt: new Date().toISOString(),
      messages: [{ role: "user", text: "Hello from chat two" }, { role: "assistant", text: "Second reply" }],
    }));
    // The tab already carries the message as its title; the saved chat replaces the draft tab.
    await waitFor(() => expect(tabs().getByRole("tab", { name: "Hello from chat two" }).getAttribute("aria-description")).toBe("Unread reply"));
    const unread = tabs().getByRole("tab", { name: "Hello from chat two" });
    expect(unread.getAttribute("aria-busy")).toBeNull();
    fireEvent.click(unread);
    await screen.findByText("Second reply");
    expect(unread.getAttribute("aria-description")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Write a message" })).toHaveProperty("value", "Next thought");
    fireEvent.change(screen.getByRole("textbox", { name: "Write a message" }), { target: { value: "" } });
    expect(send).toHaveBeenCalledWith({ text: "Hello from chat two", mode: "plan", model: "listed-model", effort: "high" });

    const secondTab = tabs().getByRole("tab", { name: "Hello from chat two" });
    expect(secondTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel", { name: "Hello from chat two" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("dialog", { name: "Hello from chat two" })).toBeNull();
    expect(tabs().getByRole("tab", { name: "Hello from chat two" })).toBe(secondTab);
    expect(secondTab.getAttribute("aria-selected")).toBe("false");
    fireEvent.click(secondTab);
    await screen.findByText("Second reply");
    fireEvent.click(tabs().getByRole("button", { name: "Close tab Hello from chat two" }));
    expect(screen.queryByRole("dialog", { name: "Hello from chat two" })).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Open chats" })).toBeNull();

    fireEvent.click(history);
    fireEvent.click(within(screen.getByRole("dialog", { name: "" })).getByRole("button", { name: "Hello from chat two" }));
    await screen.findByText("Second reply");
    const restoredSecondTab = tabs().getByRole("tab", { name: "Hello from chat two" });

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
    // Another browser tab continued this chat; reopening it here shows the newer messages.
    chats.get("first")!.messages.push({ role: "user", text: "Other tab" }, { role: "assistant", text: "Updated reply" });
    fireEvent.click(tabs().getByRole("tab", { name: "First chat" }));
    await screen.findByText("Updated reply");
    fireEvent.click(screen.getByRole("button", { name: "Close chat" }));
    expect(tabs().queryByRole("tab", { name: "First chat" })).toBeNull();
    expect(remove).not.toHaveBeenCalled();

    fireEvent.click(history);
    fireEvent.click(screen.getByRole("button", { name: "First chat" }));
    await screen.findByText("First reply");
    expect(tabs().getByRole("tab", { name: "First chat" })).toBeTruthy();
    fireEvent.click(history);
    fireEvent.click(screen.getByRole("button", { name: "Delete chat First chat" }));
    const confirmation = await screen.findByRole("alertdialog", { name: "Delete chat" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(tabs().queryByRole("tab", { name: "First chat" })).toBeNull());
    expect(remove).toHaveBeenCalledWith("first");
  } finally {
    if (beforeScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", beforeScroll);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});

it("allows two first messages in flight and keeps a closed tab closed when its reply arrives", async () => {
  const emptyPage = { rows: [], nextCursor: null, hasMore: false };
  vi.spyOn(api, "listAgentModels").mockResolvedValue(emptyPage);
  vi.spyOn(api, "listAgentConversations").mockResolvedValue(emptyPage);
  const replies = new Map<string, (chat: AgentConversation) => void>();
  vi.spyOn(api, "sendAgentMessage").mockImplementation((_id, text) => (
    new Promise(resolve => { replies.set(text, resolve); })
  ));
  render(<ChatHarness />);
  const agent = screen.getByRole("button", { name: "New chat" });
  await waitFor(() => expect(screen.getByRole("button", { name: "Chat history" })).toHaveProperty("disabled", false));

  function send(text: string) {
    fireEvent.click(agent);
    fireEvent.change(screen.getByRole("textbox", { name: "Write a message" }), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
  }

  send("First prompt");
  send("Second prompt");
  const tabs = within(screen.getByRole("tablist", { name: "Open chats" }));
  expect(tabs.getAllByRole("tab").map(tab => tab.textContent)).toEqual(["First prompt", "Second prompt"]);
  fireEvent.click(tabs.getByRole("button", { name: "Close tab First prompt" }));
  replies.get("First prompt")?.({
    id: "first", title: "First saved", messages: [{ role: "assistant", text: "First response" }],
  });
  replies.get("Second prompt")?.({
    id: "second", title: "Second saved", messages: [{ role: "assistant", text: "Second response" }],
  });

  await screen.findByText("Second response");
  expect(tabs.queryByRole("tab", { name: "First saved" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Chat history" }));
  expect(screen.getByRole("button", { name: "First saved" }).getAttribute("aria-description")).toBe("Unread reply");
});

function stubChats(...ids: string[]) {
  const rows = ids.map(id => ({ id, title: `${id} chat`, updatedAt: new Date().toISOString() }));
  vi.spyOn(api, "listAgentModels").mockResolvedValue({ rows: [], nextCursor: null, hasMore: false });
  vi.spyOn(api, "listAgentConversations").mockResolvedValue({ rows, nextCursor: null, hasMore: false });
  vi.spyOn(api, "getAgentConversation").mockImplementation(async id => (
    { id, title: `${id} chat`, messages: [{ role: "assistant", text: `${id} reply` }] }
  ));
}

async function openFromHistory(title: string) {
  const history = screen.getByRole("button", { name: "Chat history" });
  await waitFor(() => expect(history).toHaveProperty("disabled", false));
  fireEvent.click(history);
  fireEvent.click(within(screen.getByRole("dialog", { name: "" })).getByRole("button", { name: title }));
}

const composer = () => screen.getByRole("textbox", { name: "Write a message" });

it("keeps the window on the bar's corner whichever tab is active", async () => {
  stubChats("Alpha", "Beta");
  // Every tab sits somewhere else along the bar; the window must follow the bar, not the tab.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.tagName === "FOOTER") return new DOMRect(8, 728, 1008, 32);
    return new DOMRect(this.id.includes("Alpha") ? 300 : 500, 731, 160, 24);
  });
  render(<ChatHarness />);
  await openFromHistory("Alpha chat");
  const place = () => {
    const { left, top, width } = screen.getByRole("dialog", { name: /chat$/ }).style;
    return { left, top, width };
  };
  const anchored = place();
  // Flush with the bar's right edge, one shell gap above it.
  expect(anchored).toEqual({ left: "616px", top: "180px", width: "400px" });
  await openFromHistory("Beta chat");
  expect(screen.getByRole("dialog", { name: "Beta chat" })).toBeTruthy();
  expect(place()).toEqual(anchored);
  fireEvent.click(screen.getByRole("tab", { name: "Alpha chat" }));
  expect(place()).toEqual(anchored);
});

it("moves focus into the composer when a chat opens, and Escape there hides the window", async () => {
  stubChats("Alpha");
  render(<ChatHarness />);
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  await waitFor(() => expect(document.activeElement).toBe(composer()));
  fireEvent.keyDown(composer(), { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "New chat" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "New chat" }));

  await openFromHistory("Alpha chat");
  await waitFor(() => expect(document.activeElement).toBe(composer()));
  fireEvent.change(composer(), { target: { value: "kept" } });
  fireEvent.keyDown(composer(), { key: "Escape" });
  // Hidden, not closed: the tab and what was typed are still there.
  const tab = screen.getByRole("tab", { name: "Alpha chat" });
  expect(document.activeElement).toBe(tab);
  expect(tab.getAttribute("aria-selected")).toBe("false");
  fireEvent.click(tab);
  await waitFor(() => expect(document.activeElement).toBe(composer()));
  expect(composer()).toHaveProperty("value", "kept");
});

it("returns focus to the composer when the reply arrives", async () => {
  stubChats();
  let reply!: (chat: AgentConversation) => void;
  vi.spyOn(api, "sendAgentMessage").mockImplementation(() => new Promise(resolve => { reply = resolve; }));
  render(<ChatHarness />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Chat history" })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  fireEvent.change(composer(), { target: { value: "Question" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(screen.getByRole("tab", { name: "Question" }).getAttribute("aria-busy")).toBe("true");
  screen.getByRole("button", { name: "Mode" }).focus();
  reply({ id: "saved", title: "Saved title", messages: [{ role: "assistant", text: "Answer" }] });
  await screen.findByText("Answer");
  await waitFor(() => expect(document.activeElement).toBe(composer()));
  expect(screen.getByRole("tab", { name: "Saved title" }).getAttribute("aria-selected")).toBe("true");
});

it("hands an undelivered message back to the composer", async () => {
  stubChats();
  vi.spyOn(api, "sendAgentMessage").mockRejectedValue(new Error("offline"));
  render(<ChatHarness />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Chat history" })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  fireEvent.change(composer(), { target: { value: "Lost message" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("alert");
  expect(composer()).toHaveProperty("value", "Lost message");
});

it("walks the tab strip with the arrow keys and closes tabs with Delete or a middle click", async () => {
  stubChats("Alpha", "Beta", "Gamma");
  render(<ChatHarness />);
  for (const name of ["Alpha", "Beta", "Gamma"]) await openFromHistory(`${name} chat`);
  const tab = (name: string) => screen.getByRole("tab", { name: `${name} chat` });
  const stops = () => screen.getAllByRole("tab").filter(each => each.tabIndex === 0).map(each => each.textContent);
  expect(stops()).toEqual(["Gamma chat"]);
  await waitFor(() => expect(document.activeElement).toBe(composer()));

  tab("Gamma").focus();
  fireEvent.keyDown(tab("Gamma"), { key: "ArrowRight" });
  expect(document.activeElement).toBe(tab("Alpha"));
  expect(tab("Alpha").getAttribute("aria-selected")).toBe("true");
  expect(tab("Alpha").getAttribute("aria-controls")).toBe(screen.getByRole("tabpanel").id);
  fireEvent.keyDown(tab("Alpha"), { key: "ArrowLeft" });
  expect(document.activeElement).toBe(tab("Gamma"));
  fireEvent.keyDown(tab("Gamma"), { key: "Home" });
  fireEvent.keyDown(tab("Alpha"), { key: "End" });
  expect(document.activeElement).toBe(tab("Gamma"));
  // Arrowing shows each chat but leaves focus on the strip.
  await screen.findByText("Gamma reply");
  await new Promise(resolve => requestAnimationFrame(resolve));
  expect(document.activeElement).toBe(tab("Gamma"));

  fireEvent(tab("Alpha").parentElement!, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
  expect(screen.queryByRole("tab", { name: "Alpha chat" })).toBeNull();
  fireEvent.keyDown(tab("Gamma"), { key: "Delete" });
  expect(screen.getAllByRole("tab").map(each => each.textContent)).toEqual(["Beta chat"]);
  expect(document.activeElement).toBe(tab("Beta"));
});

it("offers example prompts in an empty chat that fill the composer", async () => {
  stubChats();
  render(<ChatHarness />);
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  const examples = within(screen.getByRole("group", { name: "Examples" })).getAllByRole("button");
  expect(examples).toHaveLength(3);
  fireEvent.click(examples[0]);
  expect(composer()).toHaveProperty("value", "Write a polite payment reminder");
  expect(document.activeElement).toBe(composer());
  await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false));
});

it("formats the assistant's Markdown, without loading images or running HTML, and leaves the user's text alone", async () => {
  vi.spyOn(api, "listAgentModels").mockResolvedValue({ rows: [], nextCursor: null, hasMore: false });
  vi.spyOn(api, "listAgentConversations").mockResolvedValue({
    rows: [{ id: "md", title: "Formatted", updatedAt: new Date().toISOString() }], nextCursor: null, hasMore: false,
  });
  vi.spyOn(api, "getAgentConversation").mockResolvedValue({ id: "md", title: "Formatted", messages: [
    { role: "user", text: "Use **bold**" },
    { role: "assistant", text: [
      "**Steps**", "", "1. Open", "2. Post", "", "| A | B |", "| - | - |", "| 1 | 2 |", "",
      "![x](https://tracker.example/pixel) <img src=y onerror=alert(1)>", "", "[bad](javascript:alert(1)) [good](https://example.com)",
    ].join("\n") },
  ] });
  render(<ChatHarness />);
  await openFromHistory("Formatted");
  const panel = within(screen.getByRole("tabpanel"));
  expect(await panel.findByRole("table")).toBeTruthy();
  expect(panel.getByText("Steps").tagName).toBe("STRONG");
  expect(panel.getAllByRole("listitem").map(item => item.textContent)).toEqual(["Open", "Post"]);
  expect(panel.getByText("Use **bold**")).toBeTruthy();
  expect(screen.getByRole("tabpanel").querySelector("img")).toBeNull();
  expect(panel.getByRole("link", { name: "good" }).getAttribute("rel")).toContain("noreferrer");
  expect(panel.getByText("bad").getAttribute("href")).not.toContain("javascript");
});
