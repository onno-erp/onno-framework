import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { screen, userEvent } from "storybook/test";
import { EntityList } from "@onno/ui";
import { AgentConnection } from "../../src/components/shell/agent-connection";
import { mockApi } from "../../.storybook/msw";

/**
 * The shell's sign-in to a personal assistant account (`onno.agent` in `sign-in` mode): the three
 * steps side by side, each with a looping picture. Desktop only.
 */
const meta = {
  title: "Shell/AgentConnection",
  component: AgentConnection,
  parameters: { layout: "fullscreen" },
  beforeEach: mockApi(
    http.get("/api/agent/status", () => HttpResponse.json({
      authentication: "sign-in", ready: false, workspace: true, provider: "ChatGPT", redirectUri: "http://127.0.0.1:1455/auth/callback",
    })),
    // A blank page stands in for the provider's.
    http.post("/api/agent/connection/attempt", () => HttpResponse.json({ authorizeUrl: "about:blank" })),
  ),
  render: () => <div className="h-dvh overflow-hidden bg-background p-6"><EntityList entity="Orders" /><AgentConnection /></div>,
  play: async () => { await userEvent.click(await screen.findByRole("button", { name: "Agent" }, { timeout: 10000 })); },
} satisfies Meta<typeof AgentConnection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Before the sign-in: every step in turn. */
export const Introduction: Story = {};

/** The provider's page is open in another tab. */
export const InBrowser: Story = {
  play: async () => {
    await meta.play();
    await userEvent.click(await screen.findByRole("button", { name: "Continue in browser" }));
  },
};

/** The user came back with something else in the field. */
export const Returned: Story = {
  play: async (context) => {
    await InBrowser.play!(context);
    await userEvent.type(await screen.findByRole("textbox", { name: "Address of the page you landed on" }), "http://127.0.0.1:1455/", { delay: null });
  },
};
