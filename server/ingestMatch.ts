import { dayDistance, startOfIndiaDay } from "../src/core/calendar";
import { CategoryID } from "../src/core/category";
import { merchantKey } from "../src/core/merchant";
import type { Transaction } from "../src/core/types";
import type { ParsedIngestPayment } from "./smsParser";

const GENERIC_MERCHANTS = new Set(["", "bank alert", "payment", "unknown"]);
/** Tolerance between SMS and email timestamps for the same transaction. */
export const ENRICH_TIME_WINDOW_MS = 5 * 60 * 1000;

function isGenericMerchant(name: string): boolean {
  return GENERIC_MERCHANTS.has(merchantKey(name));
}

function isSimilarName(existingName: string, incomingName: string): boolean {
  if (isGenericMerchant(existingName)) return true;
  const a = merchantKey(existingName);
  const b = merchantKey(incomingName);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 3 && b.includes(a)) return true;
  if (b.length >= 3 && a.includes(b)) return true;
  // Prefix match for truncated SMS names (e.g. "ZOMAT" vs "ZOMATO MEDIA")
  const minLen = Math.min(a.length, b.length);
  return minLen >= 4 && a.slice(0, minLen) === b.slice(0, minLen);
}

export function findIngestDuplicate(transactions: Transaction[], parsed: ParsedIngestPayment): Transaction | null {
  const dayKey = startOfIndiaDay(parsed.transactionDate);
  const parsedKey = merchantKey(parsed.merchant);
  return (
    transactions.find((txn) => {
      if (txn.amountPaise !== parsed.amountPaise) return false;
      const sameDay = startOfIndiaDay(txn.transactionDate) === dayKey;
      const nearDay = Math.abs(dayDistance(txn.transactionDate, parsed.transactionDate)) <= 1;
      if (!nearDay) return false;
      const existingKey = merchantKey(txn.merchant);
      const merchantMatches =
        existingKey === parsedKey ||
        (existingKey.length >= 3 && parsedKey.includes(existingKey)) ||
        (parsedKey.length >= 3 && existingKey.includes(parsedKey));
      if (merchantMatches) return true;
      if (sameDay && parsed.cardLast4 && txn.cardLast4 === parsed.cardLast4) return true;
      if (sameDay && txn.source === "statement" && txn.paymentMethod === parsed.paymentMethod) return true;
      return false;
    }) ?? null
  );
}

/**
 * When a duplicate alert (e.g. bank email after SMS) matches on amount, date,
 * and time and carries a more complete merchant name, returns an updated copy
 * with the fuller name and its category. Returns null if no update is needed.
 */
export function enrichDuplicateTransaction(existing: Transaction, parsed: ParsedIngestPayment): Transaction | null {
  if (existing.amountPaise !== parsed.amountPaise) return null;
  if (startOfIndiaDay(existing.transactionDate) !== startOfIndiaDay(parsed.transactionDate)) return null;

  const existingTs = Date.parse(existing.transactionDate);
  const parsedTs = Date.parse(parsed.transactionDate);
  if (!Number.isFinite(existingTs) || !Number.isFinite(parsedTs)) return null;
  if (Math.abs(existingTs - parsedTs) > ENRICH_TIME_WINDOW_MS) return null;

  const incomingName = parsed.merchant.trim();
  const existingName = existing.merchant.trim();
  if (!incomingName || isGenericMerchant(incomingName)) return null;
  if (!isSimilarName(existingName, incomingName)) return null;

  const hasMoreCompleteName =
    isGenericMerchant(existingName) || incomingName.length > existingName.length;
  if (!hasMoreCompleteName) return null;

  const nextCategoryID =
    parsed.categoryID !== CategoryID.uncategorized ? parsed.categoryID : existing.categoryID;

  return {
    ...existing,
    merchant: incomingName,
    categoryID: nextCategoryID,
  };
}
