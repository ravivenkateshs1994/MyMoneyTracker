import { accountingFlags } from "../src/core/accounting";
import { indiaDate, makeYearMonth } from "../src/core/calendar";
import { CategoryID } from "../src/core/category";
import { makeOwnAccount } from "../src/core/ownAccount";
import { IngestionPipeline } from "../src/core/pipeline";
import { summarizeMonth } from "../src/core/planning";
import {
  InMemoryMerchantCategoryStore,
  InMemoryOwnAccountRegistry,
  InMemoryReviewQueue,
  InMemoryTransactionRepository,
} from "../src/core/stores";
import type {
  IngestionOutcome,
  ManualEntry,
  PaymentMethod,
  ReviewStatus,
  Transaction,
  TransactionSource,
  TransactionType,
} from "../src/core/types";

export function testDate(year: number, month: number, day: number): string {
  const date = indiaDate(year, month, day);
  if (!date) throw new Error(`Invalid test date ${year}-${month}-${day}`);
  return date;
}

export class TestWorld {
  learning = new InMemoryMerchantCategoryStore();
  accounts: InMemoryOwnAccountRegistry;
  repository = new InMemoryTransactionRepository();
  reviews = new InMemoryReviewQueue();
  pipeline: IngestionPipeline;

  constructor(now = testDate(2026, 12, 21)) {
    const own = [
      makeOwnAccount({ label: "Salary", accountLast4: "1234", kind: "bank" }),
      makeOwnAccount({ label: "Savings", accountLast4: "5678", kind: "bank" }),
      makeOwnAccount({ label: "Self UPI", upiID: "me@oksbi", kind: "bank" }),
    ].filter((item): item is NonNullable<typeof item> => item != null);
    this.accounts = new InMemoryOwnAccountRegistry(own);
    this.pipeline = new IngestionPipeline({
      learning: this.learning,
      accounts: this.accounts,
      repository: this.repository,
      reviewQueue: this.reviews,
      now: () => now,
    });
  }

  add(entry: Partial<ManualEntry> & Pick<ManualEntry, "amountPaise" | "merchant" | "categoryID" | "transactionType">): IngestionOutcome {
    return this.pipeline.ingestManual({
      currencyCode: "INR",
      paymentMethod: "UPI",
      transactionDate: testDate(2026, 12, 21),
      notes: null,
      ...entry,
    });
  }

  confirmedCount(): number {
    return this.repository.all().filter((txn) => txn.reviewStatus === "confirmed").length;
  }
}

export function confirmedOutcome(outcome: IngestionOutcome): Transaction {
  if (outcome.kind !== "confirmed") {
    throw new Error(`Expected a confirmed transaction, got ${outcome.kind === "rejected" ? outcome.reason : outcome.kind}`);
  }
  return outcome.transaction;
}

export function reviewOutcome(outcome: IngestionOutcome) {
  if (outcome.kind !== "needsReview") {
    throw new Error(`Expected review, got ${outcome.kind}`);
  }
  return outcome.item;
}

export function makeTransaction(input: {
  paise: number;
  type: TransactionType;
  category: string;
  method?: PaymentMethod;
  merchant?: string;
  date: string;
  status?: ReviewStatus;
  voidedBy?: string | null;
  source?: TransactionSource;
}): Transaction {
  const method = input.method ?? "UPI";
  const merchant = input.merchant ?? "Shop";
  return {
    id: crypto.randomUUID(),
    amountPaise: input.paise,
    currencyCode: "INR",
    merchant,
    categoryID: input.type === "Expense" ? input.category : null,
    transferSubtype: input.type === "Transfer" ? (input.category === CategoryID.creditCardPayment ? "creditCardPayment" : input.category === CategoryID.cashWithdrawal ? "cashWithdrawal" : "ownAccount") : null,
    subcategory: null,
    paymentMethod: method,
    transactionType: input.type,
    transactionDate: input.date,
    createdAt: input.date,
    bankReferenceID: null,
    source: input.source ?? "manual",
    confidenceMilli: 1000,
    reviewStatus: input.status ?? "confirmed",
    linkedTransactionID: null,
    notes: null,
    recurringTransactionIdentifier: null,
    transferGroupingIdentifier: null,
    bankIdentifier: null,
    upiID: null,
    sourceAccountLast4: null,
    destinationAccountLast4: null,
    cardLast4: null,
    direction: input.type === "Income" || input.type === "Refund" ? "credit" : "debit",
    isUPILite: false,
    voidedByTransactionID: input.voidedBy ?? null,
    flags: accountingFlags(input.type, method, input.paise, input.type === "Transfer" ? (input.category === CategoryID.creditCardPayment ? "creditCardPayment" : input.category === CategoryID.cashWithdrawal ? "cashWithdrawal" : "ownAccount") : null),
  };
}

export function decemberFigures(transactions: Transaction[], balance: number | null = null) {
  const month = makeYearMonth(2026, 12);
  if (!month) throw new Error("bad month");
  return summarizeMonth(transactions, month, "INR", balance);
}

export { CategoryID };
