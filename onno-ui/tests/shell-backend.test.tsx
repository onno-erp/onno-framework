import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "@/App";
import { LoginLayout, useSignIn, type LoginPageProps } from "@/components/auth/sign-in";
import { ApiError, parseApiError } from "@/lib/api";
import { emptyModel, resolveBackend, type AppBackend } from "@/lib/shell-backend";
import type { AuthUser } from "@/lib/types";
import { stubScreenWidth } from "./viewport-fixtures";

const anonymous: AuthUser = { authenticated: false, username: "", roles: [] };
const ivanov: AuthUser = { authenticated: true, username: "ivanov", roles: ["ROLE_user"] };

function Home() {
  return <h1>Portal home</h1>;
}

/** An app server that is not onno's: it knows one account and nothing else. */
function portalBackend(): AppBackend & { signedIn: boolean; lockedOut: boolean } {
  const backend = {
    signedIn: false,
    lockedOut: false,
    auth: {
      me: vi.fn(async () => (backend.signedIn ? ivanov : anonymous)),
      login: vi.fn(async (username: string, password: string) => {
        if (backend.lockedOut) throw new ApiError("Слишком много попыток", 423);
        if (username !== "ivanov" || password !== "secret") throw new ApiError("Неверный логин или пароль", 401);
        backend.signedIn = true;
        return ivanov;
      }),
      logout: vi.fn(async () => {
        backend.signedIn = false;
      }),
      methods: vi.fn(async () => ({
        passwordEnabled: true,
        providers: [],
        mode: "portal",
        demoAccounts: [{ label: "Ivanov (demo)", username: "ivanov", password: "secret" }],
      })),
    },
    config: { locale: "ru", messages: { "login.title": "Вход" } },
    branding: { appName: "IT support" },
  };
  return backend;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  window.history.pushState({}, "", "/");
  fetchMock = vi.fn(async () => new Response("{}", { status: 404 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("EventSource", vi.fn());
  stubScreenWidth(1280);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("defineApp({ backend })", () => {
  it("signs in and renders the app's pages without calling onno's API", async () => {
    const backend = portalBackend();
    render(<App app={{ backend, pages: [{ path: "/", component: Home, label: "Home" }] }} />);

    expect(await screen.findByText("Вход")).toBeTruthy();
    expect(window.location.pathname).toBe("/login");
    await waitFor(() => expect(document.title).toBe("IT support"));

    fireEvent.click(await screen.findByRole("button", { name: /Ivanov \(demo\)/ }));

    expect(await screen.findByRole("heading", { name: "Portal home" }, { timeout: 5000 })).toBeTruthy();
    expect(backend.auth.login).toHaveBeenCalledWith("ivanov", "secret", undefined);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the backend's refusals on the login page", async () => {
    const backend = portalBackend();
    backend.config = { locale: "ru", messages: { "login.invalid": "Неверный логин или пароль" } };
    backend.auth.methods = vi.fn(async () => ({ passwordEnabled: true, providers: [], mode: "portal", demoAccounts: [] }));
    window.history.pushState({}, "", "/login");
    render(<App app={{ backend, pages: [{ path: "/", component: Home }] }} />);

    const submit = async (username: string) => {
      fireEvent.change(await screen.findByLabelText("Username"), { target: { value: username } });
      fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong" } });
      fireEvent.submit(screen.getByLabelText("Password").closest("form")!);
    };

    await submit("ivanov");
    expect(await screen.findByText("Неверный логин или пароль")).toBeTruthy();

    backend.lockedOut = true;
    await submit("ivanov");
    expect(await screen.findByText("Слишком много попыток")).toBeTruthy();
    expect(window.location.pathname).toBe("/login");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows a custom login method's 401 message but localizes bare statuses and title-only problems", async () => {
    const backend = portalBackend();
    backend.config = { locale: "ru", messages: { "login.error.generic": "Не удалось войти" } };
    backend.auth.loginWith = vi.fn(async (method: string) => {
      if (method === "otp") throw new ApiError("Код просрочен", 401);
      if (method === "titleOnly") {
        throw await parseApiError(new Response(JSON.stringify({
          type: "about:blank", title: "Forbidden", status: 403, detail: "Forbidden",
        }), { status: 403 }));
      }
      throw new ApiError("403 Forbidden", 403);
    });
    function CustomLogin(_props: LoginPageProps) {
      const signIn = useSignIn();
      const [error, setError] = useState<string | null>(null);
      return (
        <LoginLayout error={error}>
          <button onClick={() => void signIn.method("otp", {}).catch((e: Error) => setError(e.message))}>OTP</button>
          <button onClick={() => void signIn.method("titleOnly", {}).catch((e: Error) => setError(e.message))}>TitleOnly</button>
          <button onClick={() => void signIn.method("proxy", {}).catch((e: Error) => setError(e.message))}>Proxy</button>
        </LoginLayout>
      );
    }
    window.history.pushState({}, "", "/login");
    render(<App app={{ backend, login: CustomLogin, pages: [{ path: "/", component: Home }] }} />);

    // Wait for initial backend config/branding promises (including locale) to settle before clicking.
    expect(await screen.findByText("IT support")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "OTP" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Код просрочен");

    fireEvent.click(screen.getByRole("button", { name: "TitleOnly" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Не удалось войти"));

    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Не удалось войти"));
  });
});

describe("resolveBackend", () => {
  it("fills what the app leaves out with nothing, never with onno's endpoints", async () => {
    const backend = portalBackend();
    backend.signedIn = true;
    const shell = resolveBackend({ auth: backend.auth });

    expect(await shell.model()).toEqual(emptyModel(ivanov));
    expect(await shell.config()).toEqual({});
    expect(await shell.branding()).toEqual({});
    expect(await shell.theme()).toEqual({});
    expect(shell.events).toBeNull();
    expect(shell.notifications).toBeNull();
    expect(shell.presence).toBeNull();
    await expect(shell.auth.loginWith("code", {})).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the app's model, config and branding loaders", async () => {
    const backend = portalBackend();
    const model = { ...emptyModel(ivanov), roles: ["USER"] };
    const shell = resolveBackend({
      auth: backend.auth,
      model: async () => model,
      config: async () => ({ locale: "ru" }),
      branding: async () => ({ appName: "Loaded" }),
    });

    expect(await shell.model()).toBe(model);
    expect(await shell.config()).toEqual({ locale: "ru" });
    expect(await shell.branding()).toEqual({ appName: "Loaded" });
  });

  it("gives a pages-only user every permission", () => {
    expect(emptyModel(ivanov).user).toMatchObject({ username: "ivanov", roles: ["USER"], unrestricted: true });
  });
});
