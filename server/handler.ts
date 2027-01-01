import type { IncomingMessage, ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { dayDistance, startOfIndiaDay } from "../src/core/calendar";
import { CategoryCatalog } from "../src/core/category";
import { normalizeLedger } from "../src/core/ledger";
import { merchantKey } from "../src/core/merchant";
import { IngestionPipeline } from "../src/core/pipeline";
import {
  InMemoryMerchantCategoryStore,
  InMemoryOwnAccountRegistry,
  InMemoryReviewQueue,
  InMemoryTransactionRepository,
} from "../src/core/stores";
import type { PersonalLedgerState } from "../src/core/types";
import {
  hashPassword,
  MIN_PASSWORD_LENGTH,
  passwordMatches,
  SESSION_TTL_SECONDS,
  signMfaChallengeToken,
  signSessionToken,
  validPassword,
  validUsername,
  verifyMfaChallengeToken,
  verifySession,
} from "./auth";
import QRCode from "qrcode";
import { DEFAULT_REMINDER_TIME, resetCashReminderToday, runCashReminder, sendBudgetThresholdNotifications, sendPaymentAttentionNotification } from "./cashReminder";
import {
  bumpSessionVersion,
  createUser,
  deletePushSubscription,
  findUserByUsername,
  hasAnyUser,
  readLedger,
  writeUserPin,
  updateUserPassword,
  updateUserTotp,
  upsertPushSubscription,
  writeLedger,
  type UserRow,
} from "./db";
import { loadEnv } from "./env";
import { enrichDuplicateTransaction, findIngestDuplicate } from "./ingestMatch";
import { parseIngestText } from "./smsParser";
import { AuthThrottle, lockedMessage } from "./throttle";
import { generateTotpSecret, totpOtpAuthUri, verifyTotpCode } from "./totp";
import { hashPin, pinMatches, validPin } from "./pin";

loadEnv();

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const throttle = new AuthThrottle();

export const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

/** Keep in sync with the headers block in vercel.json. */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(json);
}

/** True when a browser sent this request from another site (cross-site request forgery). */
function crossSiteRequest(req: IncomingMessage): boolean {
  if (req.headers["sec-fetch-site"] === "cross-site") return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "").split(",")[0].trim();
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

function hasBody(req: IncomingMessage): boolean {
  return Number(req.headers["content-length"] ?? 0) > 0 || req.headers["transfer-encoding"] != null;
}

function cookieToken(req: IncomingMessage): string | null {
  const raw = req.headers.cookie ?? "";
  const match = raw.match(/(?:^|;\s*)mmt_session=([^;\s]+)/);
  return match?.[1] ?? null;
}

function sessionCookie(token: string, req: IncomingMessage): string {
  const secure = process.env.VERCEL === "1" || req.headers["x-forwarded-proto"] === "https";
  return `mmt_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secure ? "; Secure" : ""}`;
}

async function authenticatedUser(req: IncomingMessage): Promise<UserRow | null> {
  const claims = verifySession(cookieToken(req));
  if (!claims) return null;
  const user = await findUserByUsername(claims.username);
  if (!user || user.session_version !== claims.version) return null;
  return user;
}

/** Configures Web Push from VAPID_* env vars. Returns false when push is not set up yet. */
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
  if (Number(req.headers["content-length"] ?? 0) > MAX_BODY_BYTES) throw new HttpError(413, "The request is too large.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "The request is too large.");
    chunks.push(buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new HttpError(400, "The request body is not valid JSON.");
  }
}

/** Verifies an authenticator code under the per-user lockout. Sends the error response and returns false on failure. */
async function checkCode(
  res: ServerResponse,
  username: string,
  secret: string,
  code: string | undefined,
  failStatus: number,
  failMessage = "Invalid 6-digit authenticator code.",
): Promise<boolean> {
  const key = `mfa:${username}`;
  if (await rejectIfLocked(res, key)) return false;
  if (!verifyTotpCode(secret, code ?? "")) {
    await throttle.recordFailure(key);
    send(res, failStatus, { error: failMessage });
    return false;
  }
  await throttle.clear(key);
  return true;
}

/** Sends a 429 and returns true when the key is locked out. */
async function rejectIfLocked(res: ServerResponse, key: string): Promise<boolean> {
  const ms = await throttle.lockedForMs(key);
  if (ms <= 0) return false;
  send(res, 429, { error: lockedMessage(ms) }, { "Retry-After": String(Math.ceil(ms / 1000)) });
  return true;
}

export async function handleApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (!url.pathname.startsWith("/api/")) return false;

  try {
    const reading = req.method === "GET" || req.method === "HEAD";
    if (!reading && url.pathname !== "/api/ingest") {
      if (crossSiteRequest(req)) {
        send(res, 403, { error: "Cross-site requests are not allowed." });
        return true;
      }
      if (hasBody(req) && !String(req.headers["content-type"] ?? "").startsWith("application/json")) {
        send(res, 415, { error: "Send the request body as application/json." });
        return true;
      }
    }

    if (url.pathname === "/api/status" && req.method === "GET") {
      const userExists = await hasAnyUser();
      const user = userExists ? await authenticatedUser(req) : null;
      send(res, 200, {
        userExists,
        unlocked: userExists && user != null,
        username: user?.username ?? null,
        mfaEnabled: Boolean(user?.totp_enabled && user?.totp_secret),
        pinConfigured: Boolean(user?.pin_salt_hex && user.pin_hash_hex && user.pin_iterations),
        storage: "supabase",
      });
      return true;
    }

    if (url.pathname === "/api/pin/setup" && req.method === "POST") {
      const user = await authenticatedUser(req);
      if (!user) { send(res, 401, { error: "Sign in first." }); return true; }
      const body = (await readJsonBody(req)) as { pin?: string };
      if (!validPin(body.pin ?? "")) { send(res, 400, { error: "Choose a PIN with 4 to 12 digits." }); return true; }
      if (user.pin_salt_hex && user.pin_hash_hex && user.pin_iterations) { send(res, 409, { error: "A PIN is already configured." }); return true; }
      await writeUserPin(user.username, await hashPin(body.pin!));
      send(res, 200, { ok: true }); return true;
    }

    if (url.pathname === "/api/pin/verify" && req.method === "POST") {
      const user = await authenticatedUser(req);
      if (!user) { send(res, 401, { error: "Your session expired. Sign in again." }); return true; }
      const key = `pin:${user.username}`;
      if (await rejectIfLocked(res, key)) return true;
      const body = (await readJsonBody(req)) as { pin?: string };
      const record = user.pin_salt_hex && user.pin_hash_hex && user.pin_iterations
        ? { saltHex: user.pin_salt_hex, hashHex: user.pin_hash_hex, iterations: user.pin_iterations }
        : null;
      if (!record || !validPin(body.pin ?? "") || !(await pinMatches(body.pin ?? "", record))) {
        await throttle.recordFailure(key);
        send(res, 401, { error: "Incorrect PIN." }); return true;
      }
      await throttle.clear(key);
      // Return the initial ledger with the successful PIN response so the
      // client does not wait for a second authenticated request to open the app.
      const ledger = await readLedger();
      send(res, 200, { ok: true, ledger }); return true;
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
        send(res, 400, { error: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.` });
        return true;
      }
      const created = await createUser(username, await hashPassword(password));
      const token = signSessionToken(created.username, created.session_version);
      send(res, 200, { ok: true, username: created.username }, { "Set-Cookie": sessionCookie(token, req) });
      return true;
    }

    if (url.pathname === "/api/login" && req.method === "POST") {
      const body = (await readJsonBody(req)) as { username?: string; password?: string };
      const username = body.username?.trim().toLowerCase() ?? "";
      const password = body.password ?? "";
      const throttleKey = `login:${username}`;
      if (await rejectIfLocked(res, throttleKey)) return true;
      const user = username ? await findUserByUsername(username) : null;
      if (
        !user ||
        !(await passwordMatches(password, {
          saltHex: user.password_salt_hex,
          hashHex: user.password_hash_hex,
          iterations: user.password_iterations,
        }))
      ) {
        await throttle.recordFailure(throttleKey);
        send(res, 401, { error: "Invalid username or password." });
        return true;
      }
      await throttle.clear(throttleKey);
      if (user.totp_enabled && user.totp_secret) {
        send(res, 200, {
          ok: false,
          mfaRequired: true,
          mfaToken: signMfaChallengeToken(user.username),
        });
        return true;
      }
      const token = signSessionToken(user.username, user.session_version);
      send(res, 200, { ok: true, username: user.username }, { "Set-Cookie": sessionCookie(token, req) });
      return true;
    }

    if (url.pathname === "/api/mfa/verify" && req.method === "POST") {
      const body = (await readJsonBody(req)) as { mfaToken?: string; code?: string };
      const username = verifyMfaChallengeToken(body.mfaToken ?? null);
      if (!username) {
        send(res, 401, { error: "MFA session expired. Sign in again." });
        return true;
      }
      const user = await findUserByUsername(username);
      if (!user || !user.totp_enabled || !user.totp_secret) {
        send(res, 401, { error: "MFA is not enabled for this account." });
        return true;
      }
      if (!(await checkCode(res, user.username, user.totp_secret, body.code, 401))) return true;
      const token = signSessionToken(user.username, user.session_version);
      send(res, 200, { ok: true, username: user.username }, { "Set-Cookie": sessionCookie(token, req) });
      return true;
    }

    if (url.pathname === "/api/auth/reset-password" && req.method === "POST") {
      const body = (await readJsonBody(req)) as { username?: string; code?: string; newPassword?: string };
      const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
      const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
      if (!validUsername(username)) {
        send(res, 400, { error: "Enter a valid username." });
        return true;
      }
      if (!validPassword(newPassword)) {
        send(res, 400, { error: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.` });
        return true;
      }
      const user = await findUserByUsername(username);
      if (!user || !user.totp_enabled || !user.totp_secret) {
        send(res, 400, { error: "Password reset requires MFA to be enabled on this account." });
        return true;
      }
      if (!(await checkCode(res, user.username, user.totp_secret, body.code, 401))) return true;
      await updateUserPassword(user.username, await hashPassword(newPassword));
      send(res, 200, { ok: true });
      return true;
    }

    if (url.pathname === "/api/mfa/setup" && req.method === "POST") {
      const user = await authenticatedUser(req);
      if (!user) {
        send(res, 401, { error: "Sign in first." });
        return true;
      }
      if (user.totp_enabled) {
        send(res, 409, { error: "MFA is already enabled. Turn it off with a current code before setting it up again." });
        return true;
      }
      const secret = generateTotpSecret();
      await updateUserTotp(user.username, secret, false);
      const otpauthUri = totpOtpAuthUri(user.username, secret);
      const qrSvg = await QRCode.toString(otpauthUri, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
      send(res, 200, {
        secret,
        otpauthUri,
        qrDataUrl: `data:image/svg+xml;base64,${Buffer.from(qrSvg).toString("base64")}`,
      });
      return true;
    }

    if (url.pathname === "/api/mfa/enable" && req.method === "POST") {
      const user = await authenticatedUser(req);
      if (!user) {
        send(res, 401, { error: "Sign in first." });
        return true;
      }
      const body = (await readJsonBody(req)) as { code?: string };
      if (!user.totp_secret) {
        send(res, 400, { error: "Start MFA setup first." });
        return true;
      }
      if (
        !(await checkCode(res, user.username, user.totp_secret, body.code, 400,
          "That 6-digit code did not match. Try the current code from your authenticator app."))
      ) {
        return true;
      }
      await updateUserTotp(user.username, user.totp_secret, true);
      send(res, 200, { ok: true, mfaEnabled: true });
      return true;
    }

    if (url.pathname === "/api/mfa/disable" && req.method === "POST") {
      const user = await authenticatedUser(req);
      if (!user) {
        send(res, 401, { error: "Sign in first." });
        return true;
      }
      const body = (await readJsonBody(req)) as { code?: string };
      if (!user.totp_enabled || !user.totp_secret) {
        send(res, 400, { error: "MFA is already disabled." });
        return true;
      }
      if (!(await checkCode(res, user.username, user.totp_secret, body.code, 400))) return true;
      await updateUserTotp(user.username, null, false);
      const nextVersion = await bumpSessionVersion(user.username);
      const token = signSessionToken(user.username, nextVersion);
      send(res, 200, { ok: true, mfaEnabled: false }, { "Set-Cookie": sessionCookie(token, req) });
      return true;
    }

    if (url.pathname === "/api/mfa/confirm" && req.method === "POST") {
      const user = await authenticatedUser(req);
      if (!user) {
        send(res, 401, { error: "Sign in first." });
        return true;
      }
      const body = (await readJsonBody(req)) as { code?: string };
      if (!user.totp_enabled || !user.totp_secret) {
        send(res, 400, { error: "Enable MFA in Settings → Two-factor authentication first." });
        return true;
      }
      if (!(await checkCode(res, user.username, user.totp_secret, body.code, 400))) return true;
      send(res, 200, { ok: true });
      return true;
    }

    if (url.pathname === "/api/lock" && req.method === "POST") {
      const user = await authenticatedUser(req);
      if (!user) {
        send(res, 401, { error: "Your session expired. Sign in again." });
        return true;
      }
      send(res, 200, { ok: true });
      return true;
    }

    if (url.pathname === "/api/logout" && req.method === "POST") {
      const user = await authenticatedUser(req);
      if (user) await bumpSessionVersion(user.username);
      send(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookie(req) });
      return true;
    }

    if (url.pathname === "/api/moneytracker" && req.method === "GET") {
      if (!(await authenticatedUser(req))) {
        send(res, 401, { error: "Sign in first." });
        return true;
      }
      send(res, 200, await readLedger(url.searchParams.get("refresh") === "1"));
      return true;
    }

    if (url.pathname === "/api/moneytracker" && req.method === "PUT") {
      if (!(await authenticatedUser(req))) {
        send(res, 401, { error: "Sign in first." });
        return true;
      }
      const incoming = normalizeLedger((await readJsonBody(req)) as PersonalLedgerState);
      const previous = await readLedger().catch(() => null);
      await writeLedger(incoming);
      try {
        await sendBudgetThresholdNotifications();
      } catch (error) {
        process.stderr.write(`Could not send budget threshold notification: ${error instanceof Error ? error.message : error}\\n`);
      }
      const prevTime = previous?.settings.cashReminderTime ?? DEFAULT_REMINDER_TIME;
      const nextTime = incoming.settings.cashReminderTime ?? DEFAULT_REMINDER_TIME;
      if (previous && prevTime !== nextTime) {
        await resetCashReminderToday();
      }
      send(res, 200, { ok: true });
      return true;
    }

    if (url.pathname === "/api/push/vapid-public-key" && req.method === "GET") {
      const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() ?? "";
      if (!publicKey || !process.env.VAPID_PRIVATE_KEY?.trim()) {
        send(res, 503, { error: "Push notifications are not configured on the server yet. Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (see .env.example)." });
        return true;
      }
      send(res, 200, { publicKey });
      return true;
    }

    if (url.pathname === "/api/push/subscribe" && req.method === "POST") {
      const user = await authenticatedUser(req);
      if (!user) {
        send(res, 401, { error: "Sign in first." });
        return true;
      }
      const body = (await readJsonBody(req)) as { subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } } };
      const subscription = body.subscription;
      if (!subscription?.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) {
        send(res, 400, { error: "A complete push subscription is required." });
        return true;
      }
      await upsertPushSubscription(subscription.endpoint, user.username, subscription);
      send(res, 200, { ok: true });
      return true;
    }

    if (url.pathname === "/api/push/unsubscribe" && req.method === "POST") {
      const user = await authenticatedUser(req);
      if (!user) {
        send(res, 401, { error: "Sign in first." });
        return true;
      }
      const body = (await readJsonBody(req)) as { endpoint?: string };
      if (body.endpoint) await deletePushSubscription(body.endpoint);
      send(res, 200, { ok: true });
      return true;
    }

    if (url.pathname === "/api/cron/cash-reminder" && req.method === "GET") {
      const cronSecret = process.env.CRON_SECRET?.trim() ?? "";
      if (!cronSecret && process.env.VERCEL === "1") {
        send(res, 503, { error: "Set CRON_SECRET in your environment variables to enable the reminder schedule." });
        return true;
      }
      if (cronSecret) {
        const provided = Buffer.from(String(req.headers.authorization ?? ""));
        const expected = Buffer.from(`Bearer ${cronSecret}`);
        if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
          send(res, 401, { error: "Invalid cron secret." });
          return true;
        }
      }
      const result = await runCashReminder({ force: url.searchParams.get("force") === "1" });
      if (!result.ok) {
        send(res, result.status, { error: result.error });
        return true;
      }
      send(res, 200, result);
      return true;
    }

    if (url.pathname === "/api/ingest" && req.method === "POST") {
      const configured = process.env.INGEST_TOKEN?.trim();
      if (!configured) {
        send(res, 503, { error: "Set INGEST_TOKEN in your environment variables to enable Shortcuts/SMS ingest." });
        return true;
      }
      const authHeader = String(req.headers.authorization ?? "");
      const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      const provided = bearer || String(req.headers["x-ingest-token"] ?? "").trim();
      const a = Buffer.from(provided);
      const b = Buffer.from(configured);
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        send(res, 401, { error: "Invalid ingest token." });
        return true;
      }
      const body = (await readJsonBody(req)) as { text?: string; sender?: string; maxAmountRupees?: number };
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) {
        send(res, 400, { error: "Missing 'text' in request body." });
        return true;
      }
      const state = await readLedger();
      const sender = typeof body.sender === "string" ? body.sender.slice(0, 200) : null;
      const parsed = parseIngestText(text, state.categories, undefined, state.creditCards, state.merchantCorrections, sender);
      if (!parsed) {
        send(res, 422, { error: "Could not parse an amount/payment from the message." });
        return true;
      }
      if (typeof body.maxAmountRupees === "number" && body.maxAmountRupees > 0 && parsed.amountPaise > body.maxAmountRupees * 100) {
        send(res, 200, { ok: true, added: false, skipped: true, reason: `Above ₹${body.maxAmountRupees}`, transaction: parsed });
        return true;
      }
      const existingDuplicate = findIngestDuplicate(state.transactions, parsed);
      if (existingDuplicate) {
        const enriched = enrichDuplicateTransaction(existingDuplicate, parsed);
        if (enriched) {
          const updatedTransactions = state.transactions.map((txn) => (txn.id === existingDuplicate.id ? enriched : txn));
          await writeLedger({ ...state, transactions: updatedTransactions });
          send(res, 200, { ok: true, added: false, duplicate: true, enriched: true, transaction: enriched });
          return true;
        }
        send(res, 200, { ok: true, added: false, duplicate: true, transaction: parsed });
        return true;
      }
      const repository = new InMemoryTransactionRepository();
      repository.replaceAll(state.transactions);
      const learning = new InMemoryMerchantCategoryStore();
      learning.replace(state.merchantCorrections);
      const accounts = new InMemoryOwnAccountRegistry();
      accounts.replace(state.ownAccounts);
      const reviews = new InMemoryReviewQueue();
      const pipeline = new IngestionPipeline({
        catalog: new CategoryCatalog(state.categories.length > 0 ? state.categories : CategoryCatalog.standard().categories),
        learning,
        accounts,
        repository,
        reviewQueue: reviews,
      });
      const outcome = pipeline.ingestManual({
        amountPaise: parsed.amountPaise,
        currencyCode: "INR",
        merchant: parsed.merchant,
        categoryID: parsed.categoryID,
        transactionType: parsed.transactionType,
        paymentMethod: parsed.paymentMethod,
        cardLast4: parsed.cardLast4,
        transactionDate: parsed.transactionDate,
        notes: parsed.notes,
        bankReferenceID: parsed.referenceID,
      });
      if (outcome.kind === "rejected") {
        send(res, 422, { error: outcome.reason });
        return true;
      }
      await writeLedger({ ...state, transactions: repository.all() });
      try {
        if (outcome.kind === "confirmed") {
          await sendPaymentAttentionNotification(outcome.transaction, state.creditCards);
        } else if (outcome.kind === "needsReview") {
          await sendPaymentAttentionNotification(outcome.item.transaction, state.creditCards);
        }
      } catch (error) {
        process.stderr.write(`Could not send payment attention notification: ${error instanceof Error ? error.message : error}\n`);
      }
      send(res, 200, { ok: true, added: true, transaction: parsed });
      return true;
    }

    send(res, 404, { error: "Unknown API route." });
    return true;
  } catch (error) {
    send(res, error instanceof HttpError ? error.status : 500, {
      error: error instanceof Error ? error.message : "The server failed.",
    });
    return true;
  }
}
