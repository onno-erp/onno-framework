import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { fixtureFile, fixtureKey, isRecordable } from "./fixture-keys";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

/**
 * Record mode (`ONNO_STORYBOOK_RECORD=1`, see `npm run storybook:record`): the Storybook dev server
 * forwards `/api/**` to a live onno backend (`ONNO_BACKEND`, default the example on :8091), signed in
 * as `ONNO_STORYBOOK_USER` / `ONNO_STORYBOOK_PASSWORD` (the example's demo admin by default), and
 * writes every read it answers into `.storybook/fixtures/`. Without the variable the plugin does
 * nothing and MSW replays those files.
 */
export function onnoFixtures(): Plugin {
  return {
    name: "onno-storybook-fixtures",
    apply: "serve",
    config() {
      // The replay imports the fixtures; without this every recorded response would reload the
      // preview, which would read (and record) again.
      if (process.env.ONNO_STORYBOOK_RECORD) return { server: { watch: { ignored: [`${FIXTURES}/**`] } } };
    },
    configureServer(server) {
      if (!process.env.ONNO_STORYBOOK_RECORD) return;
      const backend = (process.env.ONNO_BACKEND ?? "http://localhost:8091").replace(/\/$/, "");
      const session = signIn(backend);
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? "";
        if (!url.startsWith("/api/")) return next();
        try {
          await forward(backend, await session, req, res);
        } catch (error) {
          res.statusCode = 502;
          res.end(String(error));
        }
      });
      server.config.logger.info(`\n  onno: recording /api from ${backend} into ${FIXTURES}\n`);
    },
  };
}

interface Session {
  cookie: string;
  csrf: string;
}

async function signIn(backend: string): Promise<Session> {
  const response = await fetch(`${backend}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: process.env.ONNO_STORYBOOK_USER ?? "admin@onnobooks.local",
      password: process.env.ONNO_STORYBOOK_PASSWORD ?? "admin",
    }),
  });
  if (!response.ok) throw new Error(`onno: sign-in to ${backend} failed (${response.status})`);
  const cookies = response.headers.getSetCookie().map((c) => c.split(";")[0]);
  const csrf = cookies.find((c) => c.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "";
  return { cookie: cookies.join("; "), csrf: decodeURIComponent(csrf) };
}

async function forward(backend: string, session: Session, req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://storybook");
  const method = req.method ?? "GET";

  // The live event stream stays open and silent: stories don't need live refreshes.
  if (url.pathname === "/api/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    res.write(": storybook\n\n");
    return;
  }

  const body = method === "GET" || method === "HEAD" ? undefined : await readBody(req);
  const response = await fetch(backend + url.pathname + url.search, {
    method,
    headers: {
      Accept: req.headers.accept ?? "application/json",
      "Content-Type": req.headers["content-type"] ?? "application/json",
      Cookie: session.cookie,
      "X-XSRF-TOKEN": session.csrf,
    },
    body,
  });
  const text = await response.text();
  const type = response.headers.get("content-type") ?? "";
  res.statusCode = response.status;
  if (type) res.setHeader("Content-Type", type);
  res.end(text);

  if (response.ok && type.includes("json") && isRecordable(method, url.pathname)) {
    record(url, JSON.parse(text));
  }
}

function record(url: URL, body: unknown) {
  const file = path.join(FIXTURES, fixtureFile(url.pathname));
  let entries: Record<string, unknown> = {};
  try {
    entries = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    // first response for this path
  }
  entries[fixtureKey(url.searchParams)] = body;
  const sorted = Object.fromEntries(Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)));
  const text = JSON.stringify(sorted, null, 2) + "\n";
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
