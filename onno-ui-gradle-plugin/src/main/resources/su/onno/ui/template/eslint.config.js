// Part of `npm run build`: the app's own markup keeps the look of the shell. Each message names the
// component or token to use instead (guide: node_modules/@onno/ui/APP_DESIGN.md).
import tseslint from "typescript-eslint";
import onno from "@onno/ui/eslint";

export default [
  { ignores: ["dist", "node_modules", "model.gen.ts"] },
  { files: ["**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } } },
  onno.configs.app,
];
