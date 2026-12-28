import { useMemo, useState } from "react";
import { TimeRangeProvider } from "../providers/time-range-provider";
import { AppShell } from "./app-shell";
import { NotificationCenter } from "../components/collaboration/notification-center";
import { NotificationsProvider } from "../lib/notification-store";
import { PresenceProvider } from "../lib/presence-store";
import { DirtyFormsProvider } from "../lib/dirty-forms";
import { QuickCreateProvider } from "../lib/quick-create";
import { AgentConnection } from "../components/shell/agent-connection";
import { SidePanel } from "../lib/side-panel";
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
