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
    transferSubtype: null,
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

  test("updates the merchant payee and recognized payee category for an exact match", () => {
    const existing = makeTxn({
      merchant: "SWIG",
      categoryID: CategoryID.uncategorized,
      bankReferenceID: "435612345678",
    });
    const email = parseIngestText(
      "Transaction of INR 450.00 on Dec 25, 2026 at 01:15 PM. Transaction ID: 435612345678. Payee: Swiggy Instamart",
      categories,
    )!;
    const dup = findIngestDuplicate([existing], email);
    expect(dup?.id).toBe("txn-1");

    const enriched = enrichDuplicateTransaction(existing, email);
    expect(enriched).not.toBeNull();
    expect(enriched?.merchant).toBe("Swiggy Instamart");
    expect(enriched?.categoryID).toBe(CategoryID.groceries);
    expect(enriched?.amountPaise).toBe(existing.amountPaise);
    expect(enriched?.transactionDate).toBe(existing.transactionDate);
  });

  test("matches equivalent 12-hour and 24-hour times and updates only the payee", () => {
    const existing = makeTxn({
      amountPaise: 64500,
      merchant: "UPI Payment",
      categoryID: CategoryID.uncategorized,
      transactionDate: "2026-12-27T14:30:00.000Z",
      bankReferenceID: "435612345678",
    });
    const sms = parseIngestText(
      "Rs. 645.00 debited from A/c XX0440 on 27-12-2026 at 20:00:00 via UPI (UPI Ref No 435612345678).",
      categories,
    )!;
    const email = parseIngestText(
      "You have successfully made a UPI payment of ₹645. Date and Time: Dec 27, 2026, 08:00 PM. Transaction ID: 435612345678. Payee: SREE ANNAPOORNA SREE GOWRI SHANKAR HOTELS PRIVATE LIMITED",
      categories,
    )!;
    expect(sms.transactionDate).toBe(email.transactionDate);
    expect(findIngestDuplicate([existing], email)?.id).toBe(existing.id);
    const enriched = enrichDuplicateTransaction(existing, email);
    expect(enriched?.merchant).toBe("SREE ANNAPOORNA SREE GOWRI SHANKAR HOTELS PRIVATE LIMITED");
    expect(enriched?.categoryID).toBe(CategoryID.food);
    expect(enriched?.transactionDate).toBe(existing.transactionDate);
  });

  test("does not change any fields when an exact duplicate has no email Payee", () => {
    const existing = makeTxn({ merchant: "SWIG", bankReferenceID: "435612345678" });
    const sms = parseIngestText(
      "Rs.450.00 debited on 25-Dec-2026 13:15:00 at Swiggy (UPI Ref No 435612345678)",
      categories,
    )!;
    expect(enrichDuplicateTransaction(existing, sms)).toBeNull();
  });

  test("does not enrich merchant or category when the email Payee is not recognizable", () => {
    const existing = makeTxn({ categoryID: CategoryID.transport, bankReferenceID: "435612345678" });
    const email = parseIngestText(
      "UPI payment of INR 450.00 on Dec 25, 2026 at 01:15 PM. Transaction ID: 435612345678. Payee: Xyzq Merchant",
      categories,
    )!;
    const enriched = enrichDuplicateTransaction(existing, email);
    expect(enriched).toBeNull();
  });

  test("does not enrich when time does not match", () => {
    const existing = makeTxn({ transactionDate: "2026-12-25T07:45:00.000Z" }); // 13:15 IST
    const email = parseIngestText("Transaction of INR 450.00 on Dec 25, 2026 at 03:15 PM at Swiggy Instamart", categories)!;
    expect(findIngestDuplicate([existing], email)).toBeNull();
    expect(enrichDuplicateTransaction(existing, email)).toBeNull();
  });

  test("does not treat a close timestamp as duplicate", () => {
    const existing = makeTxn({
      transactionDate: "2026-12-25T07:45:00.000Z",
      bankReferenceID: "435612345678",
    }); // 13:15 IST
    const email = parseIngestText("Transaction of INR 450.00 on Dec 25, 2026 at 01:16 PM. Transaction ID: 435612345678. Payee: Swiggy Instamart", categories)!;
    expect(findIngestDuplicate([existing], email)).toBeNull();
  });

  test("compares fractional-second precision in timestamps", () => {
    const existing = makeTxn({ transactionDate: "2026-12-27T14:30:00.000Z" });
    const email = parseIngestText(
      "UPI payment INR 450.00 on Dec 27, 2026 at 08:00:00.125 PM.",
      categories,
    )!;
    expect(email.transactionDate).toBe("2026-12-27T14:30:00.125Z");
    expect(findIngestDuplicate([existing], email)).toBeNull();
  });

  test("ignores seconds when SMS UPI reference matches email transaction ID", () => {
    const sms = parseIngestText(
      "Rs.450.00 debited on 25-Dec-2026 13:15:42 at SWIG (UPI Ref No 435612345678)",
      categories,
    )!;
    const existing = makeTxn({
      transactionDate: sms.transactionDate,
      bankReferenceID: sms.referenceID,
      merchant: "SWIG",
    });
    const email = parseIngestText(
      "Transaction of INR 450.00 on Dec 25, 2026 at 01:15:03 PM. Transaction ID: 435612345678. Payee: Swiggy Instamart",
      categories,
    )!;

    expect(sms.referenceID).toBe("435612345678");
    expect(email.referenceID).toBe("435612345678");
    expect(sms.transactionDate).not.toBe(email.transactionDate);
    expect(findIngestDuplicate([existing], email)?.id).toBe(existing.id);
    expect(enrichDuplicateTransaction(existing, email)?.merchant).toBe("Swiggy Instamart");
  });

  test("matches ICICI SMS Ref. No. with email Transaction ID and extracts the payee", () => {
    const sms = parseIngestText(
      "ICICI Bank Savings Account XX440 is debited for Rs 645.00 on 27-Dec-26 at 20:40:00 for payment to SREE ANNAPOORNA from IMOBILE. UPI Ref. No.: 111592816650. Call 18002662 for dispute.",
      categories,
    )!;
    const email = parseIngestText(
      "Transaction of INR 645.00 on Dec 27, 2026 at 08:40 PM. Transaction ID: 111592816650. Payee: SREE ANNAPOORNA SREE GOWRI SHANKAR HOTELS PRIVATE LIMITED",
      categories,
    )!;
    const existing = makeTxn({
      amountPaise: sms.amountPaise,
      merchant: sms.merchant,
      categoryID: sms.categoryID,
      transactionDate: sms.transactionDate,
      bankReferenceID: sms.referenceID,
    });

    expect(sms.referenceID).toBe("111592816650");
    expect(sms.merchant).toBe("SREE ANNAPOORNA");
    const upiAppSms = parseIngestText(
      "ICICI Bank Savings Account XX440 is debited for Rs 645.00 on 27-Dec-26 at 20:40:00 for payment to SREE ANNAPOORNA from UPI app. UPI Ref. No.: 111592816650.",
      categories,
    )!;
    expect(upiAppSms.merchant).toBe("SREE ANNAPOORNA");
    expect(email.referenceID).toBe(sms.referenceID);
    expect(findIngestDuplicate([existing], email)?.id).toBe(existing.id);
    expect(enrichDuplicateTransaction(existing, email)).toMatchObject({
      merchant: "SREE ANNAPOORNA SREE GOWRI SHANKAR HOTELS PRIVATE LIMITED",
      categoryID: CategoryID.food,
    });
  });

  test("matches by amount, date, and reference when the SMS has no transaction time", () => {
    const sms = parseIngestText(
      "ICICI Bank Acct XX440 debited for Rs 162.00 on 03-Dec-26; THIRUNAVUKKARAS credited. UPI:633767443941.",
      categories,
      "2026-12-03T12:00:00.000Z",
    )!;
    const email = parseIngestText(
      "Transaction of INR 162.00 on Dec 3, 2026 at 02:10 PM. Transaction ID: 633767443941. Payee: THIRUNAVUKKARAS",
      categories,
    )!;
    const existing = makeTxn({
      amountPaise: sms.amountPaise,
      transactionDate: sms.transactionDate,
      bankReferenceID: sms.referenceID,
      notes: sms.notes,
    });

    expect(sms.transactionTimeKnown).toBe(false);
    expect(email.transactionTimeKnown).toBe(true);
    expect(findIngestDuplicate([existing], email)?.id).toBe(existing.id);
  });

  test("still requires an exact timestamp when references differ", () => {
    const existing = makeTxn({
      transactionDate: "2026-12-25T07:45:42.000Z",
      bankReferenceID: "435612345678",
    });
    const email = parseIngestText(
      "Transaction of INR 450.00 on Dec 25, 2026 at 01:15:03 PM. Transaction ID: 123456789012",
      categories,
    )!;

    expect(findIngestDuplicate([existing], email)).toBeNull();
    expect(enrichDuplicateTransaction(existing, email)).toBeNull();
  });

  test("rejects an exact timestamp match when both transaction references differ", () => {
    const existing = makeTxn({ bankReferenceID: "435612345678" });
    const email = parseIngestText(
      "Transaction of INR 450.00 on Dec 25, 2026 at 01:15 PM. Transaction ID: 123456789012",
      categories,
    )!;
    expect(findIngestDuplicate([existing], email)).toBeNull();
    expect(enrichDuplicateTransaction(existing, email)).toBeNull();
  });

  test("matches an exact timestamp when the email omits the SMS transaction reference", () => {
    const existing = makeTxn({ bankReferenceID: "435612345678" });
    const email = parseIngestText(
      "Transaction of INR 450.00 on Dec 25, 2026 at 01:15 PM. Payee: Swiggy Instamart",
      categories,
    )!;
    expect(findIngestDuplicate([existing], email)?.id).toBe(existing.id);
  });

  test("matches an exact timestamp when neither message has a transaction reference", () => {
    const existing = makeTxn({ bankReferenceID: null });
    const email = parseIngestText(
      "Transaction of INR 450.00 on Dec 25, 2026 at 01:15 PM. Payee: Swiggy Instamart",
      categories,
    )!;
    expect(findIngestDuplicate([existing], email)?.id).toBe(existing.id);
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
