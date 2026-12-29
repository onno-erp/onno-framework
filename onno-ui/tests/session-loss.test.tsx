import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import { hasUnsavedEdits, holdPage } from "@/lib/page-leave";
import { claimStoredDrafts, hasStoredDrafts, userMark } from "@/lib/private-storage";
import { configureBackend, type AppBackend } from "@/lib/shell-backend";
import { AuthProvider, useAuth } from "@/providers/auth-provider";

const leavePage = vi.hoisted(() => vi.fn());
vi.mock("@/lib/page-leave", async (original) => ({ ...(await original<object>()), leavePage }));

const anna = { authenticated: true, username: "anna", roles: [], mode: "database" };
const nobody = { authenticated: false, username: "", roles: [], mode: "database" };
const form = {};
let me: ReturnType<typeof vi.fn>;
let login: ReturnType<typeof vi.fn>;
let logout: ReturnType<typeof vi.fn>;

function Probe() {
  const auth = useAuth();
  return <>
    <output>{auth.loading ? "loading" : auth.user ? `${auth.user.username}${auth.expired ? " expired" : ""}` : auth.unreachable ? "unreachable" : "signed out"}</output>
    <button onClick={() => void auth.refresh()}>check</button>
    <button onClick={() => void auth.login("x", "y").catch(() => {})}>sign in</button>
    <button onClick={() => void auth.logout().catch(() => {})}>sign out</button>
  </>;
}
const state = (text: string) => waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(new RegExp(`^${text}$`)));
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); };

beforeEach(() => {
  me = vi.fn(async () => anna);
  login = vi.fn(async () => anna);
  logout = vi.fn(async () => {});
  leavePage.mockClear();
  configureBackend({ auth: { me, login, logout, methods: vi.fn() } } as unknown as AppBackend);
  render(<AuthProvider><Probe /></AuthProvider>);
});
afterEach(() => { holdPage(form, false); cleanup(); configureBackend(undefined); });

describe("a session that ends under the user", () => {
  it("an unanswered check is not a sign-out", async () => {
    await state("anna");
    me.mockRejectedValue(new TypeError("Failed to fetch"));
    await press("check");
    await state("anna");
    me.mockRejectedValue(new ApiError("Bad gateway", 502));
    await press("check");
    await state("anna");
  });

  it("a lapsed session shows the login screen, unless a form holds unsaved edits", async () => {
    await state("anna");
    holdPage(form, true);
    me.mockResolvedValue(nobody);
    await press("check");
    await state("anna expired");
    login.mockRejectedValueOnce(new ApiError("Unauthorized", 401));
    await press("sign in");
    await state("anna expired");
    await press("sign in");
    await state("anna");
    expect(hasUnsavedEdits()).toBe(true);
    expect(leavePage).not.toHaveBeenCalled();

    holdPage(form, false);
    await press("check");
    await state("signed out");
  });

  it("another user gets a new page, never the first one's screen", async () => {
    await state("anna");
    holdPage(form, true);
    me.mockResolvedValue(nobody);
    await press("check");
    login.mockResolvedValue({ ...anna, username: "boris" });
    await press("sign in");
    expect(leavePage).toHaveBeenCalledWith("/");
    await state("loading");
  });

  it("a sign-in as someone else in another tab takes this page away at once; as the same user it renews it", async () => {
    await state("anna");
    const otherTab = new BroadcastChannel("onno-session");
    holdPage(form, true);
    me.mockResolvedValue(nobody);
    await press("check");
    await state("anna expired");
    me.mockResolvedValue(anna);
    otherTab.postMessage({ type: "signed-in", user: userMark("anna") });
    await state("anna");
    expect(leavePage).not.toHaveBeenCalled();
    // A backend that keeps a session per tab still answers this tab's own user.
    me.mockClear();
    otherTab.postMessage({ type: "signed-in", user: userMark("boris") });
    await waitFor(() => expect(me).toHaveBeenCalled());
    await state("anna");
    expect(leavePage).not.toHaveBeenCalled();
    // The page is covered from the message on, until there is an answer about who it is.
    let answer = (_: unknown) => {};
    me.mockReturnValueOnce(new Promise((_, reject) => { answer = reject; }));
    otherTab.postMessage({ type: "signed-in", user: userMark("boris") });
    await state("anna expired");
    await act(async () => answer(new ApiError("Bad gateway", 502)));
    await state("anna expired");
    me.mockResolvedValue(anna);
    await press("check");
    await state("anna");
    me.mockResolvedValue({ ...anna, username: "boris" });
    otherTab.postMessage({ type: "signed-in", user: userMark("boris") });
    await waitFor(() => expect(leavePage).toHaveBeenCalledWith("/"));
    otherTab.close();
  });

  it("waits for a slow answer about whose session it is instead of asking over it", async () => {
    await state("anna");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let answer = (_: unknown) => {};
      me.mockClear();
      me.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      const otherTab = new BroadcastChannel("onno-session");
      otherTab.postMessage({ type: "signed-in", user: userMark("boris") });
      await vi.waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("anna expired"));
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(me).toHaveBeenCalledTimes(1);
      await act(async () => answer(anna));
      expect(screen.getByRole("status").textContent).toBe("anna");
      otherTab.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks every guard on the page whether something would be lost", () => {
    const guard = (event: Event) => event.preventDefault();
    expect(hasUnsavedEdits()).toBe(false);
    window.addEventListener("beforeunload", guard);
    expect(hasUnsavedEdits()).toBe(true);
    window.removeEventListener("beforeunload", guard);
    expect(hasUnsavedEdits()).toBe(false);
  });

  it("an answer from before a sign-out or sign-in does not count", async () => {
    cleanup();
    let first = (_: unknown) => {};
    me.mockReturnValueOnce(new Promise((resolve) => { first = resolve; })).mockResolvedValue(nobody);
    render(<AuthProvider><Probe /></AuthProvider>);
    await state("loading");
    const otherTab = new BroadcastChannel("onno-session");
    otherTab.postMessage({ type: "signed-out" });
    await state("signed out");
    await act(async () => first(anna));
    await state("signed out");
    otherTab.close();

    cleanup();
    me.mockReturnValueOnce(new Promise(() => {}));
    render(<AuthProvider><Probe /></AuthProvider>);
    await press("sign in");
    await state("anna");
  });

  it("keeps stored drafts for their author only, across page loads", () => {
    const draft = "onno.crm.draft.v1|a|b";
    claimStoredDrafts("anna");
    localStorage.setItem(draft, "typed");
    claimStoredDrafts("anna");
    expect(hasStoredDrafts()).toBe(true);
    claimStoredDrafts("boris");
    expect(hasStoredDrafts()).toBe(false);
  });

  it("a sign-out forgets drafts and loads a new page; an unanswered one says nothing changed", async () => {
    await state("anna");
    localStorage.setItem("onno.crm.draft.v1|a|b", "typed");
    localStorage.setItem("onno-ui-theme", "dark");
    logout.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    me.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await press("sign out");
    await state("anna");
    logout.mockRejectedValueOnce(new ApiError("Bad gateway", 502));
    await press("sign out");
    await state("anna");
    expect(leavePage).not.toHaveBeenCalled();
    expect(localStorage.getItem("onno.crm.draft.v1|a|b")).toBe("typed");
    await press("sign out");
    expect(leavePage).toHaveBeenCalledWith("/login");
    expect(localStorage.getItem("onno.crm.draft.v1|a|b")).toBeNull();
    expect(localStorage.getItem("onno-ui-theme")).toBe("dark");
  });
});
