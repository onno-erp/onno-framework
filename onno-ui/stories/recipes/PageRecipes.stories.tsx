import type { Meta, StoryObj } from "@storybook/react-vite";
import { AgendaPage } from "../../recipes/AgendaPage";
import { OverviewPage } from "../../recipes/OverviewPage";
import { VisualPage } from "../../recipes/VisualPage";
import { WorklistPage } from "../../recipes/WorklistPage";
import { WorkspacePage } from "../../recipes/WorkspacePage";

/**
 * The page shapes `@onno/ui` ships as source (`node_modules/@onno/ui/recipes/`): copy the nearest
 * one into `src/main/ui/pages`, then replace its constants with queries.
 */
const meta = { title: "Recipes/Pages", parameters: { layout: "fullscreen", onno: { model: false } } } satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Overview: Story = { render: () => <OverviewPage /> };
export const Worklist: Story = { render: () => <WorklistPage /> };
export const Agenda: Story = { render: () => <AgendaPage /> };
export const Visual: Story = { render: () => <VisualPage /> };
export const Workspace: Story = { render: () => <WorkspacePage /> };
