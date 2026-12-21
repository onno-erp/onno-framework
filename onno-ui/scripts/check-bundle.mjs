// Production-build regression check: count every statically imported JS/CSS asset, not just
// the entry file. Splitting eager code into vendor chunks must not bypass the loading budget.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "vite";

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const template = path.resolve(ui, "../onno-ui-gradle-plugin/src/main/resources/su/onno/ui/template");
const heavy = /node_modules\/(?:recharts|@fullcalendar|@hello-pangea|maplibre-gl)\/|node_modules\/lucide-react\/dynamicIconImports\./;

for (const [label, root] of [["Default shell", ui], ["Application template", template]]) {
  await build({
    root,
    configFile: path.join(root, "vite.config.ts"),
    logLevel: "silent",
    build: { write: false },
    plugins: [{
      name: "check-initial-bundle",
      generateBundle(_options, bundle) {
        const initial = new Set();
        function visit(file) {
          if (initial.has(file)) return;
          const chunk = bundle[file];
          assert.ok(chunk, `Missing initial asset: ${file}`);
          initial.add(file);
          if (chunk.type !== "chunk") return;
          for (const id of Object.keys(chunk.modules)) {
            if (chunk.modules[id].renderedLength > 0) {
              assert.ok(!/\/components\/(entities\/record-form|lists\/entity-list)\.tsx$/.test(id),
                `${label}: workspace renderer loaded eagerly: ${id}`);
            }
            assert.ok(!heavy.test(id), `${label}: heavy dependency loaded eagerly: ${id}`);
          }
          chunk.imports.forEach(visit);
          chunk.viteMetadata?.importedCss.forEach(visit);
        }
        const entries = Object.values(bundle).filter((item) => item.type === "chunk" && item.isEntry);
        assert.ok(entries.length, "No entry chunks found");
        entries.forEach((chunk) => visit(chunk.fileName));
        assert.ok([...initial].some((file) => file.endsWith(".css")), `${label}: missing initial styles`);
        let bytes = 0;
        for (const file of initial) {
          const item = bundle[file];
          bytes += gzipSync(item.type === "chunk" ? item.code : item.source).length;
        }
        console.log(`${label}: ${(bytes / 1000).toFixed(2)} kB gzip (initial JS + CSS)`);
        assert.ok(bytes < 400_000, `${label}: initial JS + CSS exceeds 400 kB gzip (${bytes} bytes)`);
      },
    }],
  });
}
