import { createHmac, timingSafeEqual } from "node:crypto";
import { pbkdf2HmacSha256 } from "../src/data/backup";
import { randomBytes, toHex, utf8Bytes } from "../src/data/bytes";

export interface PasswordHash {
  saltHex: string;
  hashHex: string;
  iterations: number;
}

const PASSWORD_ITERATIONS = 210_000;
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;
const MFA_CHALLENGE_TTL_MS = 1000 * 60 * 5; // 5 minutes

export function validUsername(username: string): boolean {
  return /^[a-zA-Z0-9._@-]{3,64}$/.test(username.trim());
}

export const MIN_PASSWORD_LENGTH = 10;

export function validPassword(password: string): boolean {
  return password.length >= MIN_PASSWORD_LENGTH && password.length <= 128;
}

export async function hashPassword(
  password: string,
  salt = randomBytes(16),
  iterations = PASSWORD_ITERATIONS,
): Promise<PasswordHash> {
  const hash = await pbkdf2HmacSha256(utf8Bytes(password), salt, iterations, 32);
  return { saltHex: toHex(salt), hashHex: toHex(hash), iterations };
}

export async function passwordMatches(password: string, record: PasswordHash): Promise<boolean> {
  const salt = Uint8Array.from(record.saltHex.match(/.{2}/g)?.map((part) => Number.parseInt(part, 16)) ?? []);
  const hash = await pbkdf2HmacSha256(utf8Bytes(password), salt, record.iterations, 32);
  const actual = toHex(hash);
  if (actual.length !== record.hashHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) diff |= actual.charCodeAt(i) ^ record.hashHex.charCodeAt(i);
  return diff === 0;
}

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim() ?? "";
  if (secret.length < 32) {
    throw new Error("Set SESSION_SECRET to a random string of at least 32 characters in your environment.");
  }
  return secret;
}

export interface SessionClaims {
  username: string;
  version: number;
}

export function signSessionToken(username: string, sessionVersion = 1, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ u: username, v: sessionVersion, exp: now + SESSION_TTL_MS })).toString("base64url");
  const sig = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySession(token: string | null, now = Date.now()): SessionClaims | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      u?: string;
      v?: number;
      exp?: number;
      mfa?: boolean;
    };
    if (decoded.mfa || !decoded.u || typeof decoded.exp !== "number" || decoded.exp < now) return null;
    const version = typeof decoded.v === "number" && Number.isInteger(decoded.v) && decoded.v >= 1 ? decoded.v : 1;
    return { username: decoded.u, version };
  } catch {
    return null;
  }
}

export function verifySessionToken(token: string | null, now = Date.now()): string | null {
  return verifySession(token, now)?.username ?? null;
}

export function signMfaChallengeToken(username: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ u: username, mfa: true, exp: now + MFA_CHALLENGE_TTL_MS })).toString("base64url");
  const sig = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyMfaChallengeToken(token: string | null, now = Date.now()): string | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { u?: string; exp?: number; mfa?: boolean };
    if (!decoded.mfa || !decoded.u || typeof decoded.exp !== "number" || decoded.exp < now) return null;
    return decoded.u;
  } catch {
    return null;
  }
}
