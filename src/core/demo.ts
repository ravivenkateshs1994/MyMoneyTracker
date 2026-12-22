import { accountingFlags } from "./accounting";
import { CategoryID } from "./category";
import { indiaDate } from "./calendar";
import type { PaymentMethod, Transaction, TransactionType } from "./types";

export const DEMO_ENABLED_BY_DEFAULT = false;

export const DEMO_IDS = [
  "00000000-0000-0000-0000-000000000101",
  "00000000-0000-0000-0000-000000000102",
  "00000000-0000-0000-0000-000000000103",
];

function sample(
  id: string,
  paise: number,
  type: TransactionType,
  category: string,
  method: PaymentMethod,
  merchant: string,
  date: string,
): Transaction {
  return {
    id,
    amountPaise: paise,
    currencyCode: "INR",
    merchant,
    categoryID: category,
    subcategory: null,
    paymentMethod: method,
    transactionType: type,
    transactionDate: date,
    createdAt: date,
    bankReferenceID: null,
    source: "manual",
    confidenceMilli: 1000,
    reviewStatus: "confirmed",
    linkedTransactionID: null,
    notes: "Demo row. Remove it by turning demo mode off.",
    recurringTransactionIdentifier: null,
    transferGroupingIdentifier: null,
    bankIdentifier: null,
    upiID: null,
    sourceAccountLast4: null,
    destinationAccountLast4: null,
    cardLast4: null,
    direction: type === "Income" ? "credit" : "debit",
    isUPILite: false,
    voidedByTransactionID: null,
    flags: accountingFlags(type, method, paise, category),
  };
}

export function demoTransactions(): Transaction[] {
  const day = indiaDate(2026, 12, 10) ?? new Date(0).toISOString();
  return [
    sample(DEMO_IDS[0], 25_000, "Expense", CategoryID.food, "UPI", "Swiggy", day),
    sample(DEMO_IDS[1], 8_000_000, "Income", CategoryID.income, "Bank Transfer", "Sample payroll", day),
    sample(DEMO_IDS[2], 500_000, "Investment", CategoryID.sip, "Bank Transfer", "Sample SIP", day),
  ];
}
