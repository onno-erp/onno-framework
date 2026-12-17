import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AiAgent } from "@/components/shell/ai-agent";
import { ChatGptSignInDialog } from "@/components/shell/chatgpt-sign-in-dialog";
import { api, ApiError } from "@/lib/api";

const signInUrl = "https://auth.openai.com/authorize";
const callback = "http://127.0.0.1:1455/auth/callback?state=test&code=code&client_id=oaiapp_test";

beforeEach(() => {
  vi.spyOn(window, "open").mockReturnValue(null);
  vi.spyOn(api, "startChatGptConnection").mockResolvedValue({ authorizeUrl: signInUrl });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function startSignIn() {
  fireEvent.click(screen.getByRole("button", { name: "Continue in browser" }));
  return screen.findByRole("textbox", { name: "Callback address" });
}

function paste(field: HTMLElement, value: string) {
  fireEvent.paste(field, { clipboardData: { getData: () => value } });
}

it("offers the browser link when a popup is blocked and opens the chat after one automatic submission", async () => {
  vi.spyOn(api, "getAiAgentStatus").mockResolvedValue({ authentication: "chatgpt", ready: false });
  vi.spyOn(api, "listAiAgentModels").mockResolvedValue({ rows: [], nextCursor: null, hasMore: false });
  vi.spyOn(api, "listAiAgentConversations").mockResolvedValue({ rows: [], nextCursor: null, hasMore: false });
  const finish = vi.spyOn(api, "finishChatGptConnection").mockResolvedValue({ connected: true });
  render(<AiAgent />);
  fireEvent.click(await screen.findByRole("button", { name: "Agent" }));
  const field = await startSignIn();
  expect(screen.getByRole("link")).toHaveAttribute("href", signInUrl);
  paste(field, `  ${callback}  `);
  paste(field, callback);
  expect(finish).toHaveBeenCalledExactlyOnceWith(callback);
  await screen.findByRole("textbox", { name: "Write a message" });
});

it("keeps the pasted value on a server error and allows manual retry", async () => {
  const connected = vi.fn();
  const finish = vi.spyOn(api, "finishChatGptConnection")
    .mockRejectedValueOnce(new ApiError("chatgpt.error.state", 400))
    .mockResolvedValueOnce({ connected: true });
  render(<ChatGptSignInDialog onClose={vi.fn()} onConnected={connected} />);
  const field = await startSignIn();
  paste(field, callback.replace("http://", ""));
  expect(await screen.findByRole("alert")).toHaveTextContent("This link belongs to a different attempt");
  expect(field).toHaveValue(callback.replace("http://", ""));
  fireEvent.submit(field.closest("form")!);
  await waitFor(() => expect(connected).toHaveBeenCalledTimes(1));
  expect(finish).toHaveBeenCalledTimes(2);
});

it("automatically submits only a complete loopback callback", async () => {
  const finish = vi.spyOn(api, "finishChatGptConnection").mockResolvedValue({ connected: true });
  render(<ChatGptSignInDialog onClose={vi.fn()} onConnected={vi.fn()} />);
  const field = await startSignIn();
  paste(field, "https://example.invalid/auth/callback?state=test&code=code&client_id=oaiapp_test");
  paste(field, "http://127.0.0.1:1455/auth/callback?state=test");
  expect(finish).not.toHaveBeenCalled();
});
