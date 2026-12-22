import { addDays, indiaDate, indiaParts, startOfIndiaDay, yearMonthContains } from "./calendar";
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
  let running = 0;
  for (let day = 1; day <= daysInMonth; day += 1) {
    const iso = indiaDate(month.year, month.month, day);
    if (!iso) continue;
    const spent = transactions
      .filter((txn) => affectsTotals(txn) && txn.flags.countsAsConsumptionExpense && startOfIndiaDay(txn.transactionDate) === startOfIndiaDay(iso))
      .reduce((sum, txn) => sum + txn.amountPaise, 0);
    const refunds = transactions
      .filter((txn) => affectsTotals(txn) && txn.flags.reducesConsumptionExpense && startOfIndiaDay(txn.transactionDate) === startOfIndiaDay(iso))
      .reduce((sum, txn) => sum + txn.amountPaise, 0);
    running += Math.max(0, spent - refunds);
    cumulative[day - 1] = running;
  }
  const spentPaise = transactions
    .filter((txn) => affectsTotals(txn) && yearMonthContains(month, txn.transactionDate) && txn.flags.countsAsConsumptionExpense)
    .reduce((sum, txn) => sum + txn.amountPaise, 0);
  const refunds = transactions
    .filter((txn) => affectsTotals(txn) && yearMonthContains(month, txn.transactionDate) && txn.flags.reducesConsumptionExpense)
    .reduce((sum, txn) => sum + txn.amountPaise, 0);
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
  const mondayOffset = (weekday + 6) % 7;
  const monday = addDays(todayIso, -mondayOffset);
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}
