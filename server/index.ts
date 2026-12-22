import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { randomBytes } from "node:crypto";
import { normalizeLedger } from "../src/core/ledger";
import type { PersonalLedgerState } from "../src/core/types";
import { migrateSqliteIfNeeded, readLedger, readPin, writeLedger, writePin } from "./db";
import { loadEnv } from "./env";
import { hashPin, pinMatches, validPin } from "./pin";

loadEnv();

const HOST = "127.0.0.1";
const PORT = Number(process.env.MMT_PORT ?? 8787);
const DIST = join(process.cwd(), "dist");
const sessions = new Set<string>();

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const json = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(json);
}

function cookieToken(req: IncomingMessage): string | null {
  const raw = req.headers.cookie ?? "";
  const match = raw.match(/(?:^|;\s*)mmt_session=([a-f0-9]+)/);
  return match?.[1] ?? null;
}

async function unlocked(req: IncomingMessage): Promise<boolean> {
  if (!(await readPin())) return false;
  const token = cookieToken(req);
  return token != null && sessions.has(token);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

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
    default:
      return "application/octet-stream";
  }
}

function serveStatic(req: IncomingMessage, res: ServerResponse): void {
  const index = join(DIST, "index.html");
  if (!existsSync(index)) {
    send(res, 503, { error: "The web app is not built yet. Run npm run dev and open http://127.0.0.1:5173." });
    return;
  }
  const url = new URL(req.url ?? "/", `http://${HOST}`);
  const relative = url.pathname === "/" ? "/index.html" : url.pathname;
  const target = normalize(join(DIST, relative));
  const file = target.startsWith(DIST) && existsSync(target) && statSync(target).isFile() ? target : index;
  res.writeHead(200, { "Content-Type": mime(file) });
  createReadStream(file).on("error", () => {
    if (!res.headersSent) send(res, 500, { error: "The local web file could not be read." });
  }).pipe(res);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://${HOST}`);
    if (url.pathname === "/api/status" && req.method === "GET") {
      send(res, 200, { pinSet: (await readPin()) != null, unlocked: await unlocked(req), storage: "supabase" });
      return;
    }
    if (url.pathname === "/api/setup-pin" && req.method === "POST") {
      if (await readPin()) {
        send(res, 409, { error: "A PIN is already set." });
        return;
      }
      const body = JSON.parse(await readBody(req)) as { pin?: string };
      if (!body.pin || !validPin(body.pin)) {
        send(res, 400, { error: "Use a PIN of 4 to 12 digits." });
        return;
      }
      await writePin(await hashPin(body.pin));
      const token = randomBytes(24).toString("hex");
      sessions.add(token);
      send(res, 200, { ok: true }, { "Set-Cookie": `mmt_session=${token}; HttpOnly; SameSite=Strict; Path=/` });
      return;
    }
    if (url.pathname === "/api/unlock" && req.method === "POST") {
      const record = await readPin();
      if (!record) {
        send(res, 400, { error: "Set a PIN first." });
        return;
      }
      const body = JSON.parse(await readBody(req)) as { pin?: string };
      if (!body.pin || !(await pinMatches(body.pin, record))) {
        send(res, 401, { error: "That PIN did not match." });
        return;
      }
      const token = randomBytes(24).toString("hex");
      sessions.add(token);
      send(res, 200, { ok: true }, { "Set-Cookie": `mmt_session=${token}; HttpOnly; SameSite=Strict; Path=/` });
      return;
    }
    if (url.pathname === "/api/lock" && req.method === "POST") {
      const token = cookieToken(req);
      if (token) sessions.delete(token);
      send(res, 200, { ok: true }, { "Set-Cookie": "mmt_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" });
      return;
    }
    if (url.pathname === "/api/ledger" && req.method === "GET") {
      if (!(await unlocked(req))) {
        send(res, 401, { error: "Unlock this ledger first." });
        return;
      }
      send(res, 200, await readLedger());
      return;
    }
    if (url.pathname === "/api/ledger" && req.method === "PUT") {
      if (!(await unlocked(req))) {
        send(res, 401, { error: "Unlock this ledger first." });
        return;
      }
      const incoming = normalizeLedger(JSON.parse(await readBody(req)) as PersonalLedgerState);
      await writeLedger(incoming);
      send(res, 200, { ok: true });
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      send(res, 404, { error: "Unknown local API route." });
      return;
    }
    serveStatic(req, res);
  } catch (error) {
    send(res, 500, { error: error instanceof Error ? error.message : "The local server failed." });
  }
});

migrateSqliteIfNeeded()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  })
  .finally(() => {
    server.listen(PORT, HOST, () => {
      process.stdout.write(`MyMoneyTracker is at http://${HOST}:${PORT} and stores the ledger in Supabase.\n`);
    });
  });
