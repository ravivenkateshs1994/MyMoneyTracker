import { addDays, startOfIndiaDay } from "./calendar";
import { weekDays } from "./pace";
import { CategoryCatalog } from "./category";
import type { Transaction } from "./types";
import { affectsTotals } from "./types";

export interface WeeklyWrap {
  startIso: string;
  endIso: string;
  spentPaise: number;
  incomePaise: number;
  previousSpentPaise: number;
  topCategoryName: string | null;
  topCategoryPaise: number;
  transactionCount: number;
}

function inRange(iso: string, start: number, end: number): boolean {
  const day = startOfIndiaDay(iso);
  return day >= start && day <= end;
}

export function weeklyWrap(transactions: Transaction[], weekAnchorIso: string, catalog: CategoryCatalog = CategoryCatalog.standard()): WeeklyWrap {
  const startIso = weekDays(weekAnchorIso)[0];
  const start = startOfIndiaDay(startIso);
  const endIso = addDays(startIso, 6);
  const end = startOfIndiaDay(endIso);
  const previousEnd = start - 86_400_000;
  const previousStartIso = addDays(startIso, -7);
  const previousStart = startOfIndiaDay(previousStartIso);
  const current = transactions.filter((txn) => affectsTotals(txn) && inRange(txn.transactionDate, start, end));
  const previous = transactions.filter((txn) => affectsTotals(txn) && inRange(txn.transactionDate, previousStart, previousEnd));
  const spentPaise = current.filter((txn) => txn.flags.countsAsConsumptionExpense).reduce((sum, txn) => sum + txn.amountPaise, 0);
  const refunds = current.filter((txn) => txn.flags.reducesConsumptionExpense).reduce((sum, txn) => sum + txn.amountPaise, 0);
  const incomePaise = current.filter((txn) => txn.flags.countsAsIncome).reduce((sum, txn) => sum + txn.amountPaise, 0);
  const previousSpent = previous.filter((txn) => txn.flags.countsAsConsumptionExpense).reduce((sum, txn) => sum + txn.amountPaise, 0);
  const previousRefunds = previous.filter((txn) => txn.flags.reducesConsumptionExpense).reduce((sum, txn) => sum + txn.amountPaise, 0);
  const byCategory = new Map<string, number>();
  for (const txn of current.filter((item) => item.flags.countsAsConsumptionExpense && item.categoryID != null)) {
    byCategory.set(txn.categoryID!, (byCategory.get(txn.categoryID!) ?? 0) + txn.amountPaise);
  }
  let topCategoryName: string | null = null;
  let topCategoryPaise = 0;
  for (const [categoryID, paise] of byCategory) {
    if (paise > topCategoryPaise) {
      topCategoryPaise = paise;
      topCategoryName = catalog.name(categoryID);
    }
  }
  return {
    startIso,
    endIso,
    spentPaise: Math.max(0, spentPaise - refunds),
    incomePaise,
    previousSpentPaise: Math.max(0, previousSpent - previousRefunds),
    topCategoryName,
    topCategoryPaise,
    transactionCount: current.length,
  };
}

export function methodSpend(
  transactions: Transaction[],
  monthContains: (iso: string) => boolean,
): Array<{ method: string; paise: number }> {
  const sums = new Map<string, number>();
  for (const txn of transactions) {
    if (!affectsTotals(txn) || !txn.flags.countsAsConsumptionExpense || !monthContains(txn.transactionDate)) continue;
    sums.set(txn.paymentMethod, (sums.get(txn.paymentMethod) ?? 0) + txn.amountPaise);
  }
  return Array.from(sums.entries())
    .map(([method, paise]) => ({ method, paise }))
    .sort((a, b) => b.paise - a.paise);
}
