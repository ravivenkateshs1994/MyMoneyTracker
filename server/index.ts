import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { startCashReminderScheduler } from "./cashReminder";
import { migrateSqliteIfNeeded } from "./db";
import { loadEnv } from "./env";
import { CONTENT_SECURITY_POLICY, handleApiRequest, SECURITY_HEADERS } from "./handler";

loadEnv();

const HOST = "127.0.0.1";
const PORT = Number(process.env.MMT_PORT ?? 8787);
const DIST = join(process.cwd(), "dist");

function mime(path: string): string {
  switch (extname(path)) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
      return "text/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".json":
      return "application/json";
    case ".webmanifest":
      return "application/manifest+json; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

function serveStatic(req: IncomingMessage, res: ServerResponse): void {
  const index = join(DIST, "index.html");
  if (!existsSync(index)) {
    res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "The web app is not built yet. Run npm run dev and open http://127.0.0.1:8787." }));
    return;
  }
  const url = new URL(req.url ?? "/", `http://${HOST}`);
  const relative = url.pathname === "/" ? "/index.html" : url.pathname;
  const target = normalize(join(DIST, relative));
  const file = target.startsWith(DIST) && existsSync(target) && statSync(target).isFile() ? target : index;
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    "Content-Security-Policy": CONTENT_SECURITY_POLICY,
    "Content-Type": mime(file),
  });
  createReadStream(file).on("error", () => {
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "The local web file could not be read." }));
    }
  }).pipe(res);
}

const server = createServer(async (req, res) => {
  if (await handleApiRequest(req, res)) return;
  serveStatic(req, res);
});

migrateSqliteIfNeeded()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  })
  .finally(() => {
    server.listen(PORT, HOST, () => {
      process.stdout.write(`MyMoneyTracker is at http://${HOST}:${PORT} and stores your data in Supabase.\n`);
      if (process.env.MMT_REMINDER_SCHEDULER !== "off") startCashReminderScheduler();
    });
  });
