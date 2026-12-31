import webPush from "web-push";
import { indiaDateString, yearMonthContaining } from "../src/core/calendar";
import { budgetProgress } from "../src/core/planning";
import { CategoryID } from "../src/core/category";
import { displayPaise } from "../src/core/money";
import { cashWalletSummary, hasLoggedCashSpendOn } from "../src/core/planning";
import { affectsTotals, type CreditCardAccount, type Transaction } from "../src/core/types";
import { claimReminderSend, clearReminderSend, deletePushSubscription, listPushSubscriptions, readLedger } from "./db";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export const DEFAULT_REMINDER_TIME = "20:00";
/** How long after the chosen time a missed tick may still send today's reminder. */
export const REMINDER_GRACE_MINUTES = 60;
const REMINDER_KIND = "cash";

export type CashReminderResult =
  | { ok: true; skipped: true; reason: string; scheduled?: string; nowIst?: string }
  | { ok: true; skipped?: false; sent: number; removed: number; spentPaise: number; incomePaise: number; unaccountedPaise: number }
  | { ok: false; status: number; error: string };

export function buildDailySummaryNotification(
  transactions: Transaction[],
  startingBalanceAsOfDate: string | null,
  todayYmd: string,
): { title: string; body: string; url: string; spentPaise: number; incomePaise: number; unaccountedPaise: number } {
  let spentPaise = 0;
  let purchaseCount = 0;
  let incomePaise = 0;
  for (const txn of transactions) {
    if (!affectsTotals(txn)) continue;
    if (indiaDateString(txn.transactionDate) !== todayYmd) continue;
    if (txn.flags.countsAsConsumptionExpense) {
      spentPaise += Math.abs(txn.amountPaise);
      purchaseCount += 1;
    } else if (txn.flags.reducesConsumptionExpense) {
      spentPaise = Math.max(0, spentPaise - Math.abs(txn.amountPaise));
    }
    if (txn.flags.countsAsIncome || txn.transactionType === "Income") {
      incomePaise += Math.abs(txn.amountPaise);
    }
  }

  const cash = cashWalletSummary(transactions, startingBalanceAsOfDate);
  const needsCashNudge = cash.unaccountedPaise > 0 && !hasLoggedCashSpendOn(transactions, todayYmd);

  const parts: string[] = [];
  if (spentPaise > 0) {
    parts.push(`Spent ${displayPaise(spentPaise)} (${purchaseCount} ${purchaseCount === 1 ? "purchase" : "purchases"})`);
  }
  if (incomePaise > 0) {
    parts.push(`Received ${displayPaise(incomePaise)}`);
  }
  if (parts.length === 0) {
    parts.push("No purchases or income logged today");
  }
  if (needsCashNudge) {
    parts.push(`${displayPaise(cash.unaccountedPaise)} cash unaccounted`);
  }

  const onlyCashNudge = spentPaise === 0 && incomePaise === 0 && needsCashNudge;
  return {
    title: onlyCashNudge ? "Any cash spends today?" : "Your daily money summary",
    body: parts.join(" · "),
    url: onlyCashNudge ? "/savings?add=cash" : "/",
    spentPaise,
    incomePaise,
    unaccountedPaise: cash.unaccountedPaise,
  };
}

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

export function buildPaymentAttentionNotification(
  transaction: Transaction,
  cards: CreditCardAccount[],
): { title: string; body: string; url: string; tag: string } | null {
  const missingCard =
    transaction.paymentMethod === "Credit Card" &&
    transaction.categoryID !== CategoryID.creditCardPayment &&
    (!transaction.cardLast4 || !cards.some((card) => card.last4 === transaction.cardLast4));
  const missingCategory = transaction.categoryID === CategoryID.uncategorized;
  if (!missingCard && !missingCategory) return null;

  const issue = missingCard && missingCategory
    ? "the card and category"
    : missingCard
      ? "the card"
      : "the category";
  const section = missingCard ? "cards" : "savings";
  return {
    title: "Payment needs your attention",
    body: `Could not identify ${issue}. Tap to review this payment.`,
    url: `/${section}?review=${encodeURIComponent(transaction.id)}`,
    tag: `payment-review-${transaction.id}`,
  };
}

export async function sendPaymentAttentionNotification(
  transaction: Transaction,
  cards: CreditCardAccount[],
): Promise<void> {
  const notification = buildPaymentAttentionNotification(transaction, cards);
  if (!notification || !configureWebPush()) return;

  const payload = JSON.stringify(notification);
  const subscriptions = await listPushSubscriptions();
  for (const row of subscriptions) {
    try {
      await webPush.sendNotification(row.subscription as webPush.PushSubscription, payload);
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) {
        await deletePushSubscription(row.endpoint).catch(() => undefined);
      } else {
        process.stderr.write(`Push send failed: ${error instanceof Error ? error.message : error}\n`);
      }
    }
  }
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
  const subscriptions = await listPushSubscriptions();
  if (subscriptions.length === 0) return { ok: true, skipped: true, reason: "no-subscribers" };
  if (!force && !(await claimToday(clock.ymd))) return { ok: true, skipped: true, reason: "already-sent-today" };

  const summary = buildDailySummaryNotification(
    state.transactions,
    state.savingsStartingBalance?.asOfDate ?? null,
    indiaDateString(now.toISOString()),
  );
  const payload = JSON.stringify({
    title: summary.title,
    body: summary.body,
    url: summary.url,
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
  return {
    ok: true,
    sent,
    removed,
    spentPaise: summary.spentPaise,
    incomePaise: summary.incomePaise,
    unaccountedPaise: summary.unaccountedPaise,
  };
}

/** Sends each monthly budget threshold alert once, using the existing opt-in push subscriptions. */
export async function sendBudgetThresholdNotifications(now = new Date()): Promise<void> {
  if (!configureWebPush()) return;
  const state = await readLedger();
  if (state.settings.cashReminderEnabled === false) return;
  const month = yearMonthContaining(now.toISOString());
  const budget = state.budgets.find((item) => item.month.year === month.year && item.month.month === month.month);
  if (!budget) return;
  const progress = budgetProgress(state.transactions, budget);
  const subscriptions = await listPushSubscriptions();
  if (subscriptions.length === 0) return;
  const budgetPeriodKey = `${month.year}-${String(month.month).padStart(2, "0")}-01`;

  for (const item of progress) {
    if (item.limitPaise <= 0 || item.spentPaise < item.limitPaise * 0.8) continue;
    const exceeded = item.spentPaise > item.limitPaise;
    const threshold = exceeded ? 100 : 80;
    const scope = item.categoryID ?? "overall";
    const kind = `budget-${month.year}-${month.month}-${scope}-${threshold}`;
    if (!(await claimReminderSend(kind, budgetPeriodKey))) continue;
    const label = item.categoryID == null ? "Overall monthly budget" : `${item.name} budget`;
    const payload = JSON.stringify({
      title: exceeded ? "Budget limit exceeded" : "Budget nearly used",
      body: exceeded ? `${label} has been exceeded. Review your spending.` : `${label} is 80% used. Keep an eye on the remaining budget.`,
      url: "/plan/budget",
      tag: kind,
    });
    for (const row of subscriptions) {
      try {
        await webPush.sendNotification(row.subscription as webPush.PushSubscription, payload);
      } catch (error) {
        const status = (error as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) await deletePushSubscription(row.endpoint).catch(() => undefined);
        else process.stderr.write(`Budget push failed: ${error instanceof Error ? error.message : error}\\n`);
      }
    }
  }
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
