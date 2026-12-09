import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatGptChat } from "@/components/shell/chatgpt-chat";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps a fresh draft out of history and can delete a saved chat", async () => {
  const chats = new Map([
    ["first", { id: "first", title: "First chat", messages: [{ role: "assistant", text: "First reply" }] }],
  ]);
  const beforeScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
  const send = vi.fn();
  const remove = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/auth/chatgpt/models") {
      return Response.json({ rows: [{ id: "listed-model", label: "Listed Model", efforts: ["medium", "high"], defaultEffort: "medium" }], nextCursor: null, hasMore: false });
    }
    const suffix = path.replace("/api/auth/chatgpt/conversations", "");
    if (suffix === "") return Response.json({ rows: [...chats.values()], nextCursor: null, hasMore: false });
    if (suffix === "/messages") {
      const payload = JSON.parse(String(init?.body)) as { text: string };
      send(payload);
      const { text } = payload;
      const chat = {
        id: "second", title: text,
        messages: [{ role: "user", text }, { role: "assistant", text: "Second reply" }],
      };
      chats.set(chat.id, chat);
      return Response.json(chat);
    }
    if (init?.method === "DELETE") {
      remove(suffix.slice(1));
      chats.delete(suffix.slice(1));
      return new Response(null, { status: 204 });
    }
    return Response.json(chats.get(suffix.slice(1)));
  }));

  try {
    render(<ChatGptChat open onOpenChange={vi.fn()} onReconnect={vi.fn()} onDisconnect={vi.fn()}
      disconnecting={false} connectionError="" />);
    await screen.findByText("First reply");
    const plus = screen.getByRole<HTMLButtonElement>("button", { name: "New chat", exact: true });
    fireEvent.click(plus);
    await waitFor(() => expect(screen.queryByText("First reply")).toBeNull());
    expect(plus.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Chat history: New chat" }));
    expect(screen.queryByRole("button", { name: "New chat", exact: true, hidden: true })).not.toBeNull();
    expect(chats.size).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Chat history: New chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Model", exact: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Listed Model" }));
    fireEvent.click(screen.getByRole("button", { name: "Model", exact: true }));
    fireEvent.click(await screen.findByRole("button", { name: "High" }));
    fireEvent.click(screen.getByRole("button", { name: "Mode" }));
    fireEvent.click(screen.getByRole("button", { name: /^Plan/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Write a message" }), { target: { value: "Hello from chat two" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("Second reply");
    expect(send).toHaveBeenCalledWith({ text: "Hello from chat two", mode: "plan", model: "listed-model", effort: "high" });

    fireEvent.click(screen.getByRole("button", { name: "Chat history: Hello from chat two" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search chats" }), { target: { value: "first" } });
    expect(screen.queryByRole("button", { name: "Hello from chat two" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "First chat" }));
    await screen.findByText("First reply");
    expect(screen.queryByText("Second reply")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Chat history: First chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete chat First chat" }));
    const confirmation = await screen.findByRole("alertdialog", { name: "Delete chat" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Delete", exact: true }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("first"));
    await screen.findByText("Second reply");
  } finally {
    if (beforeScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", beforeScroll);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});
