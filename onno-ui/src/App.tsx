import { useEffect, useMemo, useState, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient, startQueryInvalidation } from "./lib/query";
import { BrowserRouter, Navigate, Routes, Route, useLocation } from "react-router";
import { ThemeProvider } from "./providers/theme-provider";
import { BrandingProvider } from "./providers/branding-provider";
import { MessagesProvider, useMessages } from "./providers/messages-provider";
import { AuthProvider, useAuth } from "./providers/auth-provider";
import { TimeRangeProvider } from "./providers/time-range-provider";
import { LoginView } from "./views/login";
import { ChangePasswordView } from "./views/change-password";
import { AppShell } from "./views/app-shell";
import { NotificationCenter } from "./components/collaboration/notification-center";
import { NotificationsProvider } from "./lib/notification-store";
import { PresenceProvider } from "./lib/presence-store";
import { DirtyFormsProvider } from "./lib/dirty-forms";
import { QuickCreateProvider } from "./lib/quick-create";
import { AgentConnection } from "./components/shell/agent-connection";
import { UpdateNotice } from "./components/shell/update-notice";
import { Toaster } from "./components/ui/toast";
import { WindowLayer } from "./components/ui/window-manager";
import { BASE_PATH } from "./lib/base-path";
import { SidePanel } from "./lib/side-panel";
import { CommandFeedbackProvider } from "./lib/command-feedback";
import { AppConfigProvider, type AppDefinition } from "./lib/app-config";
import { configureBackend } from "./lib/shell-backend";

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
      <div className="flex h-screen w-screen items-center justify-center bg-background text-sm text-muted-foreground">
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

  // The authenticated app: a React shell built from the business model, rendering the app's own
  // pages or the model's default surfaces.
  return (
    <TimeRangeProvider>
      <NotificationsProvider>
        <PresenceProvider>
          <UpdateNotice />
          <NotificationCenter />
          <CommandFeedbackProvider>
            <DirtyFormsProvider>
              <QuickCreateProvider>
                <WorkspaceWithChat />
                {/* Non-modal windows (docked composers, floating panels) stay open across pages. */}
                <WindowLayer />
              </QuickCreateProvider>
            </DirtyFormsProvider>
          </CommandFeedbackProvider>
        </PresenceProvider>
      </NotificationsProvider>
    </TimeRangeProvider>
  );
}

/** The workspace, its bottom bar, and the room it gives up while a chat is open beside it. */
function WorkspaceWithChat() {
  const [chatWidth, setChatWidth] = useState(0);
  const [columns, setColumns] = useState(1);
  const sidePanel = useMemo(() => ({ width: chatWidth, onColumns: setColumns }), [chatWidth]);
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <div className="min-h-0 flex-1" style={chatWidth ? { paddingRight: chatWidth } : undefined}>
        <SidePanel value={sidePanel}>
          <AppShell />
        </SidePanel>
      </div>
      <AgentConnection onReserve={setChatWidth} columns={columns} />
    </div>
  );
}

function WorkspaceProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
    <ThemeProvider>
      <BrandingProvider>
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
        <Route path="/login" element={<WorkspaceProviders><LoginView component={app.login} /></WorkspaceProviders>} />
        <Route path="*" element={<WorkspaceProviders><AppConfigProvider app={app}><ProtectedApp /></AppConfigProvider></WorkspaceProviders>} />
      </Routes>
    </BrowserRouter>
  );
}
