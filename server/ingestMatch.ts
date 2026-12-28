import { startOfIndiaDay } from "../src/core/calendar";
import type { Transaction } from "../src/core/types";
import type { ParsedIngestPayment } from "./smsParser";

function normalizedReference(reference: string | null | undefined): string | null {
  const value = reference?.trim().toUpperCase();
  return value || null;
}

function matchesIngestDuplicate(existing: Transaction, parsed: ParsedIngestPayment): boolean {
  if (existing.amountPaise !== parsed.amountPaise) return false;
  if (startOfIndiaDay(existing.transactionDate) !== startOfIndiaDay(parsed.transactionDate)) return false;

  const existingTs = Date.parse(existing.transactionDate);
  const parsedTs = Date.parse(parsed.transactionDate);
  if (!Number.isFinite(existingTs) || !Number.isFinite(parsedTs)) return false;

  const existingReference = normalizedReference(existing.bankReferenceID);
  const incomingReference = normalizedReference(parsed.referenceID);
  if (!existingReference || existingReference !== incomingReference) return false;

  return Math.floor(existingTs / 60_000) === Math.floor(parsedTs / 60_000);
}

export function findIngestDuplicate(transactions: Transaction[], parsed: ParsedIngestPayment): Transaction | null {
  return transactions.find((txn) => matchesIngestDuplicate(txn, parsed)) ?? null;
}

/**
 * Enrich a duplicate only when the email payee has a defined merchant/category match.
 */
export function enrichDuplicateTransaction(existing: Transaction, parsed: ParsedIngestPayment): Transaction | null {
  if (!matchesIngestDuplicate(existing, parsed)) return null;

  const incomingPayee = parsed.payee?.trim();
  if (!incomingPayee || !parsed.payeeCategoryID) return null;
  if (existing.merchant === incomingPayee && existing.categoryID === parsed.payeeCategoryID) return null;

  return {
    ...existing,
    merchant: incomingPayee,
    categoryID: parsed.payeeCategoryID,
  };
}
