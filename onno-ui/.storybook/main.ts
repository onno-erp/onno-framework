import type { StorybookConfig } from "@storybook/react-vite";
import { onnoFixtures } from "./onno-fixtures";

/**
 * The @onno/ui component workshop. Stories live in `stories/` (kept out of the published `src/`).
 *
 * Data-bound components (lists, record pages, widgets, the whole shell) read the onno REST API. By
 * default Mock Service Worker replays responses recorded from the bookstore example
 * (`.storybook/fixtures/`), so Storybook runs with no backend. `npm run storybook:record` proxies
 * `/api` to a live example backend instead and rewrites the fixtures from what the stories read —
 * see `.storybook/README.md`.
 */
const config: StorybookConfig = {
  stories: ["../stories/**/*.mdx", "../stories/**/*.stories.@(ts|tsx)"],
  addons: ["@storybook/addon-docs", "@storybook/addon-a11y", "@storybook/addon-themes"],
  framework: { name: "@storybook/react-vite", options: {} },
  staticDirs: ["./public", "../public"],
  core: { disableTelemetry: true },
  typescript: { reactDocgen: "react-docgen-typescript" },
  async viteFinal(config) {
    // The package's vite.config.ts (the onno preset: React, Tailwind with the shell theme) is merged
    // in by Storybook; its dev proxy is not used here — recording goes through onnoFixtures instead.
    config.plugins = [...(config.plugins ?? []), onnoFixtures()];
    config.define = {
      ...config.define,
      "import.meta.env.STORYBOOK_ONNO_RECORD": JSON.stringify(process.env.ONNO_STORYBOOK_RECORD ? "1" : ""),
    };
    return config;
  },
};

export default config;
