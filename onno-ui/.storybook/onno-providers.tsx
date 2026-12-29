import { useEffect, type ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "../src/lib/query";
import { ThemeProvider, useTheme } from "../src/providers/theme-provider";
import { BrandingProvider } from "../src/providers/branding-provider";
import { MessagesProvider, useMessages } from "../src/providers/messages-provider";
import { AuthProvider } from "../src/providers/auth-provider";
import { TimeRangeProvider } from "../src/providers/time-range-provider";
import { NotificationsProvider } from "../src/lib/notification-store";
import { PresenceProvider } from "../src/lib/presence-store";
import { CommandFeedbackProvider } from "../src/lib/command-feedback";
import { DirtyFormsProvider } from "../src/lib/dirty-forms";
import { QuickCreateProvider } from "../src/lib/quick-create";
import { AppConfigProvider, type AppDefinition } from "../src/lib/app-config";
import { useModelLoader } from "../src/lib/model-store";
import { Toaster } from "../src/components/ui/toast";
import { WindowLayer } from "../src/components/ui/window-manager";

/** Per-story knobs, as `parameters.onno`. */
export interface OnnoStoryParameters {
  /** The app declaration the story runs under (pages, entity customizations, navigation). */
  app?: AppDefinition;
  /** The router's starting path. */
  route?: string;
  /** Wait for the business model before rendering (default true; primitives don't need it). */
  model?: boolean;
}

function ThemeSync({ theme }: { theme: "light" | "dark" }) {
  const { setTheme } = useTheme();
  useEffect(() => setTheme(theme), [theme, setTheme]);
  return null;
}

/** Renders once the model has loaded, like the shell does after sign-in. */
function ModelGate({ children }: { children: ReactNode }) {
  const model = useModelLoader();
  const t = useMessages();
  if (!model) return <div className="p-6 text-sm text-muted-foreground">{t("loading.workspace")}</div>;
  return <>{children}</>;
}

/**
 * Everything the authenticated shell puts around a page (see App.tsx's WorkspaceProviders and
 * ProtectedApp), with a memory router instead of the browser's, so a story renders a component
 * exactly as it renders inside an app.
 */
export function OnnoProviders({
  children, theme, parameters = {},
}: { children: ReactNode; theme: "light" | "dark"; parameters?: OnnoStoryParameters }) {
  const body = parameters.model === false ? children : <ModelGate>{children}</ModelGate>;
  return (
    <MemoryRouter initialEntries={[parameters.route ?? "/"]}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <ThemeSync theme={theme} />
          <BrandingProvider flavor={parameters.app?.flavor}>
            <MessagesProvider>
              <AuthProvider>
                <AppConfigProvider app={parameters.app ?? {}}>
                  <TimeRangeProvider>
                    <NotificationsProvider>
                      <PresenceProvider>
                        <CommandFeedbackProvider>
                          <DirtyFormsProvider>
                            <QuickCreateProvider>
                              {body}
                              <WindowLayer />
                            </QuickCreateProvider>
                          </DirtyFormsProvider>
                        </CommandFeedbackProvider>
                      </PresenceProvider>
                    </NotificationsProvider>
                  </TimeRangeProvider>
                </AppConfigProvider>
                <Toaster settings={parameters.app?.toasts} />
              </AuthProvider>
            </MessagesProvider>
          </BrandingProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
}
