import { existsSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { emptyLedger, normalizeLedger } from "../src/core/ledger";
import type { PersonalLedgerState } from "../src/core/types";
import type { PasswordHash } from "./auth";
import { loadEnv } from "./env";
import type { PinRecord } from "./pin";

const ROW_ID = 1;

export interface UserRow {
  id: number;
  username: string;
  password_salt_hex: string;
  password_hash_hex: string;
  password_iterations: number;
  totp_secret: string | null;
  totp_enabled: boolean;
  session_version: number;
  pin_salt_hex: string | null;
  pin_hash_hex: string | null;
  pin_iterations: number | null;
}

interface TrackerRow {
  id: number;
  ledger: PersonalLedgerState;
  pin_salt_hex: string | null;
  pin_hash_hex: string | null;
  pin_iterations: number | null;
  updated_at: string;
}

let client: SupabaseClient | null = null;

// Warm-instance cache for the single ledger row. Explicit refreshes bypass it.
const LEDGER_CACHE_TTL_MS = 30_000;
let ledgerCache: { value: PersonalLedgerState; expiresAt: number } | null = null;
let ledgerReadInFlight: Promise<PersonalLedgerState> | null = null;

function supabase(): SupabaseClient {
  loadEnv();
  if (client) return client;
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) {
    throw new Error(
      "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in a .env file in this folder. Copy .env.example and paste the values from the Supabase project settings.",
    );
  }
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

async function readRow(): Promise<TrackerRow | null> {
  const { data, error } = await supabase().from("mymoneytracker").select("*").eq("id", ROW_ID).maybeSingle();
  if (error) throw new Error(`Supabase could not be read: ${error.message}`);
  return (data as TrackerRow | null) ?? null;
}

export async function readLedger(forceRefresh = false): Promise<PersonalLedgerState> {
  if (!forceRefresh && ledgerCache && ledgerCache.expiresAt > Date.now()) return ledgerCache.value;
  if (!forceRefresh && ledgerReadInFlight) return ledgerReadInFlight;
  const read = (async () => {
    const row = await readRow();
    const value = row?.ledger ? normalizeLedger(row.ledger) : emptyLedger(new Date().toISOString());
    ledgerCache = { value, expiresAt: Date.now() + LEDGER_CACHE_TTL_MS };
    return value;
  })();
  if (!forceRefresh) ledgerReadInFlight = read;
  try {
    return await read;
  } finally {
    if (!forceRefresh && ledgerReadInFlight === read) ledgerReadInFlight = null;
  }
}

export async function writeLedger(state: PersonalLedgerState): Promise<void> {
  const row = await readRow();
  const { error } = await supabase().from("mymoneytracker").upsert({
    id: ROW_ID,
    ledger: normalizeLedger(state),
    pin_salt_hex: row?.pin_salt_hex ?? null,
    pin_hash_hex: row?.pin_hash_hex ?? null,
    pin_iterations: row?.pin_iterations ?? null,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(`Supabase could not save MoneyTracker data: ${error.message}`);
  ledgerCache = { value: normalizeLedger(state), expiresAt: Date.now() + LEDGER_CACHE_TTL_MS };
}

export async function readPin(): Promise<PinRecord | null> {
  const row = await readRow();
  if (!row?.pin_salt_hex || !row.pin_hash_hex || !row.pin_iterations) return null;
  return { saltHex: row.pin_salt_hex, hashHex: row.pin_hash_hex, iterations: row.pin_iterations };
}

export async function writeUserPin(username: string, pin: PinRecord): Promise<void> {
  const { error } = await supabase()
    .from("mymoneytracker_users")
    .update({
      pin_salt_hex: pin.saltHex,
      pin_hash_hex: pin.hashHex,
      pin_iterations: pin.iterations,
    })
    .eq("username", username.trim().toLowerCase());
  if (error) throw new Error(`Supabase could not save the PIN: ${error.message}`);
}

export async function hasAnyUser(): Promise<boolean> {
  const { count, error } = await supabase()
    .from("mymoneytracker_users")
    .select("id", { count: "exact", head: true });
  if (error) throw new Error(`Supabase could not check users: ${error.message}`);
  return (count ?? 0) > 0;
}

const USER_COLUMNS =
  "id, username, password_salt_hex, password_hash_hex, password_iterations, totp_secret, totp_enabled, session_version, pin_salt_hex, pin_hash_hex, pin_iterations";
const USER_COLUMNS_LEGACY =
  "id, username, password_salt_hex, password_hash_hex, password_iterations, totp_secret, totp_enabled";

function normalizeUserRow(row: Partial<UserRow> | null): UserRow | null {
  if (!row) return null;
  return {
    ...(row as UserRow),
    session_version: typeof row.session_version === "number" && row.session_version >= 1 ? row.session_version : 1,
    pin_salt_hex: row.pin_salt_hex ?? null,
    pin_hash_hex: row.pin_hash_hex ?? null,
    pin_iterations: row.pin_iterations ?? null,
  };
}

export async function findUserByUsername(username: string): Promise<UserRow | null> {
  const normalized = username.trim().toLowerCase();
  const { data, error } = await supabase()
    .from("mymoneytracker_users")
    .select(USER_COLUMNS)
    .eq("username", normalized)
    .maybeSingle();
  if (error && /session_version/i.test(error.message)) {
    const legacy = await supabase()
      .from("mymoneytracker_users")
      .select(USER_COLUMNS_LEGACY)
      .eq("username", normalized)
      .maybeSingle();
    if (legacy.error) throw new Error(`Supabase could not read user: ${legacy.error.message}`);
    return normalizeUserRow(legacy.data as Partial<UserRow> | null);
  }
  if (error) throw new Error(`Supabase could not read user: ${error.message}`);
  return normalizeUserRow(data as Partial<UserRow> | null);
}

export async function createUser(username: string, password: PasswordHash): Promise<UserRow> {
  const normalized = username.trim().toLowerCase();
  const { data, error } = await supabase()
    .from("mymoneytracker_users")
    .insert({
      username: normalized,
      password_salt_hex: password.saltHex,
      password_hash_hex: password.hashHex,
      password_iterations: password.iterations,
    })
    .select(USER_COLUMNS)
    .single();
  if (error && /session_version/i.test(error.message)) {
    const legacy = await supabase()
      .from("mymoneytracker_users")
      .select(USER_COLUMNS_LEGACY)
      .eq("username", normalized)
      .single();
    if (legacy.error) throw new Error(`Supabase could not create user: ${legacy.error.message}`);
    return normalizeUserRow(legacy.data as Partial<UserRow>)!;
  }
  if (error) throw new Error(`Supabase could not create user: ${error.message}`);
  return normalizeUserRow(data as Partial<UserRow>)!;
}

export async function bumpSessionVersion(username: string): Promise<number> {
  const user = await findUserByUsername(username);
  if (!user) return 1;
  const next = user.session_version + 1;
  const { error } = await supabase()
    .from("mymoneytracker_users")
    .update({ session_version: next })
    .eq("username", user.username);
  if (error && /session_version/i.test(error.message)) {
    process.stderr.write("Run supabase/schema.sql to add session_version for revocable sessions.\n");
    return user.session_version;
  }
  if (error) throw new Error(`Supabase could not revoke sessions: ${error.message}`);
  return next;
}

export async function updateUserTotp(username: string, secret: string | null, enabled: boolean): Promise<void> {
  const { error } = await supabase()
    .from("mymoneytracker_users")
    .update({ totp_secret: secret, totp_enabled: enabled })
    .eq("username", username.trim().toLowerCase());
  if (error) throw new Error(`Supabase could not update MFA settings: ${error.message}`);
}

export async function updateUserPassword(username: string, password: PasswordHash): Promise<void> {
  const normalized = username.trim().toLowerCase();
  const { error } = await supabase()
    .from("mymoneytracker_users")
    .update({
      password_salt_hex: password.saltHex,
      password_hash_hex: password.hashHex,
      password_iterations: password.iterations,
    })
    .eq("username", normalized);
  if (error) throw new Error(`Supabase could not update password: ${error.message}`);
  await bumpSessionVersion(normalized);
}

export interface ThrottleRow {
  key: string;
  failures: number;
  locked_until: string | null;
  updated_at: string;
}

export async function readThrottle(key: string): Promise<ThrottleRow | null> {
  const { data, error } = await supabase()
    .from("mymoneytracker_auth_throttle")
    .select("key, failures, locked_until, updated_at")
    .eq("key", key)
    .maybeSingle();
  if (error) throw new Error(`Supabase could not read sign-in attempts: ${error.message}`);
  return (data as ThrottleRow | null) ?? null;
}

export async function writeThrottle(row: ThrottleRow): Promise<void> {
  const { error } = await supabase().from("mymoneytracker_auth_throttle").upsert(row);
  if (error) throw new Error(`Supabase could not save sign-in attempts: ${error.message}`);
}

export async function deleteThrottle(key: string): Promise<void> {
  const { error } = await supabase().from("mymoneytracker_auth_throttle").delete().eq("key", key);
  if (error) throw new Error(`Supabase could not clear sign-in attempts: ${error.message}`);
}

export interface PushSubscriptionRow {
  endpoint: string;
  username: string;
  subscription: unknown;
}

export async function upsertPushSubscription(endpoint: string, username: string, subscription: unknown): Promise<void> {
  const { error } = await supabase().from("mymoneytracker_push_subscriptions").upsert({
    endpoint,
    username,
    subscription,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(`Supabase could not save the push subscription: ${error.message}`);
}

export async function deletePushSubscription(endpoint: string): Promise<void> {
  const { error } = await supabase().from("mymoneytracker_push_subscriptions").delete().eq("endpoint", endpoint);
  if (error) throw new Error(`Supabase could not remove the push subscription: ${error.message}`);
}

export async function listPushSubscriptions(): Promise<PushSubscriptionRow[]> {
  const { data, error } = await supabase()
    .from("mymoneytracker_push_subscriptions")
    .select("endpoint, username, subscription");
  if (error) throw new Error(`Supabase could not read push subscriptions: ${error.message}`);
  return (data ?? []) as PushSubscriptionRow[];
}

/** Returns true if this call claimed the reminder for that day, false if it was already sent. */
export async function claimReminderSend(kind: string, sentOn: string): Promise<boolean> {
  const { error } = await supabase().from("mymoneytracker_reminder_sends").insert({ kind, sent_on: sentOn });
  if (!error) return true;
  if (error.code === "23505") return false;
  throw new Error(`Supabase could not record the reminder send: ${error.message}`);
}

export async function clearReminderSend(kind: string, sentOn: string): Promise<void> {
  const { error } = await supabase()
    .from("mymoneytracker_reminder_sends")
    .delete()
    .eq("kind", kind)
    .eq("sent_on", sentOn);
  if (error) throw new Error(`Supabase could not clear the reminder send: ${error.message}`);
}

/** Copies an old local SQLite ledger into Supabase once, if Supabase is still empty. */
export async function migrateSqliteIfNeeded(): Promise<void> {
  const path = join(process.cwd(), "data", "mymoneytracker.sqlite");
  if (!existsSync(path)) return;
  const existing = await readRow();
  const hasRemote =
    existing != null &&
    ((existing.ledger?.transactions?.length ?? 0) > 0 || existing.pin_hash_hex != null);
  if (hasRemote) return;
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path);
  try {
    const ledgerRow = db.prepare("SELECT json FROM ledger WHERE id = 1").get() as { json: string } | undefined;
    const pinRow = db.prepare("SELECT salt_hex, hash_hex, iterations FROM pin WHERE id = 1").get() as
      | { salt_hex: string; hash_hex: string; iterations: number }
      | undefined;
    if (!ledgerRow && !pinRow) return;
    const ledger = ledgerRow
      ? normalizeLedger(JSON.parse(ledgerRow.json) as PersonalLedgerState)
      : emptyLedger(new Date().toISOString());
    const { error } = await supabase().from("mymoneytracker").upsert({
      id: ROW_ID,
      ledger,
      pin_salt_hex: pinRow?.salt_hex ?? null,
      pin_hash_hex: pinRow?.hash_hex ?? null,
      pin_iterations: pinRow?.iterations ?? null,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(`Could not copy the old SQLite ledger into Supabase: ${error.message}`);
    process.stdout.write("Copied the old SQLite ledger into Supabase. The sqlite file was left in place.\n");
  } finally {
    db.close();
  }
}
