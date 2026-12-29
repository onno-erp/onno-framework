import { MemoryRouter } from "react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentConnection } from "@/components/shell/agent-connection";
import { api, ApiError, type AgentStatus } from "@/lib/api";

const authorizeUrl = "https://auth.openai.com/oauth/authorize?state=abc";
const address = "http://127.0.0.1:1455/auth/callback?code=xyz&state=abc";
const provider = { authentication: "sign-in" as const, provider: "Acme AI", redirectUri: "http://127.0.0.1:1455/auth/callback" };
/** What parseApiError makes of a problem that has a code and no detail of its own. */
const problem = (code: string, status: number) =>
  new ApiError("Bad Gateway", status, undefined, undefined, [], code, undefined);
const emptyPage = { rows: [], nextCursor: null, hasMore: false };
const tab = { opener: {} as unknown, close: vi.fn(), location: { replace: vi.fn() } };

beforeEach(() => {
  vi.spyOn(api, "getAgentStatus").mockResolvedValue({ ready: false, ...provider });
  vi.spyOn(api, "startAgentConnection").mockResolvedValue({ authorizeUrl });
  vi.spyOn(api, "listAgentModels").mockResolvedValue(emptyPage);
  vi.spyOn(api, "listAgentConversations").mockResolvedValue(emptyPage);
  vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const dialog = () => screen.getByRole("dialog", { name: "Connect Acme AI" });
const field = () => screen.getByRole("textbox", { name: "Address of the page you landed on" });
const steps = () => screen.getAllByRole("listitem").map(step => step.getAttribute("data-state"));
const paste = (text: string) => fireEvent.paste(field(), { clipboardData: { getData: () => text } });

async function openSignIn() {
  render(<MemoryRouter><AgentConnection /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: "Agent" }));
  return screen.findByRole("dialog", { name: "Connect Acme AI" });
}

async function toBrowserStep() {
  await openSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Continue in browser" }));
  await screen.findByText("Waiting for you in the browser…");
}

it("explains the connection, then waits in the same dialog while the browser tab is open", async () => {
  const first = await openSignIn();
  expect(first.textContent).toContain("Your messages are sent to Acme AI.");
  // Every step is on screen before anything starts.
  expect(steps()).toEqual(["upcoming", "upcoming", "upcoming"]);
  expect(screen.getAllByRole("heading", { level: 3 }).map(heading => heading.textContent))
    .toEqual(["Approve access", "Copy the address", "Paste it here"]);
  fireEvent.click(screen.getByRole("button", { name: "Continue in browser" }));
  await screen.findByText("Waiting for you in the browser…");
  expect(tab.location.replace).toHaveBeenCalledWith(authorizeUrl);
  expect(tab.opener).toBeNull();

  // The first two steps happen in the other tab; coming back moves on to pasting.
  expect(steps()).toEqual(["current", "current", "upcoming"]);
  expect(field().getAttribute("placeholder")).toBe("http://127.0.0.1:1455/auth/callback?code=…");
  await waitFor(() => expect(document.activeElement).toBe(field()));
  fireEvent.focus(window);
  expect(steps()).toEqual(["done", "done", "current"]);
  expect(screen.getAllByRole("listitem")[2].getAttribute("aria-current")).toBe("step");
  expect(screen.getByRole("link", { name: "Open it again" }).getAttribute("href")).toBe(authorizeUrl);
  expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", true);

  fireEvent.click(screen.getByRole("button", { name: "Start over" }));
  await waitFor(() => expect(api.startAgentConnection).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(steps()).toEqual(["current", "current", "upcoming"]));
});

it("puts the sign-in link in the first step when the browser blocks the new tab", async () => {
  vi.mocked(window.open).mockReturnValue(null);
  await toBrowserStep();
  const first = within(screen.getAllByRole("listitem")[0]);
  expect(first.getByText("Your browser blocked the new tab. Open the sign-in page and approve access.")).toBeTruthy();
  expect(first.getByRole("link", { name: "Open sign-in page" }).getAttribute("href")).toBe(authorizeUrl);
});

it("connects as soon as the address is pasted, confirms, and opens a chat with the composer focused", async () => {
  let connected!: (value: AgentStatus) => void;
  const finish = vi.spyOn(api, "finishAgentConnection").mockImplementation(() => new Promise(resolve => { connected = resolve; }));
  await toBrowserStep();
  paste("just some text");
  expect(finish).not.toHaveBeenCalled();
  paste(`  ${address}\n`);
  expect(finish).toHaveBeenCalledWith(address);
  expect(await screen.findByText("Connecting…")).toBeTruthy();
  expect(steps()).toEqual(["done", "done", "done"]);
  expect(field()).toHaveProperty("disabled", true);

  connected({ ready: true, ...provider });
  expect(await screen.findByRole("dialog", { name: "Acme AI is connected" })).toBeTruthy();
  const composer = await screen.findByRole("textbox", { name: "Write a message" }, { timeout: 3000 });
  expect(screen.queryByRole("dialog", { name: "Acme AI is connected" })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(composer));
});

it("reads the address from the clipboard when the browser allows it", async () => {
  const finish = vi.spyOn(api, "finishAgentConnection").mockResolvedValue({ ready: true, ...provider });
  const readText = vi.fn().mockResolvedValueOnce("meeting notes").mockResolvedValueOnce(address);
  vi.stubGlobal("navigator", { ...navigator, userAgent: navigator.userAgent, clipboard: { readText } });
  await toBrowserStep();
  fireEvent.click(screen.getByRole("button", { name: "Paste from clipboard" }));
  // Something else was on the clipboard: it is shown, with what to copy instead.
  expect((await screen.findByRole("alert")).textContent).toContain("That is not the right address.");
  expect(field()).toHaveProperty("value", "meeting notes");
  expect(finish).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Paste from clipboard" }));
  await waitFor(() => expect(finish).toHaveBeenCalledWith(address));
});

it("keeps the pasted address and reports the failure in the step it belongs to", async () => {
  vi.spyOn(api, "finishAgentConnection").mockRejectedValue(problem("agent.error.state", 400));
  await toBrowserStep();
  fireEvent.change(field(), { target: { value: "http://127.0.0.1:1455/auth/callback?code=old" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("This address is from an earlier sign-in. Copy it again from the tab that just opened.");
  expect(screen.getAllByRole("listitem")[2].contains(alert)).toBe(true);
  expect(steps()).toEqual(["done", "done", "current"]);
  expect(field()).toHaveProperty("value", "http://127.0.0.1:1455/auth/callback?code=old");
  expect(field().getAttribute("aria-describedby")).toBe(alert.id);
});

it("drops the sign-in when the dialog closes", async () => {
  let started!: (value: { authorizeUrl: string }) => void;
  vi.mocked(api.startAgentConnection).mockImplementation(() => new Promise(resolve => { started = resolve; }));
  await openSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Continue in browser" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  started({ authorizeUrl });
  await waitFor(() => expect(tab.close).toHaveBeenCalled());
  // Reopening starts from the beginning, not in the middle of the abandoned sign-in.
  fireEvent.click(screen.getByRole("button", { name: "Agent" }));
  expect(within(dialog()).getByRole("button", { name: "Continue in browser" })).toBeTruthy();
  expect(screen.queryByText("Waiting for you in the browser…")).toBeNull();

  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("stays out of the way on a phone, where the bottom navigation owns the bottom edge", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.startsWith("not all"), media: query,
    addEventListener: () => {}, removeEventListener: () => {},
  }));
  render(<MemoryRouter><AgentConnection /></MemoryRouter>);
  await waitFor(() => expect(api.getAgentStatus).toHaveBeenCalled());
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(screen.queryByRole("button", { name: "Agent" })).toBeNull();
});

it("opens the composer straight away when the server's key answers", async () => {
  vi.mocked(api.getAgentStatus).mockResolvedValue({ authentication: "api-key", ready: true });
  render(<MemoryRouter><AgentConnection /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: "Agent" }));
  expect(screen.getByRole("textbox", { name: "Write a message" })).toBeTruthy();
  // No account of one's own, so nothing to disconnect.
  expect(screen.queryByRole("button", { name: "Chat settings" })).toBeNull();
  expect(api.startAgentConnection).not.toHaveBeenCalled();
});

it("asks to sign in again when the server lost the session", async () => {
  vi.mocked(api.getAgentStatus).mockResolvedValue({ ready: true, ...provider });
  let lapse!: (reason: unknown) => void;
  vi.spyOn(api, "sendAgentMessage").mockReturnValue(new Promise((_, reject) => { lapse = reject; }));
  render(<MemoryRouter><AgentConnection /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: "Agent" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Chat history" })).toHaveProperty("disabled", false));
  fireEvent.change(screen.getByRole("textbox", { name: "Write a message" }), { target: { value: "Hello" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  // Attached at the last moment: still being read when the session turns out to be over.
  fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "note.txt")] } });
  lapse(problem("agent.error.reconnect", 409));
  await waitFor(() => expect(within(dialog()).getByRole("alert").textContent).toBe("Connect Acme AI again to send a message."));
  // After signing in again the message is still there to send, once and with its file.
  vi.spyOn(api, "finishAgentConnection").mockResolvedValue({ ready: true, ...provider });
  fireEvent.click(screen.getByRole("button", { name: "Continue in browser" }));
  await screen.findByText("Waiting for you in the browser…");
  paste(address);
  expect(await screen.findByRole("textbox", { name: "Write a message" }, { timeout: 3000 })).toHaveProperty("value", "Hello");
  expect(screen.getAllByText("note.txt")).toHaveLength(1);
});

it("keeps what every chat was waiting to send, and what was typed before the models loaded", async () => {
  vi.mocked(api.getAgentStatus).mockResolvedValue({ ready: true, ...provider });
  let modelsFail!: (reason: unknown) => void;
  vi.mocked(api.listAgentModels).mockReturnValue(new Promise((_, reject) => { modelsFail = reject; }));
  const lapse: ((reason: unknown) => void)[] = [];
  vi.spyOn(api, "sendAgentMessage").mockImplementation(() => new Promise((_, reject) => { lapse.push(reject); }));
  render(<MemoryRouter><AgentConnection /></MemoryRouter>);
  const agent = await screen.findByRole("button", { name: "Agent" });
  await waitFor(() => expect(screen.getByRole("button", { name: "Chat history" })).toHaveProperty("disabled", false));
  const type = (value: string) => {
    fireEvent.click(agent);
    fireEvent.change(screen.getByRole("textbox", { name: "Write a message" }), { target: { value } });
  };
  for (const text of ["One", "Two"]) {
    type(text);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
  }
  // In the chat that is still waiting for "Two", so both failures know of it.
  fireEvent.change(screen.getByRole("textbox", { name: "Write a message" }), { target: { value: "Three" } });
  modelsFail(problem("agent.error.reconnect", 409));
  await waitFor(() => expect(dialog()).toBeTruthy());
  lapse.forEach(reject => reject(problem("agent.error.reconnect", 409)));

  vi.mocked(api.listAgentModels).mockResolvedValue({ rows: [], nextCursor: null, hasMore: false });
  vi.spyOn(api, "finishAgentConnection").mockResolvedValue({ ready: true, ...provider });
  fireEvent.click(screen.getByRole("button", { name: "Continue in browser" }));
  await screen.findByText("Waiting for you in the browser…");
  paste(address);
  expect(await screen.findByRole("textbox", { name: "Write a message" }, { timeout: 3000 })).toHaveProperty("value", "Three\n\nOne\n\nTwo");
});

async function disconnect() {
  render(<MemoryRouter><AgentConnection /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: "Agent" }));
  // Opening the chat focuses the composer a frame later, which would close a menu opened before that.
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Write a message" })));
  fireEvent.click(screen.getByRole("button", { name: "Chat settings" }));
  expect(screen.getByText("Acme AI is connected as ann@example.invalid.")).toBeTruthy();
  fireEvent.click(await screen.findByRole("menuitem", { name: "Disconnect" }));
}

it("returns to sign-in and says so when the provider did not confirm the disconnect", async () => {
  vi.mocked(api.getAgentStatus).mockResolvedValue({ ready: true, email: "ann@example.invalid", ...provider });
  vi.spyOn(api, "disconnectAgent").mockRejectedValue(problem("agent.error.revocation", 502));
  await disconnect();
  expect((await screen.findByRole("dialog", { name: "Connect Acme AI" })).textContent).toContain("did not confirm it");
});

it("stays connected and shows the failure when the disconnect never reached the server", async () => {
  vi.mocked(api.getAgentStatus).mockResolvedValue({ ready: true, email: "ann@example.invalid", ...provider });
  vi.spyOn(api, "disconnectAgent").mockRejectedValue(new TypeError("Failed to fetch"));
  await disconnect();
  expect((await screen.findByText("Something went wrong. Try again.")).getAttribute("role")).toBe("alert");
  expect(screen.getByRole("textbox", { name: "Write a message" })).toBeTruthy();
});
