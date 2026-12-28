import { api, parseApiError, streamUiEvents, type AgentStatus, type NotificationPage, type PresenceSnapshot, type PresenceState } from "./api";
import { normalizeRole, type AppModel } from "./app-model";
import type { AppConfig, AuthUser, Branding, UiEvent } from "./types";
import type { LoginMethods } from "../components/auth/sign-in";

/**
 * Sign-in for an app whose server is not onno's. The shell calls these where it would call
 * `/api/auth/*` and `/api/ui/login`; everything else about the session (cookies, CSRF, tokens)
 * is the app's own.
 */
export interface AuthBackend {
  /**
   * The current session. Resolve `{ authenticated: false, username: "", roles: [] }` when nobody
   * is signed in — a rejection is treated as a transient failure, not as "signed out".
   */
  me: () => Promise<AuthUser>;
  /**
   * Sign in with a password. Reject with an `ApiError`: status 401 shows the localized
   * `login.invalid`, any other status (a lockout's 423, …) shows the error's own message.
   */
  login: (username: string, password: string, remember?: boolean) => Promise<AuthUser>;
  logout: () => Promise<void>;
  /** What the login page offers: the password form, SSO buttons, demo accounts. */
  methods: () => Promise<LoginMethods>;
  /** Sign in through another method (`useSignIn().method`). Omitted: such a sign-in is refused. */
  loginWith?: (method: string, credentials: Record<string, unknown>) => Promise<AuthUser>;
  /** A method's first step (`useSignIn().challenge`), e.g. send a code. */
  challenge?: (method: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

/** The chrome settings a custom backend may supply; the rest of `GET /api/config` is onno's own. */
export type ShellConfig = Pick<AppConfig, "locale" | "timeZone" | "messages">;

/**
 * Where the shell gets what it needs before it can render: the session, the business model, the
 * chrome strings and the branding. `defineApp({ backend })` replaces onno's REST endpoints with
 * the app's own, for a UI served by something other than `onno-web-starter`.
 *
 * Only `auth` is required. A shell on a custom backend has no live events, notifications,
 * presence or agent chat, and renders only the app's own `pages` unless `model` describes entities.
 */
export interface AppBackend {
  auth: AuthBackend;
  /**
   * The business model for the signed-in user. Omitted: an empty model (no entities) for the user
   * `auth.me()` reports, holding every permission.
   */
  model?: () => Promise<AppModel>;
  /** Locale, time zone and chrome strings; a value or a loader. Omitted: the bundled English. */
  config?: ShellConfig | (() => Promise<ShellConfig>);
  /** App name, logo, mark and palette; a value or a loader. Omitted: unbranded. */
  branding?: Branding | (() => Promise<Branding>);
}

/** The notifications endpoints; null when the backend has none. */
type NotificationsBackend = {
  list: (opts?: { unread?: boolean; cursor?: string }) => Promise<NotificationPage>;
  markRead: (id: string) => Promise<{ unreadCount: number }>;
  markAllRead: () => Promise<{ marked: number; unreadCount: number }>;
};

/** The presence endpoints; null when the backend has none. */
type PresenceBackend = {
  snapshot: () => Promise<PresenceSnapshot>;
  send: (path: string, action: "enter" | "heartbeat") => Promise<PresenceState>;
  leave: (path: string) => void;
};

/** Every backend call the shell itself makes, resolved from onno's REST API or an {@link AppBackend}. */
export type ShellBackend = {
  auth: Required<AuthBackend>;
  model: () => Promise<AppModel>;
  /** The full config for onno's server; a custom backend's carries only {@link ShellConfig}. */
  config: () => Promise<Partial<AppConfig>>;
  branding: () => Promise<Branding>;
  /** Server-sent CSS variables (`GET /api/theme`); empty for a custom backend. */
  theme: () => Promise<Record<string, string>>;
  /** The live-event stream; null when the backend sends none. */
  events: ((onEvent: (event: UiEvent) => void, signal: AbortSignal, onActivity?: () => void) => Promise<void>) | null;
  notifications: NotificationsBackend | null;
  presence: PresenceBackend | null;
  /** Whether the server offers the agent chat; null when the backend has none. */
  agentStatus: (() => Promise<AgentStatus>) | null;
};

async function fetchOnnoJson<T>(url: string): Promise<T> {
  // The shell's own bootstrap reads, kept off the toast-reporting api layer.
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw await parseApiError(response);
  return (await response.json()) as T;
}

/** onno's own server (`onno-web-starter`): the default. */
export const onnoBackend: ShellBackend = {
  auth: {
    me: () => api.getCurrentUser(),
    login: (username, password, remember) => api.login(username, password, remember),
    logout: () => api.logout(),
    methods: () => fetchOnnoJson<LoginMethods>("/api/ui/login"),
    loginWith: (method, credentials) => api.loginWith(method, credentials),
    challenge: (method, input) => api.loginChallenge(method, input),
  },
  model: () => fetchOnnoJson<AppModel>("/api/ui/model"),
  config: () => api.getConfig(),
  branding: () => api.getBranding(),
  theme: () => api.getTheme(),
  events: (onEvent, signal, onActivity) => streamUiEvents(onEvent, signal, onActivity),
  notifications: {
    list: (opts) => api.getNotifications(opts),
    markRead: (id) => api.markNotificationRead(id),
    markAllRead: () => api.markAllNotificationsRead(),
  },
  presence: {
    snapshot: () => api.getPresenceSnapshot(),
    send: (path, action) => api.presence(path, action),
    leave: (path) => void api.leavePresence(path),
  },
  agentStatus: () => api.getAgentStatus(),
};

/** The model of an app with pages only: no entities, and a user who may use every page. */
export function emptyModel(user: AuthUser): AppModel {
  return {
    user: {
      username: user.username,
      displayName: user.username,
      avatarUrl: "",
      roles: user.roles.map(normalizeRole),
      permissions: [],
      unrestricted: true,
    },
    roles: [],
    features: { comments: false, notifications: false },
    entities: [],
    informationRegisters: [],
    constants: [],
  };
}

function loader<T>(source: T | (() => Promise<T>) | undefined, fallback: T): () => Promise<T> {
  if (typeof source === "function") return source as () => Promise<T>;
  const value = source ?? fallback;
  return () => Promise.resolve(value);
}

const unsupported = (): Promise<never> => Promise.reject(new Error("This sign-in method is not available."));

/** An app's backend as the shell uses it: what the app leaves out is absent, never onno's endpoint. */
export function resolveBackend(backend: AppBackend): ShellBackend {
  const { auth } = backend;
  return {
    auth: { ...auth, loginWith: auth.loginWith ?? unsupported, challenge: auth.challenge ?? unsupported },
    model: backend.model ?? (async () => emptyModel(await auth.me())),
    config: loader<Partial<AppConfig>>(backend.config, {}),
    branding: loader<Branding>(backend.branding, {}),
    theme: () => Promise.resolve({}),
    events: null,
    notifications: null,
    presence: null,
    agentStatus: null,
  };
}

let current: ShellBackend = onnoBackend;
let configured: AppBackend | undefined;

/**
 * Select the backend for this page: the app's (`defineApp({ backend })`) or onno's when it gives
 * none. Called before anything renders; the same declaration resolves once.
 */
export function configureBackend(backend: AppBackend | undefined): void {
  if (backend === configured) return;
  configured = backend;
  current = backend ? resolveBackend(backend) : onnoBackend;
}

/** The backend in force. Read at call time, never captured at module load. */
export function shellBackend(): ShellBackend {
  return current;
}
