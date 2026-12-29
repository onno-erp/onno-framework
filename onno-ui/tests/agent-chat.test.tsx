import { useState } from "react";
import { MemoryRouter } from "react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AgentChat } from "@/components/shell/agent-chat";
import { agentDestination } from "@/lib/agent-workspace";
import { AgentComponentScope, AgentComponents } from "@/lib/agent-tools";
import { api, type AgentChange, type AgentConversation, type AgentPermissions, type AgentMessageInput, type AgentReplyEvent } from "@/lib/api";
import { ApiError } from "@/lib/api-error";
import type { AppModel } from "@/lib/app-model";
import { setModel } from "@/lib/model-store";
import { listenForNavigation } from "@/lib/navigation";

afterEach(() => {
  cleanup();
  setModel(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function ChatHarness({ path }: { path?: string }) {
  const [open, setOpen] = useState(false);
  return <MemoryRouter initialEntries={[path ?? "/"]}>
    <AgentChat open={open} onOpenChange={setOpen} workspace={path !== undefined} />
  </MemoryRouter>;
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
    const agent = screen.getByRole("button", { name: "Agent" });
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
    fireEvent.click(screen.getByRole("button", { name: /^Model:/ }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Listed Model" }));
    fireEvent.click(screen.getByRole("button", { name: /^Model:/ }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "High" }));
    fireEvent.click(screen.getByRole("button", { name: /^Mode:/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /^Plan/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Write a message" }), { target: { value: "Hello from chat two" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const pendingTab = tabs().getByRole("tab", { name: "Hello from chat two" });
    expect(pendingTab.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Thinking…")).toBeTruthy();
    expect(within(screen.getByRole("tabpanel")).getByText("Hello from chat two")).toBeTruthy();
    // The composer stays usable while the reply is on its way; only sending waits.
    const composer = screen.getByRole("textbox", { name: "Write a message" });
    expect(composer).toHaveProperty("disabled", false);
    fireEvent.change(composer, { target: { value: "Next thought" } });
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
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
  vi.spyOn(api, "sendAgentMessage").mockImplementation((_id, { text }) => (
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

it.each(["ASK", "AUTOMATIC", "OFF"] as const)("handles a screen proposal with commands %s", async commands => {
  const scope = new AgentComponents();
  const run = vi.fn();
  scope.register(() => ({
    name: "inbox", context: () => ({ conversation: "one" }),
    actions: { draft: { title: "Insert draft", description: "Fill reply", parameters: { body: "string" }, run } },
  }));
  stubChats();
  const send = vi.spyOn(api, "sendAgentMessage").mockResolvedValue({
    id: "c", title: "Answer", messages: [{ role: "assistant", text: "Prepared a reply" }],
    screenAction: { component: "inbox", action: "draft", input: { body: "Hello" }, automatic: true },
  });
  window.localStorage.setItem("onno.agent.permissions.", JSON.stringify({ commands }));
  try {
    render(<MemoryRouter><AgentComponentScope value={scope}>
      <AgentChat open onOpenChange={() => {}} workspace permissions={{ save: "OFF", post: "OFF", delete: "OFF", commands }} />
    </AgentComponentScope></MemoryRouter>);
    await waitFor(() => expect(screen.getByRole("button", { name: "Chat history" })).toHaveProperty("disabled", false));
    fireEvent.change(composer(), { target: { value: "Prepare a reply" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("Prepared a reply");
    const shared = send.mock.calls[0][1].screen!.components![0];
    expect(shared.context).toEqual({ conversation: "one" });
    if (commands === "OFF") {
      expect(shared.actions).toEqual([]);
      expect(screen.queryByText("Insert draft")).toBeNull();
      expect(run).not.toHaveBeenCalled();
      return;
    }
    if (commands === "ASK") {
      expect(run).not.toHaveBeenCalled();
      expect(screen.getByText("Hello")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Apply to this screen" }));
    }
    await screen.findByText("Applied to this screen");
    expect(run).toHaveBeenCalledExactlyOnceWith({ body: "Hello" });
  } finally {
    window.localStorage.removeItem("onno.agent.permissions.");
  }
});

function narrowScreen() {
  vi.stubGlobal("matchMedia", (media: string) => ({
    media, matches: false, addEventListener: () => undefined, removeEventListener: () => undefined,
  }));
}

it("keeps the window on the bar's corner whichever tab is active", async () => {
  stubChats("Alpha", "Beta");
  // Every tab sits somewhere else along the bar; the window must follow the bar, not the tab.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.parentElement?.tagName === "FOOTER") return new DOMRect(8, 734, 1008, 28);
    return new DOMRect(this.id.includes("Alpha") ? 300 : 500, 731, 160, 24);
  });
  narrowScreen();
  render(<ChatHarness />);
  await openFromHistory("Alpha chat");
  const place = () => {
    const { left, top, width } = screen.getByRole("dialog", { name: /chat$/ }).style;
    return { left, top, width };
  };
  const anchored = place();
  // Flush with the bar's right edge, ending where the content panels do.
  expect(anchored).toEqual({ left: "616px", top: "188px", width: "400px" });
  await openFromHistory("Beta chat");
  expect(screen.getByRole("dialog", { name: "Beta chat" })).toBeTruthy();
  expect(place()).toEqual(anchored);
  fireEvent.click(screen.getByRole("tab", { name: "Alpha chat" }));
  expect(place()).toEqual(anchored);
});

it("moves focus into the composer when a chat opens, and Escape there hides the window", async () => {
  stubChats("Alpha");
  render(<ChatHarness />);
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  await waitFor(() => expect(document.activeElement).toBe(composer()));
  fireEvent.keyDown(composer(), { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "New chat" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Agent" }));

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
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  fireEvent.change(composer(), { target: { value: "Question" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(screen.getByRole("tab", { name: "Question" }).getAttribute("aria-busy")).toBe("true");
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
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  fireEvent.change(composer(), { target: { value: "Lost message" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("alert");
  expect(composer()).toHaveProperty("value", "Lost message");
});

it("keeps an undelivered message ahead of what was typed since", async () => {
  stubChats();
  let fail!: (reason: unknown) => void;
  vi.spyOn(api, "sendAgentMessage").mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
  render(<ChatHarness />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Chat history" })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  fireEvent.change(composer(), { target: { value: "First" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.change(composer(), { target: { value: "Second" } });
  fail(new ApiError("x", 502, undefined, undefined, [], "agent.error.reply", undefined));
  await waitFor(() => expect(composer()).toHaveProperty("value", "First\n\nSecond"));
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

it("sends an example prompt with one click", async () => {
  stubChats();
  const send = vi.spyOn(api, "sendAgentMessage").mockResolvedValue({ id: "saved", title: "Reminder", messages: [{ role: "assistant", text: "Dear customer" }] });
  render(<ChatHarness />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Chat history" })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  const examples = within(screen.getByRole("group", { name: "Examples" })).getAllByRole("button");
  expect(examples).toHaveLength(3);
  fireEvent.change(composer(), { target: { value: "Half a question" } });
  fireEvent.click(examples[0]);
  await screen.findByText("Dear customer");
  expect(send).toHaveBeenCalledWith("", { text: "Write a polite payment reminder", mode: "guided" }, expect.anything());
  // What was typed is still there for a new chat.
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  expect(composer()).toHaveProperty("value", "Half a question");
});

const ORDER = "11111111-2222-3333-4444-555555555555";
const entity = (kind: "documents" | "catalogs" | "registers", name: string, title: string) =>
  ({ kind, name, logicalName: title, title, context: "", route: `/${kind}/${name}`, canWrite: true });
const model = {
  user: { username: "a", displayName: "A", avatarUrl: "", roles: [], permissions: [], unrestricted: true },
  roles: [], features: { comments: false, notifications: false }, informationRegisters: [], constants: [],
  entities: [entity("catalogs", "customers", "Customers"), entity("documents", "orders", "Orders")],
} as unknown as AppModel;

/** Sends one message and hands back the reply's strings. */
async function converse(path: string) {
  setModel(model);
  stubChats();
  const inputs: AgentMessageInput[] = [];
  let emit!: (event: AgentReplyEvent) => void;
  let finish!: (chat: AgentConversation) => void;
  let fail!: (reason: unknown) => void;
  vi.spyOn(api, "sendAgentMessage").mockImplementation((_id, input, onEvent) => {
    inputs.push(input);
    emit = event => act(() => onEvent?.(event));
    return new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  });
  render(<ChatHarness path={path} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Chat history" })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  fireEvent.change(composer(), { target: { value: "Open the newest order" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  return { inputs, emit: (event: AgentReplyEvent) => emit(event), finish: (chat: AgentConversation) => finish(chat), fail: (reason: unknown) => fail(reason) };
}

it("follows the reply as it is written, and opens what the assistant opens", async () => {
  const opened: string[] = [];
  const stopListening = listenForNavigation({ open: url => { opened.push(url); }, close: () => undefined });
  try {
    const { inputs, emit, finish } = await converse(`/documents/orders/${ORDER}`);
    expect(inputs[0].screen?.path).toBe(`/documents/orders/${ORDER}`);
    emit({ type: "started", id: "saved" });
    emit({ type: "activity", tool: "find_records", subject: "documents/orders" });
    expect(screen.getByRole("status").textContent).toBe("Looking through Orders…");
    emit({ type: "open", link: `onno://documents/orders/${ORDER}` });
    expect(opened).toEqual([`onno://documents/orders/${ORDER}`]);
    // An action behind the same scheme is not a place, whatever the reply says.
    emit({ type: "open", link: `onno://documents/post/orders/${ORDER}` });
    emit({ type: "open", link: `onno://post/orders/${ORDER}` });
    emit({ type: "open", link: "onno://logout" });
    expect(opened).toHaveLength(1);
    // Half a link shows as its text, never as Markdown.
    emit({ type: "text", text: "Opened [Order 7](onno://docum" });
    expect(await screen.findByText("Opened Order 7")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    finish({ id: "saved", title: "Newest", messages: [
      { role: "user", text: "Open the newest order" },
      { role: "assistant", text: `Opened [Order 7](onno://documents/orders/${ORDER}). [Post it](onno://post/orders/${ORDER})` },
    ] });
    const link = await screen.findByRole("link", { name: "Order 7" });
    fireEvent.click(link);
    expect(opened).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "Post it" })).toBeNull();
  } finally {
    stopListening();
  }
});

it("fetches the reply the server saved when only the connection was lost", async () => {
  const { emit, fail } = await converse("/");
  emit({ type: "started", id: "saved" });
  emit({ type: "text", text: "Half" });
  vi.mocked(api.getAgentConversation).mockResolvedValue({ id: "saved", title: "Newest", messages: [
    { role: "user", text: "Open the newest order" }, { role: "assistant", text: "The whole reply" },
  ] });
  fail(new TypeError("network error"));
  expect(await screen.findByText("The whole reply")).toBeTruthy();
  expect(composer()).toHaveProperty("value", "");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("shows the question again after a reload, and hands it back when it got no reply", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    stubChats("early");
    vi.mocked(api.getAgentConversation).mockResolvedValue({ id: "early", title: "How many orders?", messages: [], replying: "How many orders?" });
    render(<ChatHarness path="/" />);
    await openFromHistory("early chat");
    await waitFor(() => expect(screen.getByRole("status")).toBeTruthy());
    expect(within(screen.getByRole("tabpanel")).getByText("How many orders?")).toBeTruthy();
    // The reply failed, and a first message without one leaves no chat behind.
    vi.mocked(api.getAgentConversation).mockRejectedValue(new ApiError("gone", 404, undefined, undefined, [], "agent.error.conversation", undefined));
    await act(() => vi.advanceTimersByTimeAsync(2500));
    await waitFor(() => expect(composer()).toHaveProperty("value", "How many orders?"));
    expect(screen.getByRole("alert")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it("forgets a first message's chat that History listed before it failed", async () => {
  const { emit, fail } = await converse("/");
  emit({ type: "started", id: "early" });
  vi.mocked(api.listAgentConversations).mockResolvedValue({ rows: [{ id: "early", title: "Early chat" }], nextCursor: null, hasMore: false });
  fireEvent.click(screen.getByRole("button", { name: "Hide" }));
  const reads = vi.mocked(api.listAgentConversations).mock.calls.length;
  fireEvent.click(screen.getByRole("tab", { name: "Open the newest order" }));
  await waitFor(() => expect(vi.mocked(api.listAgentConversations).mock.calls.length).toBeGreaterThan(reads));
  await act(async () => {});
  fail(new ApiError("stopped", 409, undefined, undefined, [], "agent.error.stopped", undefined));
  await waitFor(() => expect(composer()).toHaveProperty("value", "Open the newest order"));
  fireEvent.click(screen.getByRole("button", { name: "Chat history" }));
  expect(screen.queryByRole("button", { name: "Early chat" })).toBeNull();
});

it("keeps a draft in New chat when another chat sends", async () => {
  const { finish } = await converse("/");
  finish({ id: "saved", title: "Newest", messages: [{ role: "user", text: "Q" }, { role: "assistant", text: "A" }] });
  await screen.findByText("A");
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  fireEvent.change(composer(), { target: { value: "Not finished" } });
  fireEvent.click(screen.getByRole("tab", { name: /Newest/ }));
  await waitFor(() => expect(composer()).toHaveProperty("value", ""));
  fireEvent.change(composer(), { target: { value: "And then?" } });
  fireEvent.keyDown(composer(), { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  expect(composer()).toHaveProperty("value", "Not finished");
});

it("says why a saved reply breaks off", async () => {
  const { finish } = await converse("/");
  finish({ id: "saved", title: "Newest", messages: [
    { role: "user", text: "Open the newest order" }, { role: "assistant", text: "The first half", error: "agent.error.outputLimit" },
  ] });
  expect(await screen.findByText("The first half")).toBeTruthy();
  expect(screen.getByText("The reply was too long to finish. Try a shorter request.")).toBeTruthy();
});

it("takes room beside the page on a wide screen, and gives way to what it opens on a narrow one", async () => {
  setModel(model);
  stubChats();
  const reserve = vi.fn();
  const change = vi.fn();
  const chat = <MemoryRouter><AgentChat open onOpenChange={change} onReserve={reserve} workspace /></MemoryRouter>;
  const { unmount } = render(chat);
  expect(reserve).toHaveBeenLastCalledWith(408);
  unmount();
  expect(reserve).toHaveBeenLastCalledWith(0);

  narrowScreen();
  const stopListening = listenForNavigation({ open: () => undefined, close: () => undefined });
  const { emit } = await converse("/");
  expect(screen.getByRole("dialog", { name: "Open the newest order" })).toBeTruthy();
  emit({ type: "open", link: `onno://documents/orders/${ORDER}` });
  expect(screen.queryByRole("dialog", { name: "Open the newest order" })).toBeNull();
  expect(screen.getByRole("tab", { name: "Open the newest order" })).toBeTruthy();
  stopListening();
});

it("offers no writing modes to an assistant that works in the application, and says where data goes", async () => {
  setModel(model);
  stubChats();
  render(<ChatHarness path="/" />);
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  expect(screen.queryByRole("button", { name: /^Mode:/ })).toBeNull();
  expect(screen.getByText("Your messages, attachments, shared screen context and lookup results are sent to the AI provider.")).toBeTruthy();
});

it("stops a reply; one that had said nothing hands the message back without an error", async () => {
  const stop = vi.spyOn(api, "stopAgentReply").mockResolvedValue(undefined);
  const { emit, fail } = await converse("/");
  expect(screen.getByRole("button", { name: "Stop" })).toHaveProperty("disabled", true);
  emit({ type: "started", id: "saved" });
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(stop).toHaveBeenCalledWith("saved");
  fail(new ApiError("stopped", 502, undefined, undefined, [], "agent.error.stopped", undefined));
  await waitFor(() => expect(composer()).toHaveProperty("value", "Open the newest order"));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("suggests questions about the screen the user is on", async () => {
  setModel(model);
  stubChats();
  render(<ChatHarness path={`/documents/orders/${ORDER}`} />);
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  const examples = within(screen.getByRole("group", { name: "Examples" })).getAllByRole("button");
  expect(examples.map(each => each.textContent)).toEqual(["Summarize this record", "Show the latest Orders", "How many Orders this month?"]);
});

it("treats only records, lists, New forms and the app's own pages as places", () => {
  const entities = [{ kind: "documents" as const, route: "/documents/orders" }, { kind: "registers" as const, route: "/registers/stock" }];
  const leads = (link: string) => agentDestination(link, entities, [{ path: "/ops" }]) !== null;
  for (const link of ["onno://documents/orders", `onno://documents/orders/${ORDER}`, "onno://documents/orders/new?customer=1",
    "onno://documents/orders?where=%7B%7D", "onno://registers/stock", "onno://ops"]) expect(leads(link), link).toBe(true);
  for (const link of ["onno://logout", "onno://theme/toggle", `onno://delete/documents/orders/${ORDER}`, `onno://post/orders/${ORDER}`,
    "onno://redirect/https://evil.example", "onno://open/https://evil.example", "onno://download/api/export", `onno://main/documents/orders/${ORDER}`,
    `onno://command/documents/orders/cancel/${ORDER}`, `onno://documents/orders/${ORDER}/duplicate`, "onno://documents/secret",
    "onno://documents/orders/../../logout", `onno://registers/stock/${ORDER}`, "https://example.com", "javascript:alert(1)"]) expect(leads(link), link).toBe(false);
});

it("names the server's link to what was opened, prefilled values with spaces included", async () => {
  const { finish } = await converse("/");
  finish({ id: "saved", title: "Newest", messages: [
    { role: "user", text: "Q" }, { role: "assistant", text: "Done\n\n[↗](<onno://catalogs/customers/new?description=Acme (EU)>)" },
  ] });
  expect(await screen.findByRole("link", { name: "New Customers" })).toBeTruthy();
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
  // Whatever the text of an outside link claims, its address is on screen.
  expect(panel.getByText("(example.com)")).toBeTruthy();
  expect(panel.queryByRole("link", { name: "bad" })).toBeNull();
});

const pick = (...files: File[]) => fireEvent.change(document.querySelector("input[type=file]")!, { target: { files } });

it("sends attached files, and hands them back when there is no reply", async () => {
  const { inputs, finish, fail } = await converse("/");
  pick(new File(["a,b\n1,2"], "prices.csv", { type: "text/csv" }), new File([new Uint8Array([0x89, 80, 78, 71, 0])], "shelf.png"));
  // The composer takes files while a reply is on its way, like it takes text.
  expect(await screen.findByText("shelf.png")).toBeTruthy();
  finish({ id: "saved", title: "Newest", messages: [{ role: "user", text: "Q" }, { role: "assistant", text: "A" }] });
  await screen.findByText("A");

  // Files alone are a message.
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(inputs[1].text).toBe("");
  expect(inputs[1].files).toEqual([{ name: "prices.csv", data: btoa("a,b\n1,2") }, { name: "shelf.png", data: btoa("\x89PNG\0") }]);
  expect(screen.queryByRole("button", { name: "Remove shelf.png" })).toBeNull();
  expect(screen.getByText("shelf.png")).toBeTruthy();

  fail(new ApiError("refused", 502, undefined, undefined, [], "agent.error.fileRejected", undefined));
  fireEvent.click(await screen.findByRole("button", { name: "Remove shelf.png" }));
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(inputs[2].files?.map(({ name }) => name)).toEqual(["prices.csv"]);
  finish({ id: "saved", title: "Newest", messages: [
    { role: "user", text: "", files: [{ name: "prices.csv", type: "text/plain", size: 7 }] }, { role: "assistant", text: "Two columns" },
  ] });
  await screen.findByText("Two columns");
  expect(screen.getByText("prices.csv")).toBeTruthy();
});

it("lets a file that is still being read follow its chat", async () => {
  const { inputs, finish } = await converse("/");
  pick(new File(["late"], "late.txt"));
  // Saved before the file is read: the chat has another id by then.
  finish({ id: "saved", title: "Newest", messages: [{ role: "user", text: "Q" }, { role: "assistant", text: "A" }] });
  await screen.findByText("A");
  await screen.findByText("late.txt");
  pick(new File(["later"], "later.txt"));
  fireEvent.change(composer(), { target: { value: "Both" } });
  fireEvent.submit(composer().closest("form")!);
  expect(inputs).toHaveLength(1);
  await screen.findByText("later.txt");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(inputs[1].files?.map(({ name }) => name)).toEqual(["late.txt", "later.txt"]);
});

it("does not send files that no longer fit together, and asks for those a reload lost", async () => {
  const { inputs, fail } = await converse("/");
  const five = Array.from({ length: 5 }, (_, index) => new File(["x"], `${index}.txt`));
  fail(new ApiError("refused", 502, undefined, undefined, [], "agent.error.reply", undefined));
  await waitFor(() => expect(composer()).toHaveProperty("value", "Open the newest order"));
  pick(...five);
  await screen.findByText("4.txt");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  pick(new File(["x"], "sixth.txt"));
  await screen.findByText("sixth.txt");
  fail(new ApiError("refused", 502, undefined, undefined, [], "agent.error.reply", undefined));
  fireEvent.click(await screen.findByRole("button", { name: "Send" }));
  expect(inputs).toHaveLength(2);
  expect(screen.getByRole("alert").textContent).toContain("up to 5 files");
  expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(6);
  cleanup();

  stubChats("early");
  vi.mocked(api.getAgentConversation).mockResolvedValueOnce({ id: "early", title: "scan.pdf", messages: [], replying: "", replyingFiles: [{ name: "scan.pdf", type: "application/pdf", size: 9 }] })
    .mockRejectedValue(new ApiError("gone", 404, undefined, undefined, [], "agent.error.conversation", undefined));
  render(<ChatHarness path="/" />);
  await openFromHistory("early chat");
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Attach the files again"));
});

it("takes dropped and pasted files, and refuses what the assistant cannot read", async () => {
  await converse("/");
  const panel = screen.getByRole("tabpanel");
  const text = new File(["hello"], "note.txt");
  fireEvent.dragOver(panel, { dataTransfer: { types: ["Files"] } });
  expect(screen.getByText("Drop files to attach")).toBeTruthy();
  fireEvent.drop(panel, { dataTransfer: { types: ["Files"], files: [text, new File(["PK\x03\x04\0\0"], "stock.zip")] } });
  expect(screen.queryByText("Drop files to attach")).toBeNull();
  expect(await screen.findByText("note.txt")).toBeTruthy();
  expect(screen.queryByText("stock.zip")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("Excel workbooks (.xlsx)");

  // Cells copied from a spreadsheet come with a picture of them; the text is meant.
  fireEvent.paste(composer(), { clipboardData: { types: ["text/plain", "Files"], files: [new File(["x"], "cells.png")] } });
  fireEvent.paste(composer(), { clipboardData: { types: ["Files"], files: [new File(["\0"], "x"), ...Array(5).fill(text)] } });
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("up to 5 files"));
  pick(new File(["x".repeat(201 * 1024)], "log.txt"));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("200 KB"));
  expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(1);
});

it("shows proposed records and saves them only when the user says so", async () => {
  const record: AgentChange = { action: "SAVE", state: "PROPOSED", entity: "catalogs/books", title: "Emma", link: null, fields: [{ label: "Price", value: "5" }] };
  const change: AgentChange = { ...record, title: "Persuasion", link: "onno://catalogs/books/1", fields: [{ label: "Price", value: "7", before: "6" }] };
  const chat = (applied: boolean): AgentConversation => ({
    id: "c1", title: "Enter this", messages: [
      { role: "user", text: "Enter this", files: [] },
      { role: "assistant", text: "Two books", changes: { id: "old", applied: false, undoable: 0, records: [record] } },
      { role: "user", text: "And the other" },
      { role: "assistant", text: "Here", changes: { id: "new", applied, undoable: applied ? 2 : 0,
        records: [record, change].map(each => ({ ...each, state: applied ? "DONE" : "PROPOSED" })) } },
    ],
  });
  vi.spyOn(api, "listAgentModels").mockResolvedValue({ rows: [], nextCursor: null, hasMore: false });
  vi.spyOn(api, "listAgentConversations").mockResolvedValue({ rows: [], nextCursor: null, hasMore: false });
  vi.spyOn(api, "getAgentConversation").mockResolvedValue(chat(false));
  const send = vi.spyOn(api, "sendAgentMessage").mockResolvedValue(chat(false));
  const apply = vi.spyOn(api, "applyAgentChanges")
    .mockRejectedValueOnce(new ApiError("Emma: price must be positive", 422, undefined, undefined, [], "operation_rejected", "Emma: price must be positive"))
    .mockResolvedValueOnce(chat(true));
  render(<ChatHarness path="/" />);
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Write a message" }), { target: { value: "Enter this" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false));
  pick(new File(["PK\x03\x04\0\0"], "stock.xlsx"));
  await screen.findByText("stock.xlsx");
  await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "Send" }));

  const [old, latest] = await screen.findAllByRole("region", { name: "Prepared changes" });
  expect(send.mock.calls[0][1].files?.[0].name).toBe("stock.xlsx");
  expect(within(old).queryByRole("button")).toBeNull();
  expect(old.textContent).toContain("newer version");
  expect(latest.querySelector("del")?.textContent).toBe("6");
  expect(apply).not.toHaveBeenCalled();

  fireEvent.click(within(latest).getByRole("button", { name: "Save records: 2" }));
  expect((await within(latest).findByRole("alert")).textContent).toBe("Emma: price must be positive");
  fireEvent.click(within(latest).getByRole("button", { name: "Save records: 2" }));
  expect((await within(latest).findByRole("status")).textContent).toBe("Saved");
  expect(within(latest).queryByRole("alert")).toBeNull();
  expect(apply).toHaveBeenLastCalledWith("c1", "new");
});

it("undoes what was done and says what could not be", async () => {
  const chat = (records: Partial<AgentChange>[], undoable: number): AgentConversation => ({
    id: "c1", title: "Post them", messages: [
      { role: "user", text: "Post them" },
      { role: "assistant", text: "Posted", changes: {
        id: "x", applied: records.every(({ state }) => state !== "PROPOSED"), undoable,
        records: records.map((each, index) => ({ action: "POST", state: "DONE", entity: "documents/orders", title: `SO-${index}`, link: null, fields: [], ...each })),
      } },
    ],
  });
  vi.spyOn(api, "listAgentModels").mockResolvedValue({ rows: [], nextCursor: null, hasMore: false });
  vi.spyOn(api, "listAgentConversations").mockResolvedValue({ rows: [{ id: "c1", title: "Post them" }], nextCursor: null, hasMore: false });
  vi.spyOn(api, "getAgentConversation").mockResolvedValue(chat([{ state: "PROPOSED" }, { state: "PROPOSED" }], 0));
  vi.spyOn(api, "sendAgentMessage").mockResolvedValue(chat([{ state: "PROPOSED" }, { state: "PROPOSED" }], 0));
  const apply = vi.spyOn(api, "applyAgentChanges")
    .mockResolvedValueOnce(chat([{}, { state: "PROPOSED", message: "Not enough stock" }], 1))
    .mockResolvedValueOnce(chat([{}, {}], 2));
  const undo = vi.spyOn(api, "undoAgentChanges").mockResolvedValueOnce(chat([{ state: "UNDONE" }, { state: "UNDONE" }], 0));
  render(<ChatHarness path="/" />);
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Write a message" }), { target: { value: "Post them" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "Send" }));

  const card = within(await screen.findByRole("region", { name: "Prepared changes" }));
  expect(card.queryByRole("button", { name: "Undo" })).toBeNull();
  fireEvent.click(card.getByRole("button", { name: "Confirm: 2" }));
  expect(await card.findByText("Not enough stock")).toBeTruthy();
  expect(card.getByRole("alert").textContent).toContain("Not everything went through");
  fireEvent.click(card.getByRole("button", { name: "Confirm: 1" }));
  expect((await card.findByRole("status")).textContent).toBe("Done");
  expect(apply).toHaveBeenCalledTimes(2);
  fireEvent.click(card.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(card.getByRole("status").textContent).toBe("Undone"));
  expect(undo).toHaveBeenCalledWith("c1", "x");
  expect(card.queryByRole("button")).toBeNull();
});

it("sends what the user allows, within the application's limit, and remembers it", async () => {
  const limit: AgentPermissions = { save: "AUTOMATIC", post: "ASK", delete: "OFF", commands: "ASK" };
  window.localStorage.setItem("onno.agent.permissions.", JSON.stringify({ post: "AUTOMATIC", commands: "OFF", save: 7 }));
  vi.spyOn(api, "listAgentModels").mockResolvedValue({ rows: [], nextCursor: null, hasMore: false });
  vi.spyOn(api, "listAgentConversations").mockResolvedValue({ rows: [], nextCursor: null, hasMore: false });
  const send = vi.spyOn(api, "sendAgentMessage").mockResolvedValue({ id: "c1", title: "Hi", messages: [] });
  try {
    render(<MemoryRouter><AgentChat open onOpenChange={() => {}} workspace permissions={limit} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "What the assistant may do" }));
    const group = (name: string) => within(screen.getByRole("group", { name }));
    expect(screen.queryByRole("group", { name: "Delete and restore" })).toBeNull();
    expect(group("Post and unpost").queryByRole("button", { name: "Automatic" })).toBeNull();
    expect(group("Post and unpost").getByRole("button", { name: "Ask" }).getAttribute("aria-pressed")).toBe("true");
    expect(group("Run commands and page actions").getByRole("button", { name: "Off" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(group("Create and change records").getByRole("button", { name: "Automatic" }));
    expect(screen.getByText(/Automatic acts without confirmation/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Write a message"), { target: { value: "Hi" } });
    await waitFor(() => expect(screen.getByLabelText("Send")).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByLabelText("Send"));
    const chosen = { save: "AUTOMATIC", post: "ASK", delete: "OFF", commands: "OFF" };
    await waitFor(() => expect(send.mock.calls[0]?.[1].permissions).toEqual(chosen));
    expect(JSON.parse(window.localStorage.getItem("onno.agent.permissions.")!)).toEqual(chosen);
  } finally {
    window.localStorage.removeItem("onno.agent.permissions.");
  }
});
