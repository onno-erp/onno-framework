import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { AgentPermissionSettings } from "../../src/components/shell/agent-permissions";
import type { AgentPermissions } from "../../src/lib/api";

const ask: AgentPermissions = { save: "ASK", post: "ASK", delete: "ASK", commands: "ASK" };

/** The button in the chat's composer; what it offers ends at the application's limit. */
const meta = {
  title: "Shell/Agent permissions",
  component: AgentPermissionSettings,
  args: { limit: { save: "AUTOMATIC", post: "AUTOMATIC", delete: "ASK", commands: "AUTOMATIC" }, value: ask, onChange: () => {} },
  render: function Render(args) {
    const [value, setValue] = useState(args.value);
    return <div className="flex h-96 items-end"><AgentPermissionSettings {...args} value={value} onChange={setValue} /></div>;
  },
} satisfies Meta<typeof AgentPermissionSettings>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Asking: Story = {};
export const Automatic: Story = { args: { value: { ...ask, save: "AUTOMATIC" } } };
export const AskAtMost: Story = { args: { limit: ask } };
