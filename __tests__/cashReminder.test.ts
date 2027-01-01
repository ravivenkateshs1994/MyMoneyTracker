import { buildDailySummaryNotification, buildPaymentAttentionNotification, istClock, REMINDER_GRACE_MINUTES, reminderDue } from "../server/cashReminder";
import { CategoryID } from "../src/core/category";
import { emptyFlags, type Transaction } from "../src/core/types";

function makeTxn(overrides: Partial<Transaction>): Transaction {
  return {
    id: "t1",
    amountPaise: 50_000,
    currencyCode: "INR",
    merchant: "Swiggy",
    categoryID: "food",
    transferSubtype: null,
    subcategory: null,
    paymentMethod: "UPI",
    transactionType: "Expense",
    transactionDate: "2026-12-25T07:00:00.000Z",
    createdAt: "2026-12-25T07:00:00.000Z",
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
    flags: { ...emptyFlags(), countsAsConsumptionExpense: true },
    ...overrides,
  };
}

describe("cash reminder schedule", () => {
  test("routes a payment with an unknown category to its edit view", () => {
    const notification = buildPaymentAttentionNotification(
      makeTxn({ id: "uncategorized-payment", categoryID: CategoryID.uncategorized }),
      [],
    );
    expect(notification?.url).toBe("/savings?review=uncategorized-payment");
    expect(notification?.body).toContain("category");
  });

  test("routes a payment with an unknown card to its edit view on Cards", () => {
    const notification = buildPaymentAttentionNotification(
      makeTxn({ id: "unmatched-card", paymentMethod: "Credit Card", cardLast4: "1234" }),
      [{ id: "known-card", name: "Card", last4: "4321", limitPaise: 100_000, billingDay: 1 }],
    );
    expect(notification?.url).toBe("/cards?review=unmatched-card");
    expect(notification?.body).toContain("card");
  });

  test("does not notify for identified cards and categories", () => {
    expect(
      buildPaymentAttentionNotification(
        makeTxn({ paymentMethod: "Credit Card", cardLast4: "4321" }),
        [{ id: "known-card", name: "Card", last4: "4321", limitPaise: 100_000, billingDay: 1 }],
      ),
    ).toBeNull();
  });

  test("istClock converts UTC to the IST date and minute", () => {
    expect(istClock(new Date("2026-12-24T15:37:00Z"))).toEqual({ ymd: "2026-12-24", minutes: 21 * 60 + 7, hhmm: "21:07" });
    expect(istClock(new Date("2026-12-24T19:00:00Z"))).toEqual({ ymd: "2026-12-25", minutes: 30, hhmm: "00:30" });
  });

  test("is due from the exact chosen minute through the grace window", () => {
    const target = 21 * 60 + 37;
    expect(reminderDue(target - 1, "21:37")).toBe(false);
    expect(reminderDue(target, "21:37")).toBe(true);
    expect(reminderDue(target + REMINDER_GRACE_MINUTES, "21:37")).toBe(true);
    expect(reminderDue(target + REMINDER_GRACE_MINUTES + 1, "21:37")).toBe(false);
  });

  test("does not wrap a late-night reminder into the next morning", () => {
    expect(reminderDue(23 * 60 + 59, "23:59")).toBe(true);
    expect(reminderDue(10, "23:59")).toBe(false);
  });

  test("rejects malformed times", () => {
    expect(reminderDue(600, "25:00")).toBe(false);
    expect(reminderDue(600, "10:5")).toBe(false);
  });

  test("summarizes today's purchases, income, and unaccounted cash", () => {
    const txns = [
      makeTxn({ id: "p1", amountPaise: 45_000 }),
      makeTxn({ id: "p2", amountPaise: 100_000 }),
      makeTxn({
        id: "refund",
        amountPaise: 75_000,
        transactionType: "Refund",
        direction: "credit",
        flags: { ...emptyFlags(), reducesConsumptionExpense: true },
      }),
      makeTxn({
        id: "inc",
        amountPaise: 500_000,
        transactionType: "Income",
        categoryID: "income",
        flags: { ...emptyFlags(), countsAsIncome: true },
      }),
      makeTxn({
        id: "atm",
        amountPaise: 200_000,
        transactionType: "Transfer",
        categoryID: "cash-withdrawal",
        flags: { ...emptyFlags(), isCashWithdrawal: true },
      }),
    ];
    const n = buildDailySummaryNotification(txns, null, "2026-12-25");
    expect(n.title).toBe("Your daily money summary");
    expect(n.spentPaise).toBe(145_000);
    expect(n.incomePaise).toBe(500_000);
    expect(n.unaccountedPaise).toBe(200_000);
    expect(n.body).toContain("Spent");
    expect(n.body).toContain("2 purchases");
    expect(n.body).toContain("Received");
    expect(n.body).toContain("cash unaccounted");
    expect(n.url).toBe("/");
  });

  test("sends a clean summary even with ₹0 unaccounted cash", () => {
    const n = buildDailySummaryNotification([], null, "2026-12-25");
    expect(n.title).toBe("Your daily money summary");
    expect(n.body).toBe("No purchases or income logged today");
    expect(n.url).toBe("/");
  });
});
