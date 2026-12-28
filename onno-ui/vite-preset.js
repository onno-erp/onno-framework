// The Vite preset for an onno app: `plugins: [onno()]` in the app's vite.config.ts. It compiles the
// app together with @onno/ui (React, Tailwind with the shell's theme), proxies the backend in dev
// and writes the production build where the Gradle plugin packages it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import react from "@vitejs/plugin-react";
import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";
import theme from "./tailwind.config.js";

const packageDir = path.dirname(fileURLToPath(import.meta.url));

/** Backend paths the dev server forwards (everything the app calls outside its own pages). */
const BACKEND_PATHS = ["/api", "/branding", "/ui/branding", "/oauth2", "/login/oauth2"];

/** The real directory of an installed package, walking up from `from` like Node does. */
function packageRoot(name, from) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "node_modules", name);
    if (fs.existsSync(candidate)) return fs.realpathSync(candidate);
    if (path.dirname(dir) === dir) return null;
  }
}

/** Source globs of the app's other @onno packages (e.g. @onno/crm), so Tailwind sees their classes. */
function onnoPackageSources(root) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  } catch {
    return [];
  }
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    .filter((name) => name.startsWith("@onno/") && name !== "@onno/ui")
    .map((name) => packageRoot(name, root))
    .filter(Boolean)
    .map((dir) => path.join(dir, "**/*.{ts,tsx}"));
}

/** The shell's stylesheet, which Tailwind compiles from the library's and the app's sources. */
const stylesheet = path.join(packageDir, "src/index.css");

/** Installed (pre-bundled by the dev server), as opposed to linked source in the framework repo. */
const installed = packageDir.split(path.sep).includes("node_modules");

/**
 * What the dev server's pre-bundling of @onno/ui must leave out:
 * - Vite's `?worker` imports (the map's worker), which esbuild cannot read and stops on;
 * - the stylesheet. Tailwind makes it depend on every app file, so as part of the bundle each page
 *   edit would load a second copy of the library, whose contexts the running app does not share.
 *   The page loads it on its own instead (`transformIndexHtml`).
 */
const prebundle = {
  name: "onno-prebundle",
  setup(build) {
    build.onResolve({ filter: /\?worker\b/ }, async ({ path: id, importer, resolveDir }) => {
      const [file, query] = id.split("?");
      const found = await build.resolve(file, { importer, resolveDir, kind: "import-statement" });
      return found.errors.length ? { errors: found.errors } : { path: `${found.path}?${query}`, external: true };
    });
    build.onResolve({ filter: /\/index\.css$/ }, ({ path: id, resolveDir }) =>
      path.resolve(resolveDir, id) === stylesheet ? { path: stylesheet, namespace: "onno-served-apart" } : undefined);
    build.onLoad({ filter: /.*/, namespace: "onno-served-apart" }, () => ({ contents: "", loader: "js" }));
  },
};

const COMPRESSIBLE = /\.(?:js|css|svg|json|wasm|txt)$/;
/** Smaller files gain nothing: the response headers outweigh what compression saves. */
const MIN_COMPRESSED_BYTES = 1024;

/**
 * Whether the build put a content hash into this name. The name alone cannot tell: a plugin may emit a
 * fixed `report-20261201.pdf`. A chunk's preliminary name still holds the hash's placeholder; an asset
 * must be its own source name plus the hash.
 */
function isFingerprinted(file, output) {
  if (output.type === "chunk") return output.preliminaryFileName.includes("!~{");
  const [, base, extension] = /^assets\/(.+)-[\w-]{8}(\.\w+)$/.exec(file) ?? [];
  return !!base && output.names.some((name) => path.basename(name) === base + extension);
}

/**
 * What onno-web-starter needs to serve `assets/` fast: `.br` and `.gz` beside each text file, and the
 * list of fingerprinted names, the only ones a browser may keep without asking again.
 */
const deliverable = {
  name: "onno-deliverable",
  apply: "build",
  async writeBundle({ dir }, bundle) {
    const assets = Object.keys(bundle).filter((file) => file.startsWith("assets/"));
    const fingerprinted = assets.filter((file) => isFingerprinted(file, bundle[file])).map((file) => file.slice("assets/".length));
    fs.writeFileSync(path.join(dir, "fingerprinted-assets.txt"), `${fingerprinted.sort().join("\n")}\n`);
    await Promise.all(assets.filter((file) => COMPRESSIBLE.test(file)).map(async (file) => {
      const source = fs.readFileSync(path.join(dir, file));
      if (source.length < MIN_COMPRESSED_BYTES) return;
      const [br, gz] = await Promise.all([
        promisify(brotliCompress)(source, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: source.length } }),
        promisify(gzip)(source, { level: 9 }),
      ]);
      fs.writeFileSync(path.join(dir, `${file}.br`), br);
      fs.writeFileSync(path.join(dir, `${file}.gz`), gz);
    }));
  },
};

/**
 * @param {{ backend?: string }} [options] `backend`: where the dev server forwards API calls
 *   (default `http://localhost:8080`, or `$ONNO_BACKEND`).
 */
export function onno(options = {}) {
  const backend = options.backend ?? process.env.ONNO_BACKEND ?? "http://localhost:8080";
  return [
    react(),
    deliverable,
    {
      name: "onno",
      config(config) {
        const root = path.resolve(config.root ?? process.cwd());
        const content = [
          path.join(packageDir, "src/**/*.{ts,tsx}"),
          path.join(root, "*.{ts,tsx,html}"),
          path.join(root, "!(node_modules|dist)/**/*.{ts,tsx}"),
          ...onnoPackageSources(root),
        ];
        return {
          publicDir: config.publicDir ?? path.join(packageDir, "public"),
          resolve: { dedupe: ["react", "react-dom", "@tanstack/react-query"] },
          optimizeDeps: { esbuildOptions: { plugins: [prebundle] } },
          css: { postcss: { plugins: [tailwindcss({ ...theme, content }), autoprefixer()] } },
          build: { outDir: process.env.ONNO_UI_OUT_DIR ?? "dist", emptyOutDir: true },
          server: { proxy: Object.fromEntries(BACKEND_PATHS.map((p) => [p, backend])) },
        };
      },
      configureServer(server) {
        // The backend's manifest opens the backend's mount; the dev server serves the app at its own
        // base. Registered ahead of Vite's own handlers, whose fallback would answer with the page.
        if (fs.existsSync(path.join(server.config.publicDir, "manifest.webmanifest"))) return;
        server.middlewares.use("/manifest.webmanifest", (_request, response) => {
          response.setHeader("Content-Type", "application/manifest+json");
          response.end(JSON.stringify({ name: "onno dev", id: "/onno-dev", start_url: server.config.base, scope: "/", display: "standalone" }));
        });
      },
      transformIndexHtml(html, { server }) {
        if (!server) return;
        const tags = [];
        // onno-web-starter adds it to the packaged page. Without it, an app put on a phone's home
        // screen from the dev server shows the browser's controls once its URL changes.
        if (!/\brel\s*=\s*["']?manifest\b/.test(html)) {
          tags.push({ tag: "link", attrs: { rel: "manifest", href: "/manifest.webmanifest" }, injectTo: "head" });
        }
        if (installed) {
          const url = `${server.config.base}@fs/${stylesheet.split(path.sep).join("/").replace(/^\//, "")}`;
          tags.push({ tag: "script", attrs: { type: "module" }, children: `import ${JSON.stringify(url)};`, injectTo: "head" });
        }
        return tags;
      },
    },
  ];
}
