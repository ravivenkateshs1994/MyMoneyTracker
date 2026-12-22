import type { IncomingMessage, ServerResponse } from "node:http";
import { normalizeLedger } from "../src/core/ledger";
import type { PersonalLedgerState } from "../src/core/types";
import {
  hashPassword,
  passwordMatches,
  signSessionToken,
  validPassword,
  validUsername,
  verifySessionToken,
} from "./auth";
import { createUser, findUserByUsername, hasAnyUser, readLedger, writeLedger } from "./db";
import { loadEnv } from "./env";

loadEnv();

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const json = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(json);
}

function cookieToken(req: IncomingMessage): string | null {
  const raw = req.headers.cookie ?? "";
  const match = raw.match(/(?:^|;\s*)mmt_session=([^;\s]+)/);
  return match?.[1] ?? null;
}

function sessionCookie(token: string, req: IncomingMessage): string {
  const secure = process.env.VERCEL === "1" || req.headers["x-forwarded-proto"] === "https";
  return `mmt_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 24 * 30}${secure ? "; Secure" : ""}`;
}

function clearSessionCookie(req: IncomingMessage): string {
  const secure = process.env.VERCEL === "1" || req.headers["x-forwarded-proto"] === "https";
  return `mmt_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? "; Secure" : ""}`;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const maybe = req as IncomingMessage & { body?: unknown };
  if (maybe.body != null) {
    if (typeof maybe.body === "string") return JSON.parse(maybe.body);
    return maybe.body;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

export async function handleApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (!url.pathname.startsWith("/api/")) return false;

  try {
    if (url.pathname === "/api/status" && req.method === "GET") {
      const userExists = await hasAnyUser();
      const username = verifySessionToken(cookieToken(req));
      send(res, 200, {
        userExists,
        unlocked: userExists && username != null,
        username: userExists ? username : null,
        storage: "supabase",
      });
      return true;
    }

    if (url.pathname === "/api/register" && req.method === "POST") {
      if (await hasAnyUser()) {
        send(res, 409, { error: "A user already exists. Sign in instead." });
        return true;
      }
      const body = (await readJsonBody(req)) as { username?: string; password?: string };
      const username = body.username?.trim().toLowerCase() ?? "";
      const password = body.password ?? "";
      if (!validUsername(username)) {
        send(res, 400, { error: "Use a username of 3 to 64 letters, numbers, or . _ @ -" });
        return true;
      }
      if (!validPassword(password)) {
        send(res, 400, { error: "Use a password of at least 4 characters." });
        return true;
      }
      const created = await createUser(username, await hashPassword(password));
      const token = signSessionToken(created.username);
      send(res, 200, { ok: true, username: created.username }, { "Set-Cookie": sessionCookie(token, req) });
      return true;
    }

    if (url.pathname === "/api/login" && req.method === "POST") {
      const body = (await readJsonBody(req)) as { username?: string; password?: string };
      const username = body.username?.trim().toLowerCase() ?? "";
      const password = body.password ?? "";
      const user = username ? await findUserByUsername(username) : null;
      if (
        !user ||
        !(await passwordMatches(password, {
          saltHex: user.password_salt_hex,
          hashHex: user.password_hash_hex,
          iterations: user.password_iterations,
        }))
      ) {
        send(res, 401, { error: "Invalid username or password." });
        return true;
      }
      const token = signSessionToken(user.username);
      send(res, 200, { ok: true, username: user.username }, { "Set-Cookie": sessionCookie(token, req) });
      return true;
    }

    if ((url.pathname === "/api/logout" || url.pathname === "/api/lock") && req.method === "POST") {
      send(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookie(req) });
      return true;
    }

    if (url.pathname === "/api/ledger" && req.method === "GET") {
      if (!verifySessionToken(cookieToken(req))) {
        send(res, 401, { error: "Sign in first." });
        return true;
      }
      send(res, 200, await readLedger());
      return true;
    }

    if (url.pathname === "/api/ledger" && req.method === "PUT") {
      if (!verifySessionToken(cookieToken(req))) {
        send(res, 401, { error: "Sign in first." });
        return true;
      }
      const incoming = normalizeLedger((await readJsonBody(req)) as PersonalLedgerState);
      await writeLedger(incoming);
      send(res, 200, { ok: true });
      return true;
    }

    send(res, 404, { error: "Unknown API route." });
    return true;
  } catch (error) {
    send(res, 500, { error: error instanceof Error ? error.message : "The server failed." });
    return true;
  }
}
