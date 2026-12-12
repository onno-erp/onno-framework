import { TimeRangeProvider } from "../providers/time-range-provider";
import { AppShell } from "../views/app-shell";
import { NotificationCenter } from "../components/collaboration/notification-center";
import { NotificationsProvider } from "../lib/notification-store";
import { PresenceProvider } from "../lib/presence-store";
import { DirtyFormsProvider } from "../lib/dirty-forms";
import { QuickCreateProvider } from "../lib/quick-create";
import { UpdateNotice } from "../components/shell/update-notice";
import { WindowLayer } from "../components/ui/window-manager";
import { CommandFeedbackProvider } from "../lib/command-feedback";

/** Loaded after authentication, together with the workspace-only providers and shell. */
export function AuthenticatedWorkspace() {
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
                <AppShell />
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
