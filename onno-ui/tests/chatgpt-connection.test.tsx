import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatGptConnection } from "@/components/shell/chatgpt-connection";
import { api, ApiError } from "@/lib/api";

const authorizeUrl = "https://auth.openai.com/oauth/authorize?state=abc";
const callback = "http://127.0.0.1:1455/auth/callback?code=xyz&state=abc";
const emptyPage = { rows: [], nextCursor: null, hasMore: false };
const tab = { opener: {} as unknown, close: vi.fn(), location: { replace: vi.fn() } };

beforeEach(() => {
  vi.spyOn(api, "getChatGptConnection").mockResolvedValue({ connected: false });
  vi.spyOn(api, "startChatGptConnection").mockResolvedValue({ authorizeUrl });
  vi.spyOn(api, "listChatGptModels").mockResolvedValue(emptyPage);
  vi.spyOn(api, "listChatGptConversations").mockResolvedValue(emptyPage);
  vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function openSignIn() {
  render(<ChatGptConnection />);
  fireEvent.click(await screen.findByRole("button", { name: "New chat" }));
  return screen.findByRole("dialog", { name: "Connect ChatGPT" });
}

async function toSecondStep(opened?: HTMLElement) {
  const first = opened ?? await openSignIn();
  fireEvent.click(screen.getAllByRole("button", { name: "Connect ChatGPT" }).find(button => first.contains(button))!);
  await screen.findByRole("dialog", { name: "Finish signing in" });
  return screen.getByRole("textbox", { name: "Address copied from the sign-in tab" });
}

const paste = (field: HTMLElement, text: string) => fireEvent.paste(field, { clipboardData: { getData: () => text } });

it("explains the connection in a modal, then walks through the sign-in steps", async () => {
  const first = await openSignIn();
  expect(first.textContent).toContain("Your messages are sent to OpenAI.");
  const field = await toSecondStep(first);
  expect(tab.location.replace).toHaveBeenCalledWith(authorizeUrl);
  expect(tab.opener).toBeNull();
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect(screen.getByRole("link", { name: "Open sign-in page again" }).getAttribute("href")).toBe(authorizeUrl);
  expect(screen.getByRole("button", { name: "Finish connecting" })).toHaveProperty("disabled", true);

  // "Start over" asks for a fresh attempt.
  fireEvent.click(screen.getByRole("button", { name: "Start over" }));
  await waitFor(() => expect(api.startChatGptConnection).toHaveBeenCalledTimes(2));
});

it("shows the sign-in link when the browser blocks the new tab", async () => {
  vi.mocked(window.open).mockReturnValue(null);
  await toSecondStep();
  expect(screen.getByText("Your browser blocked the sign-in tab. Open it from here.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open ChatGPT sign-in" }).getAttribute("href")).toBe(authorizeUrl);
});

it("finishes as soon as a callback address is pasted and opens a chat with the composer focused", async () => {
  const finish = vi.spyOn(api, "finishChatGptConnection").mockResolvedValue({ connected: true });
  const field = await toSecondStep();
  paste(field, "not an address");
  expect(finish).not.toHaveBeenCalled();
  paste(field, `  ${callback}\n`);
  expect(finish).toHaveBeenCalledWith(callback);
  const composer = await screen.findByRole("textbox", { name: "Write a message" });
  expect(screen.queryByRole("dialog", { name: "Finish signing in" })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(composer));
});

it("keeps the pasted address and reports the failure under it", async () => {
  vi.spyOn(api, "finishChatGptConnection").mockRejectedValue(new ApiError("chatgpt.error.state", 400));
  const field = await toSecondStep();
  fireEvent.change(field, { target: { value: "http://127.0.0.1:1455/auth/callback?code=old" } });
  fireEvent.click(screen.getByRole("button", { name: "Finish connecting" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("This link belongs to a different attempt. Use the latest sign-in link.");
  expect(field).toHaveProperty("value", "http://127.0.0.1:1455/auth/callback?code=old");
  expect(field.getAttribute("aria-describedby")).toBe(alert.id);
});

it("drops the attempt when the modal closes", async () => {
  let started!: (value: { authorizeUrl: string }) => void;
  vi.mocked(api.startChatGptConnection).mockImplementation(() => new Promise(resolve => { started = resolve; }));
  const first = await openSignIn();
  fireEvent.click(screen.getAllByRole("button", { name: "Connect ChatGPT" }).find(button => first.contains(button))!);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  started({ authorizeUrl });
  await waitFor(() => expect(tab.close).toHaveBeenCalled());
  // Reopening starts at the first step, not in the middle of the abandoned attempt.
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  expect(await screen.findByRole("dialog", { name: "Connect ChatGPT" })).toBeTruthy();
  expect(screen.queryByRole("dialog", { name: "Finish signing in" })).toBeNull();

  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
