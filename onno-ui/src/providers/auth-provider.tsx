import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ApiError, setUnauthorizedHandler } from "../lib/api";
import { withBasePath } from "../lib/base-path";
import { hasUnsavedEdits, leavePage } from "../lib/page-leave";
import { claimStoredDrafts, dropStoredDrafts, setPageOwner, userMark } from "../lib/private-storage";
import { queryClient } from "../lib/query";
import { resyncUiEvents, wakeUiEvents } from "../lib/ui-event-bus";
import { shellBackend } from "../lib/shell-backend";
import type { AuthUser } from "../lib/types";

// Guards the OIDC silent re-auth redirect against loops: if a round-trip comes back still
// anonymous (e.g. IdP misconfig), we don't immediately redirect again.
const REAUTH_GUARD_KEY = "onno:last-silent-reauth";
const REAUTH_GUARD_MS = 30_000;

/**
 * Attempt a silent OIDC re-authentication by navigating to the authorization endpoint. When the
 * IdP's SSO session is still alive this round-trip is invisible and the SPA reloads already signed
 * in; otherwise the IdP shows its own login (unavoidable once both the app session and the SSO
 * session are gone). Returns true if a redirect was issued. Time-guarded so it can't loop.
 */
function trySilentReauth(loginUrl: string): boolean {
  try {
    const last = Number(sessionStorage.getItem(REAUTH_GUARD_KEY) ?? "0");
    if (Date.now() - last < REAUTH_GUARD_MS) return false;
    sessionStorage.setItem(REAUTH_GUARD_KEY, String(Date.now()));
  } catch {
    // sessionStorage unavailable — proceed without the guard rather than blocking recovery.
  }
  window.location.href = loginUrl;
  return true;
}

const SESSION_CHANNEL = "onno-session";
/** Between the tabs of one browser, which share one session. `user` is a {@link userMark}. */
type SessionMessage = { type: "signed-out" } | { type: "signed-in"; user: string };

/** A session check that hangs must not hold back the next one. */
const CHECK_TIMEOUT_MS = 15_000;
/** How long a page may stay usable while it is unknown whether its session is another user's now. */
const DOUBT_MS = 1_000;
const DOUBT_RETRY_MS = 5_000;
function answered<T>(request: Promise<T>): Promise<T> {
  let timer: number | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error("The session check timed out")), CHECK_TIMEOUT_MS);
  });
  return Promise.race([request, late]).finally(() => window.clearTimeout(timer));
}

/**
 * Whose data this page has held since it loaded. Another user signing in here gets a new page: the
 * query cache, an app's stores and every other module still hold the first one's records.
 */
let pageUser: string | null = null;

/** Drop what this page holds of its user. Open stores hear `onno-signed-out` and write nothing back. */
function forgetUser() {
  window.dispatchEvent(new Event("onno-signed-out"));
  queryClient.clear();
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  /** The server did not answer the first session check, so whether anyone is signed in is unknown. */
  unreachable: boolean;
  /**
   * The session ended while a form held unsaved edits. `user` stays, so the form does too; signing
   * in again as the same user goes on from there.
   */
  expired: boolean;
  // Present in OIDC mode: the URL the login screen redirects to (Keycloak). Null otherwise.
  loginUrl: string | null;
  // Present in OIDC mode: the URL logout redirects to (ends the Keycloak session). Null otherwise.
  logoutUrl: string | null;
  login: (username: string, password: string, remember?: boolean) => Promise<void>;
  /** Sign in through an application `LoginMethod` (a one-time code, a magic link, …). */
  loginWith: (method: string, credentials: Record<string, unknown>) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [logoutUrl, setLogoutUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [unreachable, setUnreachable] = useState(false);
  const [expired, setExpired] = useState(false);
  // Whether a live session has existed in this tab. Distinguishes "not signed in yet" (first
  // load → show the login screen) from "the session lapsed" (→ try to recover silently).
  const wasAuthenticatedRef = useRef(false);
  const expiredRef = useRef(false);
  // Set once the page is being replaced: nothing may render the workspace again.
  const leavingRef = useRef(false);
  // A session check that started before a sign-in or sign-out says nothing about the session after it.
  const epochRef = useRef(0);
  const checkRef = useRef<Promise<void> | null>(null);

  /** Take the workspace off the screen, then load `url` as a new page. */
  const leave = useCallback((url: string) => {
    leavingRef.current = true;
    epochRef.current += 1;
    wasAuthenticatedRef.current = false;
    setLoading(true);
    setUser(null);
    leavePage(url);
  }, []);

  const sessionChannel = useRef<BroadcastChannel | null>(null);
  const recheckRef = useRef(() => {});
  // Another tab signed in as someone else and the server has not yet said who this page's requests
  // act as. An unanswered page is covered by the sign-in screen, keeping its forms, and asks again.
  const doubtRef = useRef(false);
  const doubtTimer = useRef<number | undefined>(undefined);
  const cover = useCallback(() => {
    if (!doubtRef.current || leavingRef.current) return;
    expiredRef.current = true;
    setExpired(true);
    window.clearTimeout(doubtTimer.current);
    doubtTimer.current = window.setTimeout(() => {
      if (!doubtRef.current) return;
      recheckRef.current();
      doubtTimer.current = window.setTimeout(cover, DOUBT_RETRY_MS);
    }, DOUBT_RETRY_MS);
  }, []);
  const settle = useCallback(() => {
    doubtRef.current = false;
    window.clearTimeout(doubtTimer.current);
  }, []);
  useEffect(() => settle, [settle]);
  const tellTabs = useCallback((message: SessionMessage) => sessionChannel.current?.postMessage(message), []);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(SESSION_CHANNEL);
    sessionChannel.current = channel;
    channel.onmessage = ({ data }: MessageEvent<SessionMessage>) => {
      if (leavingRef.current) return;
      if (data?.type === "signed-out") {
        // Unlike an expired session this is on purpose: no tab keeps a form.
        if (wasAuthenticatedRef.current) {
          forgetUser();
          leave(withBasePath("/login"));
        } else recheckRef.current();
      } else if (data?.type === "signed-in") {
        // Perhaps someone else, whose requests this page would now be making. The server says who:
        // an app's own backend may keep a session per tab, and then nothing has changed here.
        const other = pageUser !== null && userMark(pageUser) !== data.user;
        if (other && wasAuthenticatedRef.current) {
          doubtRef.current = true;
          window.clearTimeout(doubtTimer.current);
          doubtTimer.current = window.setTimeout(cover, DOUBT_MS);
        }
        if (other || !wasAuthenticatedRef.current || expiredRef.current) recheckRef.current();
      }
    };
    return () => {
      sessionChannel.current = null;
      channel.close();
    };
  }, [cover, leave]);

  /** `chosen`: the user just signed in here, rather than a check finding them signed in. */
  const signedIn = useCallback((next: AuthUser, chosen = false) => {
    if (leavingRef.current) return;
    // A doubt that proved unfounded is no news; answering it with a message would raise one elsewhere.
    const news = chosen || pageUser === null || (expiredRef.current && !doubtRef.current) || pageUser !== next.username;
    settle();
    claimStoredDrafts(next.username);
    if (news) tellTabs({ type: "signed-in", user: userMark(next.username) });
    if (pageUser !== null && pageUser !== next.username) {
      forgetUser();
      leave(withBasePath("/"));
      return;
    }
    pageUser = next.username;
    setPageOwner(next.username);
    wasAuthenticatedRef.current = true;
    // A fresh session clears the re-auth guard so a later lapse can redirect again.
    try { sessionStorage.removeItem(REAUTH_GUARD_KEY); } catch { /* ignore */ }
    setUser(next);
    // A sign-in may overtake the page's first check, whose answer then no longer counts.
    setUnreachable(false);
    setLoading(false);
    if (expiredRef.current) {
      expiredRef.current = false;
      setExpired(false);
      wakeUiEvents();
      resyncUiEvents();
    }
  }, [leave, settle, tellTabs]);

  // A session we once had has gone anonymous. With unsaved edits on the page it stays, under the
  // sign-in screen. Otherwise, in OIDC mode, bounce through the IdP to re-auth against its
  // still-alive SSO session (invisible when it works); in in-memory mode the remember-me cookie would
  // already have re-authenticated the /api/auth/me call, so reaching here means it's truly gone —
  // fall back to the login screen.
  const handleSessionLost = useCallback((url: string | null) => {
    if (leavingRef.current) return;
    settle();
    if (wasAuthenticatedRef.current && hasUnsavedEdits()) {
      expiredRef.current = true;
      setExpired(true);
      return;
    }
    if (wasAuthenticatedRef.current && url && trySilentReauth(url)) {
      return;
    }
    wasAuthenticatedRef.current = false;
    expiredRef.current = false;
    setExpired(false);
    setUser(null);
  }, [settle]);

  const check = useCallback(async () => {
    const epoch = epochRef.current;
    const stale = () => epoch !== epochRef.current;
    try {
      const currentUser = await answered(shellBackend().auth.me());
      if (stale()) return;
      setUnreachable(false);
      // loginUrl/logoutUrl are reported whether or not authenticated, so the UI can offer the
      // right affordance (Keycloak redirect vs. password form) even before sign-in.
      setLoginUrl(currentUser.loginUrl ?? null);
      setLogoutUrl(currentUser.logoutUrl ?? null);
      if (currentUser.authenticated) signedIn(currentUser);
      else handleSessionLost(currentUser.loginUrl ?? null);
    } catch (error) {
      if (stale()) return;
      if (error instanceof ApiError && error.status === 401) {
        setUnreachable(false);
        handleSessionLost(null);
      } else {
        // No answer about the session (offline, a restarting server, a proxy's error page) is not
        // "signed out": a signed-in tab stays as it is, and a page still starting says so.
        setUnreachable(true);
        cover();
      }
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [cover, handleSessionLost, signedIn]);

  /** One check at a time: a burst of 401s asks once. */
  const refresh = useCallback((): Promise<void> => {
    if (checkRef.current) return checkRef.current;
    const running = check().finally(() => { if (checkRef.current === running) checkRef.current = null; });
    checkRef.current = running;
    return running;
  }, [check]);
  /** Ask anew: the answer to a check already under way may be about the session before. */
  recheckRef.current = () => {
    epochRef.current += 1;
    checkRef.current = null;
    void refresh();
  };

  useEffect(() => {
    refresh();
  }, [refresh]);

  // A 401 on any data call (not just the heartbeat) routes through here, so a lapsed session is
  // recovered the instant the user acts, not only on the next 4-minute poll.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      void refresh();
    });
    return () => setUnauthorizedHandler(null);
  }, [refresh]);

  // Keep the server session alive while a tab is open, and recover the moment it isn't. The
  // app's only standing connection is the SSE stream, which is dispatched once and so never
  // bumps the session's last-accessed time — without this a parked tab silently loses its
  // session after the idle timeout and the next action fails with no explanation. A lightweight
  // /api/auth/me poll refreshes the session and, when it has lapsed, drives the recovery in
  // refresh() (silent IdP re-auth in OIDC mode, remember-me re-auth in in-memory mode).
  const HEARTBEAT_MS = 4 * 60 * 1000;
  useEffect(() => {
    if (!user) return;
    const beat = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const interval = window.setInterval(beat, HEARTBEAT_MS);
    // Revalidate immediately on regaining focus (e.g. waking from sleep) so a session that
    // expired while the tab was hidden surfaces as the login screen, not a broken panel.
    document.addEventListener("visibilitychange", beat);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", beat);
    };
  }, [user, refresh]);

  // A refused sign-in changes nothing: the caller shows why, and an expired form stays where it is.
  const login = useCallback(async (username: string, password: string, remember?: boolean) => {
    const next = await shellBackend().auth.login(username, password, remember);
    epochRef.current += 1;
    checkRef.current = null;
    signedIn(next, true);
  }, [signedIn]);

  const loginWith = useCallback(async (method: string, credentials: Record<string, unknown>) => {
    const next = await shellBackend().auth.loginWith(method, credentials);
    epochRef.current += 1;
    checkRef.current = null;
    signedIn(next, true);
  }, [signedIn]);

  const logout = useCallback(async () => {
    try { sessionStorage.removeItem(REAUTH_GUARD_KEY); } catch { /* ignore */ }
    // OIDC mode: logout is a full-page navigation to the RP-initiated-logout endpoint, which
    // clears the local session and bounces through Keycloak's end-session endpoint before
    // returning to the SPA. A fetch can't follow that cross-origin redirect, so we navigate.
    if (!logoutUrl) {
      try {
        await shellBackend().auth.logout();
      } catch (error) {
        // The session may still be open, and a login screen would only hide that: ask.
        const open = await answered(shellBackend().auth.me()).then(
          (current) => current.authenticated,
          (failure: unknown) => !(failure instanceof ApiError && failure.status === 401));
        if (open) throw error;
      }
    }
    tellTabs({ type: "signed-out" });
    forgetUser();
    dropStoredDrafts();
    leave(logoutUrl ?? withBasePath("/login"));
  }, [logoutUrl, leave, tellTabs]);

  const value = useMemo(
    () => ({ user, loading, unreachable, expired, loginUrl, logoutUrl, login, loginWith, logout, refresh }),
    [user, loading, unreachable, expired, loginUrl, logoutUrl, login, loginWith, logout, refresh]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Current session identity for optional controls; outside the shell it grants no permissions. */
export function useAuthUser(): AuthUser | null {
  return useContext(AuthContext)?.user ?? null;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return context;
}
