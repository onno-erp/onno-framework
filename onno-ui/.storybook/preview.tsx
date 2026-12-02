import type { Decorator, Preview } from "@storybook/react-vite";
import { startMockApi } from "./msw";
import { queryClient } from "../src/lib/query";
import { OnnoProviders, type OnnoStoryParameters } from "./onno-providers";
import "../src/index.css";

// Replay the recorded API unless the dev server is recording from a live backend.
const recording = import.meta.env.STORYBOOK_ONNO_RECORD === "1";

const withOnno: Decorator = (Story, context) => (
  <OnnoProviders
    theme={context.globals.theme === "dark" ? "dark" : "light"}
    parameters={context.parameters.onno as OnnoStoryParameters | undefined}
  >
    <Story />
  </OnnoProviders>
);

const preview: Preview = {
  decorators: [withOnno],
  loaders: recording ? [] : [async () => { await startMockApi(); return {}; }],
  // Each story starts from an empty cache, so one story's data (or per-story mock) never leaks
  // into the next.
  beforeEach: () => { queryClient.clear(); },
  globalTypes: {
    theme: {
      description: "Shell colour scheme",
      toolbar: {
        title: "Theme",
        icon: "mirror",
        items: [
          { value: "light", title: "Light", icon: "sun" },
          { value: "dark", title: "Dark", icon: "moon" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: "light" },
  parameters: {
    layout: "padded",
    backgrounds: { disable: true },
    controls: { matchers: { color: /(background|color)$/i, date: /Date$/i } },
    a11y: { test: "todo" },
    options: {
      storySort: {
        order: ["Introduction", "Foundations", "Controls", "Fields", "Widgets", "Lists", "Records", "Collaboration", "Auth", "Shell", "Recipes"],
      },
    },
  },
};

export default preview;
