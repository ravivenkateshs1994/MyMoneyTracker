import { startOfIndiaDay } from "../src/core/calendar";
import type { Transaction } from "../src/core/types";
import type { ParsedIngestPayment } from "./smsParser";

function normalizedReference(reference: string | null | undefined): string | null {
  const value = reference?.trim().toUpperCase();
  return value || null;
}

function timestampsMatch(existingTs: number, parsedTs: number, referencesMatch: boolean): boolean {
  return existingTs === parsedTs || (
    referencesMatch &&
    Math.floor(existingTs / 60_000) === Math.floor(parsedTs / 60_000)
  );
}

export function findIngestDuplicate(transactions: Transaction[], parsed: ParsedIngestPayment): Transaction | null {
  const dayKey = startOfIndiaDay(parsed.transactionDate);
  const parsedTs = Date.parse(parsed.transactionDate);
  return (
    transactions.find((txn) => {
      if (txn.amountPaise !== parsed.amountPaise) return false;
      const sameDay = startOfIndiaDay(txn.transactionDate) === dayKey;
      if (!sameDay) return false;

      const existingTs = Date.parse(txn.transactionDate);
      if (
        !Number.isFinite(existingTs) ||
        !Number.isFinite(parsedTs)
      ) return false;
      const existingReference = normalizedReference(txn.bankReferenceID);
      const incomingReference = normalizedReference(parsed.referenceID);
      if (existingReference && incomingReference && existingReference !== incomingReference) return false;
      if (!timestampsMatch(existingTs, parsedTs, existingReference != null && existingReference === incomingReference)) return false;

      return true;
    }) ?? null
  );
}

/**
 * When an exact duplicate email includes a Payee, update only the transaction's
 * merchant display name with that payee.
 */
export function enrichDuplicateTransaction(existing: Transaction, parsed: ParsedIngestPayment): Transaction | null {
  if (existing.amountPaise !== parsed.amountPaise) return null;
  if (startOfIndiaDay(existing.transactionDate) !== startOfIndiaDay(parsed.transactionDate)) return null;

  const existingTs = Date.parse(existing.transactionDate);
  const parsedTs = Date.parse(parsed.transactionDate);
  if (!Number.isFinite(existingTs) || !Number.isFinite(parsedTs)) return null;
  const existingReference = normalizedReference(existing.bankReferenceID);
  const incomingReference = normalizedReference(parsed.referenceID);
  if (existingReference && incomingReference && existingReference !== incomingReference) return null;
  if (!timestampsMatch(existingTs, parsedTs, existingReference != null && existingReference === incomingReference)) return null;

  const incomingPayee = parsed.payee?.trim();
  if (!incomingPayee || existing.merchant === incomingPayee) return null;

  return {
    ...existing,
    merchant: incomingPayee,
    ...(parsed.payeeCategoryID ? { categoryID: parsed.payeeCategoryID } : {}),
  };
}
