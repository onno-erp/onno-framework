// @vitest-environment node
// The dev server of an installed app: what the preset keeps out of the pre-bundled library.
import path from "node:path";
import { build, type Plugin } from "esbuild";
import { createServer } from "vite";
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

it("gives an app on the dev server a manifest that opens the dev server's own base", async () => {
  const server = await createServer({ configFile: false, logLevel: "silent", plugins: [onno()], server: { port: 0, host: "127.0.0.1" }, optimizeDeps: { noDiscovery: true, include: [] } });
  try {
    await server.listen();
    const origin = `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}`;
    expect(await (await fetch(origin, { headers: { Accept: "text/html" } })).text()).toContain('rel="manifest"');
    expect(await (await fetch(`${origin}/manifest.webmanifest`)).json()).toMatchObject({ start_url: "/", scope: "/", display: "standalone" });
  } finally {
    await server.close();
  }
}, 60_000);
