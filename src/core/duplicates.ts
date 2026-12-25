import { dayDistance } from "./calendar";
import { merchantKey } from "./merchant";
import type { Transaction } from "./types";

export interface DuplicateMatch {
  existingID: string;
  kind: "reference" | "fingerprint" | "creditCardSettlement";
  shouldCopyReference: boolean;
}

export interface ReferenceConflict {
  existingID: string;
}

function normalized(reference: string | null): string | null {
  if (reference == null) return null;
  const value = reference.trim().toUpperCase();
  return value.length === 0 ? null : value;
}

function sameDay(lhs: string, rhs: string): boolean {
  return dayDistance(lhs, rhs) === 0;
}

function sameDayAndMinute(lhs: string, rhs: string): boolean {
  return sameDay(lhs, rhs) && Math.floor(Date.parse(lhs) / 60_000) === Math.floor(Date.parse(rhs) / 60_000);
}

function sameOrAdjacentDay(lhs: string, rhs: string): boolean {
  return Math.abs(dayDistance(lhs, rhs)) <= 1;
}

function otherNeedsReference(existing: Transaction, candidate: Transaction): boolean {
  return normalized(existing.bankReferenceID) == null && normalized(candidate.bankReferenceID) != null;
}

export function findDuplicate(candidate: Transaction, existing: Transaction[]): DuplicateMatch | null {
  const reference = normalized(candidate.bankReferenceID);
  if (reference) {
    const match = existing.find(
      (other) =>
        other.id !== candidate.id &&
        other.currencyCode === candidate.currencyCode &&
        other.amountPaise === candidate.amountPaise &&
        normalized(other.bankReferenceID) === reference &&
        other.direction === candidate.direction,
    );
    if (match) return { existingID: match.id, kind: "reference", shouldCopyReference: false };
  }

  if (candidate.flags.isLiabilitySettlement) {
    const match = existing.find(
      (other) =>
        other.id !== candidate.id &&
        other.flags.isLiabilitySettlement &&
        other.currencyCode === candidate.currencyCode &&
        other.amountPaise === candidate.amountPaise &&
        sameOrAdjacentDay(candidate.transactionDate, other.transactionDate),
    );
    if (match) {
      return {
        existingID: match.id,
        kind: "creditCardSettlement",
        shouldCopyReference: otherNeedsReference(match, candidate),
      };
    }
  }

  const candidateKey = merchantKey(candidate.merchant);
  if (candidateKey.length === 0 || candidateKey === "unknown") return null;

  const match = existing.find((other) => {
    if (other.id === candidate.id) return false;
    if (other.currencyCode !== candidate.currencyCode) return false;
    if (other.amountPaise !== candidate.amountPaise) return false;
    if (other.paymentMethod !== candidate.paymentMethod) return false;
    if (other.direction !== candidate.direction) return false;
    if (merchantKey(other.merchant) !== candidateKey) return false;
    if (!sameDayAndMinute(candidate.transactionDate, other.transactionDate)) return false;
    const left = normalized(candidate.bankReferenceID);
    const right = normalized(other.bankReferenceID);
    if (left && right && left !== right) return false;
    return true;
  });
  if (!match) return null;
  return {
    existingID: match.id,
    kind: "fingerprint",
    shouldCopyReference: otherNeedsReference(match, candidate),
  };
}

export function findReferenceConflict(candidate: Transaction, existing: Transaction[]): ReferenceConflict | null {
  const reference = normalized(candidate.bankReferenceID);
  if (!reference) return null;
  const match = existing.find(
    (other) =>
      other.id !== candidate.id &&
      normalized(other.bankReferenceID) === reference &&
      other.direction === candidate.direction &&
      other.amountPaise !== candidate.amountPaise,
  );
  return match ? { existingID: match.id } : null;
}
