// @vitest-environment node
// The dev server of an installed app: what the preset keeps out of the pre-bundled library.
import path from "node:path";
import { build, type Plugin } from "esbuild";
import { onno } from "../vite-preset.js";

type Preset = { name?: string; config?: (config: object) => { optimizeDeps: { esbuildOptions: { plugins: Plugin[] } } } };

it("pre-bundles the library without the map worker and the stylesheet", async () => {
  const preset = (onno().flat() as Preset[]).find((plugin) => plugin?.name === "onno")!;
  const { plugins } = preset.config!({ root: process.cwd() }).optimizeDeps.esbuildOptions;
  const result = await build({
    entryPoints: [path.resolve("src/start.tsx")],
    bundle: true, write: false, metafile: true, format: "esm", splitting: true, outdir: "out", logLevel: "silent",
    loader: { ".css": "empty", ".woff2": "empty" },
    plugins,
  });
  // esbuild cannot read a `?worker` import: it stays an import for Vite to serve.
  const external = Object.values(result.metafile.outputs).flatMap((o) => o.imports).filter((i) => i.external).map((i) => i.path);
  expect(external.some((p) => p.endsWith("maplibre-gl-worker.mjs?worker&url"))).toBe(true);
  // The stylesheet depends on the app's pages; inside the bundle every page edit would load the library twice.
  expect(Object.keys(result.metafile.inputs)).not.toContain("src/index.css");
}, 60_000);
