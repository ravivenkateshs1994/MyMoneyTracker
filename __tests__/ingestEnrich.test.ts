import { CategoryCatalog, CategoryID } from "../src/core/category";
import { emptyFlags, type Transaction } from "../src/core/types";
import { enrichDuplicateTransaction, findIngestDuplicate } from "../server/ingestMatch";
import { parseIngestText } from "../server/smsParser";

const categories = CategoryCatalog.standard().categories;

function makeTxn(overrides: Partial<Transaction>): Transaction {
  return {
    id: "txn-1",
    amountPaise: 45000,
    currencyCode: "INR",
    merchant: "SWIG",
    categoryID: CategoryID.uncategorized,
    subcategory: null,
    transactionType: "Expense",
    paymentMethod: "UPI",
    cardLast4: null,
    transactionDate: "2026-12-25T07:45:00.000Z", // 13:15:00 IST
    source: "manual",
    bankReferenceID: null,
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
    direction: "debit",
    isUPILite: false,
    voidedByTransactionID: null,
    flags: emptyFlags(),
    createdAt: "2026-12-25T07:45:00.000Z",
    ...overrides,
  };
}

describe("SMS + email ingest enrichment", () => {
  test("extracts both date and time in IST from SMS and email", () => {
    const sms = parseIngestText("Rs.450.00 debited on 25-Dec-2026 13:15:00 at SWIG", categories);
    const email = parseIngestText("Transaction of INR 450.00 on Dec 25, 2026 at 01:15 PM at Swiggy Instamart", categories);
    expect(sms?.transactionDate).toBe("2026-12-25T07:45:00.000Z");
    expect(email?.transactionDate).toBe("2026-12-25T07:45:00.000Z");
    expect(email?.merchant).toBe("Swiggy Instamart");
  });

  test("updates merchant and category when email matches amount, date, and time with a fuller name", () => {
    const existing = makeTxn({ merchant: "SWIG", categoryID: CategoryID.uncategorized });
    const email = parseIngestText("Transaction of INR 450.00 on Dec 25, 2026 at 01:16 PM at Swiggy Instamart", categories)!;
    const dup = findIngestDuplicate([existing], email);
    expect(dup?.id).toBe("txn-1");

    const enriched = enrichDuplicateTransaction(existing, email);
    expect(enriched).not.toBeNull();
    expect(enriched?.merchant).toBe("Swiggy Instamart");
    expect(enriched?.categoryID).toBe(CategoryID.groceries);
  });

  test("does not enrich when time does not match", () => {
    const existing = makeTxn({ transactionDate: "2026-12-25T07:45:00.000Z" }); // 13:15 IST
    const email = parseIngestText("Transaction of INR 450.00 on Dec 25, 2026 at 03:15 PM at Swiggy Instamart", categories)!;
    expect(enrichDuplicateTransaction(existing, email)).toBeNull();
  });

  test("does not enrich when date or amount does not match", () => {
    const existing = makeTxn({});
    const diffDate = parseIngestText("Transaction of INR 450.00 on Dec 24, 2026 at 01:15 PM at Swiggy Instamart", categories)!;
    const diffAmount = parseIngestText("Transaction of INR 500.00 on Dec 25, 2026 at 01:15 PM at Swiggy Instamart", categories)!;
    expect(enrichDuplicateTransaction(existing, diffDate)).toBeNull();
    expect(enrichDuplicateTransaction(existing, diffAmount)).toBeNull();
  });

  test("does not overwrite when existing merchant name is already more complete", () => {
    const existing = makeTxn({ merchant: "Swiggy Instamart", categoryID: CategoryID.food });
    const shorter = parseIngestText("Rs.450.00 debited on 25-Dec-2026 13:15:00 at Swiggy", categories)!;
    expect(enrichDuplicateTransaction(existing, shorter)).toBeNull();
  });
});
