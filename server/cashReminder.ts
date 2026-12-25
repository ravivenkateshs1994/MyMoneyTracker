import webPush from "web-push";
import { indiaDateString } from "../src/core/calendar";
import { displayPaise } from "../src/core/money";
import { cashWalletSummary, hasLoggedCashSpendOn } from "../src/core/planning";
import { claimReminderSend, clearReminderSend, deletePushSubscription, listPushSubscriptions, readLedger } from "./db";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export const DEFAULT_REMINDER_TIME = "20:00";
/** How long after the chosen time a missed tick may still send today's reminder. */
export const REMINDER_GRACE_MINUTES = 60;
const REMINDER_KIND = "cash";

export type CashReminderResult =
  | { ok: true; skipped: true; reason: string; scheduled?: string; nowIst?: string }
  | { ok: true; skipped?: false; sent: number; removed: number; unaccountedPaise: number }
  | { ok: false; status: number; error: string };

export function istClock(now: Date): { ymd: string; minutes: number; hhmm: string } {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const h = ist.getUTCHours();
  const m = ist.getUTCMinutes();
  return {
    ymd: ist.toISOString().slice(0, 10),
    minutes: h * 60 + m,
    hhmm: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`,
  };
}

/** True from the scheduled IST minute until the grace window ends, on the same IST day. */
export function reminderDue(nowMinutes: number, scheduled: string): boolean {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(scheduled);
  if (!match) return false;
  const target = Number(match[1]) * 60 + Number(match[2]);
  const late = nowMinutes - target;
  return late >= 0 && late <= REMINDER_GRACE_MINUTES;
}

export function configureWebPush(): boolean {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
  if (!publicKey || !privateKey) return false;
  webPush.setVapidDetails(process.env.VAPID_SUBJECT?.trim() || "mailto:you@example.com", publicKey, privateKey);
  return true;
}

const memoryClaims = new Set<string>();

async function claimToday(ymd: string): Promise<boolean> {
  try {
    return await claimReminderSend(REMINDER_KIND, ymd);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : error} Falling back to in-memory tracking.\n`);
    const key = `${REMINDER_KIND}:${ymd}`;
    if (memoryClaims.has(key)) return false;
    memoryClaims.add(key);
    return true;
  }
}

/** Allows today's reminder to fire again if the user changes their reminder time after it already ran. */
export async function resetCashReminderToday(now = new Date()): Promise<void> {
  const { ymd } = istClock(now);
  memoryClaims.delete(`${REMINDER_KIND}:${ymd}`);
  await clearReminderSend(REMINDER_KIND, ymd).catch(() => undefined);
}

/** Safe to call as often as every minute: sends at most once per IST day, at or after the chosen time. */
export async function runCashReminder({ force = false, now = new Date() }: { force?: boolean; now?: Date } = {}): Promise<CashReminderResult> {
  if (!configureWebPush()) {
    return {
      ok: false,
      status: 503,
      error: "Push notifications are not configured on the server yet. Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (see .env.example).",
    };
  }
  const state = await readLedger();
  if (!force && state.settings.cashReminderEnabled === false) {
    return { ok: true, skipped: true, reason: "disabled" };
  }
  const scheduled = state.settings.cashReminderTime ?? DEFAULT_REMINDER_TIME;
  const clock = istClock(now);
  if (!force && !reminderDue(clock.minutes, scheduled)) {
    return { ok: true, skipped: true, reason: "outside-scheduled-time", scheduled, nowIst: clock.hhmm };
  }
  const summary = cashWalletSummary(state.transactions, state.savingsStartingBalance?.asOfDate ?? null);
  if (summary.unaccountedPaise <= 0) return { ok: true, skipped: true, reason: "nothing-unaccounted" };
  if (hasLoggedCashSpendOn(state.transactions, indiaDateString(now.toISOString()))) {
    return { ok: true, skipped: true, reason: "cash-logged-today" };
  }
  const subscriptions = await listPushSubscriptions();
  if (subscriptions.length === 0) return { ok: true, skipped: true, reason: "no-subscribers" };
  if (!force && !(await claimToday(clock.ymd))) return { ok: true, skipped: true, reason: "already-sent-today" };

  const payload = JSON.stringify({
    title: "Any cash spends today?",
    body: `${displayPaise(summary.unaccountedPaise)} of withdrawn cash is still unaccounted.`,
    url: "/savings?add=cash",
  });
  let sent = 0;
  let removed = 0;
  for (const row of subscriptions) {
    try {
      await webPush.sendNotification(row.subscription as webPush.PushSubscription, payload);
      sent += 1;
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) {
        await deletePushSubscription(row.endpoint).catch(() => undefined);
        removed += 1;
      } else {
        process.stderr.write(`Push send failed: ${error instanceof Error ? error.message : error}\n`);
      }
    }
  }
  return { ok: true, sent, removed, unaccountedPaise: summary.unaccountedPaise };
}

/** In-process scheduler for the long-running Node server; serverless deployments use an external tick instead. */
export function startCashReminderScheduler(intervalMs = 60_000): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await runCashReminder();
      if (result.ok && !result.skipped) {
        process.stdout.write(`Cash reminder sent to ${result.sent} device(s).\n`);
      }
    } catch (error) {
      process.stderr.write(`Cash reminder check failed: ${error instanceof Error ? error.message : error}\n`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
