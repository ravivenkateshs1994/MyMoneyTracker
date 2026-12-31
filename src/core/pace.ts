import { addDays, indiaParts, salaryCycleContains, startOfIndiaDay, yearMonthContains } from "./calendar";
import type { SalaryCycle } from "./calendar";
import type { Transaction, YearMonth } from "./types";
import { affectsTotals } from "./types";

export interface MonthPace {
  spentPaise: number;
  budgetPaise: number | null;
  projectedPaise: number;
  dailyAllowancePaise: number | null;
  remainingDays: number;
  underBudgetPaise: number | null;
  cumulative: number[];
  daysInMonth: number;
  todayDay: number;
}

export function monthPace(
  transactions: Transaction[],
  month: YearMonth,
  todayIso: string,
  budgetPaise: number | null,
): MonthPace {
  const daysInMonth = new Date(Date.UTC(month.year, month.month, 0)).getUTCDate();
  const today = indiaParts(todayIso);
  const inMonth = today.year === month.year && today.month === month.month;
  const todayDay = inMonth ? today.day : daysInMonth;
  const cumulative = Array.from({ length: daysInMonth }, () => 0);
  const dailySpent = new Array<number>(daysInMonth).fill(0);
  const dailyRefunds = new Array<number>(daysInMonth).fill(0);
  let spentPaise = 0;
  let refunds = 0;
  for (const txn of transactions) {
    if (!affectsTotals(txn) || !yearMonthContains(month, txn.transactionDate)) continue;
    const txnDay = indiaParts(txn.transactionDate).day - 1;
    if (txnDay < 0 || txnDay >= daysInMonth) continue;
    if (txn.flags.countsAsConsumptionExpense) {
      dailySpent[txnDay] += txn.amountPaise;
      spentPaise += txn.amountPaise;
    }
    if (txn.flags.reducesConsumptionExpense) {
      dailyRefunds[txnDay] += txn.amountPaise;
      refunds += txn.amountPaise;
    }
  }
  let running = 0;
  for (let day = 0; day < daysInMonth; day += 1) {
    running += Math.max(0, dailySpent[day] - dailyRefunds[day]);
    cumulative[day] = running;
  }
  const netSpent = Math.max(0, spentPaise - refunds);
  const elapsed = Math.max(1, todayDay);
  const projectedPaise = Math.trunc((netSpent * daysInMonth) / elapsed);
  const remainingDays = Math.max(1, daysInMonth - todayDay + 1);
  const remainingBudget = budgetPaise == null ? null : budgetPaise - netSpent;
  const dailyAllowancePaise = remainingBudget == null ? null : Math.trunc(Math.max(0, remainingBudget) / remainingDays);
  return {
    spentPaise: netSpent,
    budgetPaise,
    projectedPaise,
    dailyAllowancePaise,
    remainingDays,
    underBudgetPaise: budgetPaise == null ? null : budgetPaise - projectedPaise,
    cumulative,
    daysInMonth,
    todayDay,
  };
}

export interface SalaryCyclePace {
  spentPaise: number;
  budgetPaise: number | null;
  projectedPaise: number;
  dailyAllowancePaise: number | null;
  remainingDays: number;
  underBudgetPaise: number | null;
  /** Cumulative net spend after each day of the cycle, index 0 = start day. */
  cumulative: number[];
  daysInCycle: number;
  /** 1-based day within the cycle for `todayIso`, clamped to the cycle. */
  todayOffset: number;
  elapsedDays: number;
}

export function salaryCyclePace(
  transactions: Transaction[],
  cycle: SalaryCycle,
  todayIso: string,
  budgetPaise: number | null,
): SalaryCyclePace {
  const cumulative = Array.from({ length: cycle.days }, () => 0);
  const dailySpent = new Array<number>(cycle.days).fill(0);
  const dailyRefunds = new Array<number>(cycle.days).fill(0);
  const cycleStartDay = startOfIndiaDay(cycle.startIso);
  let spentPaise = 0;
  let refundsPaise = 0;

  // Aggregate the cycle in one pass instead of rescanning every transaction
  // twice for every day. This keeps the result identical while reducing the
  // work from O(days × transactions) to O(days + transactions).
  for (const txn of transactions) {
    if (!affectsTotals(txn)) continue;
    const offset = Math.round((startOfIndiaDay(txn.transactionDate) - cycleStartDay) / 86_400_000);
    if (offset < 0 || offset >= cycle.days) continue;

    if (txn.flags.countsAsConsumptionExpense) {
      dailySpent[offset] += txn.amountPaise;
      spentPaise += txn.amountPaise;
    }
    if (txn.flags.reducesConsumptionExpense) {
      dailyRefunds[offset] += txn.amountPaise;
      refundsPaise += txn.amountPaise;
    }
  }

  let running = 0;
  for (let offset = 0; offset < cycle.days; offset += 1) {
    running += Math.max(0, dailySpent[offset] - dailyRefunds[offset]);
    cumulative[offset] = running;
  }
  const netSpent = spentPaise - refundsPaise;
  const net = Math.max(0, netSpent);
  const rawOffset = Math.round((startOfIndiaDay(todayIso) - startOfIndiaDay(cycle.startIso)) / 86_400_000) + 1;
  const todayOffset = Math.min(cycle.days, Math.max(1, rawOffset));
  const elapsed = rawOffset < 1 ? 1 : Math.min(cycle.days, Math.max(1, rawOffset));
  const projectedPaise = Math.trunc((net * cycle.days) / elapsed);
  const remainingDays = Math.max(1, cycle.days - todayOffset + 1);
  const remainingBudget = budgetPaise == null ? null : budgetPaise - net;
  const dailyAllowancePaise = remainingBudget == null ? null : Math.trunc(Math.max(0, remainingBudget) / remainingDays);
  return {
    spentPaise: net,
    budgetPaise,
    projectedPaise,
    dailyAllowancePaise,
    remainingDays,
    underBudgetPaise: budgetPaise == null ? null : budgetPaise - projectedPaise,
    cumulative,
    daysInCycle: cycle.days,
    todayOffset,
    elapsedDays: elapsed,
  };
}

export function spentOnDay(transactions: Transaction[], iso: string): number {
  const day = startOfIndiaDay(iso);
  const spent = transactions
    .filter((txn) => affectsTotals(txn) && txn.flags.countsAsConsumptionExpense && startOfIndiaDay(txn.transactionDate) === day)
    .reduce((sum, txn) => sum + txn.amountPaise, 0);
  const refunds = transactions
    .filter((txn) => affectsTotals(txn) && txn.flags.reducesConsumptionExpense && startOfIndiaDay(txn.transactionDate) === day)
    .reduce((sum, txn) => sum + txn.amountPaise, 0);
  return Math.max(0, spent - refunds);
}

export function weekDays(todayIso: string): string[] {
  const parts = indiaParts(todayIso);
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  const sunday = addDays(todayIso, -weekday);
  return Array.from({ length: 7 }, (_, index) => addDays(sunday, index));
}
