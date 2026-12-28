import { useEffect, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient, startQueryInvalidation } from "./lib/query";
import { BrowserRouter, Navigate, Routes, Route, useLocation } from "react-router";
import { ThemeProvider } from "./providers/theme-provider";
import { BrandingProvider } from "./providers/branding-provider";
import { MessagesProvider, useMessages } from "./providers/messages-provider";
import { AuthProvider, useAuth } from "./providers/auth-provider";
import { LoginView } from "./views/login";
import { Toaster } from "./components/ui/toast";
import { BASE_PATH } from "./lib/base-path";
import { AppConfigProvider, type AppDefinition } from "./lib/app-config";
import { configureBackend } from "./lib/shell-backend";
import { lazyComponent } from "./lib/lazy-component";

const ChangePasswordView = lazyComponent(async () => ({
  default: (await import("./views/change-password")).ChangePasswordView,
}), "Change password");

const AuthenticatedWorkspace = lazyComponent(async () => ({ default: (await import("./views/authenticated-workspace")).AuthenticatedWorkspace }), "Workspace");

function ProtectedApp() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const t = useMessages();

  // A one-time-password session may only change its password: the server refuses every other API
  // call, so don't boot the shell for it.
  const authenticated = !!user && !user.passwordChangeRequired;

  // Server change events invalidate the matching TanStack queries (app data stays live).
  useEffect(() => (authenticated ? startQueryInvalidation() : undefined), [authenticated]);

  if (loading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-canvas text-sm text-muted-foreground">
        {t("loading.workspace")}
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (user.passwordChangeRequired) {
    return <ChangePasswordView />;
  }

  return <AuthenticatedWorkspace />;
}

function WorkspaceProviders({ flavor, children }: { flavor: AppDefinition["flavor"]; children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
    <ThemeProvider>
      <BrandingProvider flavor={flavor}>
        <MessagesProvider>
          <AuthProvider>
            {children}
            <Toaster />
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
        <Route path="/login" element={<WorkspaceProviders flavor={app.flavor}><LoginView component={app.login} /></WorkspaceProviders>} />
        <Route path="*" element={<WorkspaceProviders flavor={app.flavor}><AppConfigProvider app={app}><ProtectedApp /></AppConfigProvider></WorkspaceProviders>} />
      </Routes>
    </BrowserRouter>
  );
}
