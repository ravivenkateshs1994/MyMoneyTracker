import { emptyLedger, normalizeLedger } from "../src/core/ledger";
import { CategoryID } from "../src/core/category";
import { accountingFlags } from "../src/core/accounting";
import type { Transaction } from "../src/core/types";

function legacyTransaction(overrides: Partial<Transaction> = {}): Transaction {
  const base: Transaction = {
    id: "legacy-1",
    amountPaise: 25000,
    currencyCode: "INR",
    merchant: "Legacy transaction",
    categoryID: CategoryID.food,
    transferSubtype: null,
    subcategory: null,
    paymentMethod: "UPI",
    transactionType: "Expense",
    transactionDate: "2026-12-01T04:30:00.000Z",
    createdAt: "2026-12-01T04:30:00.000Z",
    bankReferenceID: null,
    source: "manual",
    confidenceMilli: 1000,
    reviewStatus: "confirmed",
    linkedTransactionID: null,
    notes: null,
    recurringTransactionIdentifier: null,
    transferGroupingIdentifier: null,
    bankIdentifier: null,
    upiID: null,
    sourceAccountLast4: null,
    destinationAccountLast4: null,
    cardLast4: null,
    direction: "debit",
    isUPILite: false,
    voidedByTransactionID: null,
    flags: accountingFlags("Expense", "UPI", 25000),
  };
  return { ...base, ...overrides };
}

describe("ledger transaction classification migration", () => {
  test("moves legacy income, investment and transfer categories into type/subtype", () => {
    const state = emptyLedger("2026-12-30T00:00:00.000Z") as ReturnType<typeof emptyLedger>;
    state.schemaVersion = 1;
    state.transactions = [
      legacyTransaction({ id: "income", transactionType: "Income", categoryID: CategoryID.income, direction: "credit" }),
      legacyTransaction({ id: "investment", transactionType: "Investment", categoryID: CategoryID.sip }),
      legacyTransaction({ id: "card-payment", transactionType: "Transfer", categoryID: CategoryID.creditCardPayment }),
      legacyTransaction({ id: "withdrawal", transactionType: "Transfer", categoryID: CategoryID.cashWithdrawal }),
      legacyTransaction({ id: "own-transfer", transactionType: "Transfer", categoryID: CategoryID.transfers }),
      legacyTransaction({ id: "expense", transactionType: "Expense", categoryID: CategoryID.food }),
    ];
    state.reviewItems = [{
      id: "review-card",
      transaction: legacyTransaction({ id: "card-payment", transactionType: "Transfer", categoryID: CategoryID.creditCardPayment }),
      reasons: ["legacy review"],
      createdAt: "2026-12-30T00:00:00.000Z",
    }];

    const migrated = normalizeLedger(state);
    const byID = new Map(migrated.transactions.map((txn) => [txn.id, txn]));
    expect(migrated.schemaVersion).toBe(2);
    expect(byID.get("income")?.categoryID).toBeNull();
    expect(byID.get("investment")?.categoryID).toBeNull();
    expect(byID.get("card-payment")?.categoryID).toBeNull();
    expect(byID.get("card-payment")?.transferSubtype).toBe("creditCardPayment");
    expect(byID.get("withdrawal")?.transferSubtype).toBe("cashWithdrawal");
    expect(byID.get("own-transfer")?.transferSubtype).toBe("ownAccount");
    expect(byID.get("expense")?.categoryID).toBe(CategoryID.food);
    expect(migrated.reviewItems[0].transaction).toBe(byID.get("card-payment"));
    expect(byID.get("card-payment")?.flags.isLiabilitySettlement).toBe(true);
    expect(byID.get("withdrawal")?.flags.isCashWithdrawal).toBe(true);
  });

  test("keeps an expense category and clears an invalid subtype on non-transfer rows", () => {
    const state = emptyLedger("2026-12-30T00:00:00.000Z");
    state.transactions = [legacyTransaction({ transactionType: "Refund", categoryID: CategoryID.food, transferSubtype: "cashWithdrawal" })];
    const migrated = normalizeLedger(state);
    expect(migrated.transactions[0].categoryID).toBeNull();
    expect(migrated.transactions[0].transferSubtype).toBeNull();
    expect(migrated.transactions[0].flags.reducesConsumptionExpense).toBe(true);
  });
});
