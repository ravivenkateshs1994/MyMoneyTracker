import { dayDistance } from "./calendar";
import { merchantKey } from "./merchant";
import { affectsTotals, type CashDirection, type Transaction } from "./types";

export function refundOriginal(
  amountPaise: number,
  merchant: string,
  date: string,
  existing: Transaction[],
): Transaction | null {
  return best(amountPaise, merchant, date, existing, 180, false);
}

export function reversalOriginal(
  amountPaise: number,
  merchant: string,
  date: string,
  existing: Transaction[],
): Transaction | null {
  return best(amountPaise, merchant, date, existing, 30, true);
}

export function transferCounterpart(
  amountPaise: number,
  direction: CashDirection | null,
  date: string,
  reference: string | null,
  sourceLast4: string | null,
  destinationLast4: string | null,
  existing: Transaction[],
): Transaction | null {
  const needle = reference?.trim().toUpperCase() ?? null;
  return (
    existing.find((txn) => {
      if (!affectsTotals(txn) || !txn.flags.isOwnAccountTransfer || txn.amountPaise !== amountPaise) return false;
      if (txn.direction === direction) return false;
      if (Math.abs(dayDistance(txn.transactionDate, date)) > 1) return false;
      if (needle && txn.bankReferenceID && txn.bankReferenceID.toUpperCase() === needle) return true;
      const swapped = txn.sourceAccountLast4 === destinationLast4 && txn.destinationAccountLast4 === sourceLast4;
      return swapped && sourceLast4 != null && destinationLast4 != null;
    }) ?? null
  );
}

function best(
  amountPaise: number,
  merchant: string,
  date: string,
  existing: Transaction[],
  maxDays: number,
  requireEqualAmount: boolean,
): Transaction | null {
  const key = merchantKey(merchant);
  if (key.length === 0 || key === "unknown") return null;
  const ranked: Array<{ txn: Transaction; score: number }> = [];
  for (const txn of existing) {
    if (!affectsTotals(txn) || !txn.flags.countsAsConsumptionExpense) continue;
    if (merchantKey(txn.merchant) !== key) continue;
    if (txn.transactionDate > date) continue;
    const distance = dayDistance(txn.transactionDate, date);
    if (distance < 0 || distance > maxDays) continue;
    if (requireEqualAmount) {
      if (txn.amountPaise !== amountPaise) continue;
      ranked.push({ txn, score: distance });
      continue;
    }
    if (txn.amountPaise < amountPaise) continue;
    const amountPenalty = txn.amountPaise === amountPaise ? 0 : 10_000;
    ranked.push({ txn, score: amountPenalty + distance });
  }
  ranked.sort((a, b) => a.score - b.score);
  if (ranked.length === 0) return null;
  if (ranked.length > 1 && ranked[1].score === ranked[0].score) return null;
  return ranked[0].txn;
}
