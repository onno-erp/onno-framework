import { useEffect, type ComponentType, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient, startQueryInvalidation } from "./lib/query";
import { BrowserRouter, Navigate, Routes, Route, useLocation } from "react-router";
import { ThemeProvider } from "./providers/theme-provider";
import { BrandingProvider } from "./providers/branding-provider";
import { ThemeColor } from "./providers/theme-color";
import { MessagesProvider, useMessages } from "./providers/messages-provider";
import { AuthProvider, useAuth } from "./providers/auth-provider";
import { LoginView } from "./views/login";
import { SessionExpired } from "./components/auth/session-expired";
import type { LoginPageProps } from "./components/auth/sign-in";
import { Button } from "./components/ui/button";
import { Toaster } from "./components/ui/toast";
import { BASE_PATH } from "./lib/base-path";
import { AppConfigProvider, type AppDefinition } from "./lib/app-config";
import { configureBackend } from "./lib/shell-backend";
import { lazyComponent } from "./lib/lazy-component";

const ChangePasswordView = lazyComponent(async () => ({
  default: (await import("./views/change-password")).ChangePasswordView,
}), "Change password");

const loadWorkspace = () => import("./views/authenticated-workspace");
const AuthenticatedWorkspace = lazyComponent(async () => ({ default: (await loadWorkspace()).AuthenticatedWorkspace }), "Workspace");

/** The server never answered whether anyone is signed in. Asks again by itself, and on request. */
function Unreachable() {
  const { refresh } = useAuth();
  const t = useMessages();
  useEffect(() => {
    const again = () => void refresh();
    const timer = window.setInterval(again, 5000);
    window.addEventListener("online", again);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", again);
    };
  }, [refresh]);
  return (
    <div role="alert" className="flex h-dvh w-screen flex-col items-center justify-center gap-1 bg-canvas px-6 text-center">
      <p className="text-sm font-medium text-foreground">{t("error.unreachable")}</p>
      <p className="mb-3 text-sm text-muted-foreground">{t("error.unreachable.hint")}</p>
      <Button variant="outline" size="sm" tooltip={false} onClick={() => void refresh()}>{t("error.retry")}</Button>
    </div>
  );
}

function ProtectedApp({ login }: { login?: ComponentType<LoginPageProps> }) {
  const { user, loading, unreachable, expired } = useAuth();
  const location = useLocation();
  const t = useMessages();

  // A one-time-password session may only change its password: the server refuses every other API
  // call, so don't boot the shell for it.
  const authenticated = !!user && !user.passwordChangeRequired;

  // Server change events invalidate the matching TanStack queries (app data stays live).
  useEffect(() => (authenticated ? startQueryInvalidation() : undefined), [authenticated]);

  // Fetch the workspace while the session check is under way, not after it.
  useEffect(() => { loadWorkspace().catch(() => { /* the workspace's own loader reports it */ }); }, []);

  if (loading) {
    return (
      <div className="flex h-dvh w-screen items-center justify-center bg-canvas text-sm text-muted-foreground">
        {t("loading.workspace")}
      </div>
    );
  }

  if (!user && unreachable) return <Unreachable />;

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (user.passwordChangeRequired) {
    return <ChangePasswordView />;
  }

  return (
    <>
      <AuthenticatedWorkspace />
      {expired ? <SessionExpired component={login} /> : null}
    </>
  );
}

function WorkspaceProviders({ toasts, children }: { toasts?: AppDefinition["toasts"]; children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
    <ThemeProvider>
      <BrandingProvider>
        <MessagesProvider>
          <AuthProvider>
            {children}
            <ThemeColor />
            <Toaster settings={toasts} />
          </AuthProvider>
        </MessagesProvider>
      </BrandingProvider>
    </ThemeProvider>
    </QueryClientProvider>
  );
}

/** The whole UI: login, then the shell with the app's declaration (pages, navigation, entities). */
export default function App({ app = {} }: { app?: AppDefinition }) {
  configureBackend(app.backend);
  return (
    <BrowserRouter basename={BASE_PATH}>
      <Routes>
        <Route path="/login" element={<WorkspaceProviders toasts={app.toasts}><LoginView component={app.login} /></WorkspaceProviders>} />
        <Route path="*" element={<WorkspaceProviders toasts={app.toasts}><AppConfigProvider app={app}><ProtectedApp login={app.login} /></AppConfigProvider></WorkspaceProviders>} />
      </Routes>
    </BrowserRouter>
  );
}
