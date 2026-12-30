import { computeSalaryRunway } from "../src/core/planning";
import { emptyFlags, type Transaction } from "../src/core/types";

function makeTxn(overrides: Partial<Transaction>): Transaction {
  return {
    id: "t1",
    amountPaise: 100_000,
    currencyCode: "INR",
    merchant: "Swiggy",
    categoryID: "food",
    transferSubtype: null,
    subcategory: null,
    paymentMethod: "UPI",
    transactionType: "Expense",
    transactionDate: "2026-12-20T06:30:00.000Z",
    createdAt: "2026-12-20T06:30:00.000Z",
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

describe("computeSalaryRunway", () => {
  test("forecasts comfortable runway when balance covers bills and pace", () => {
    const txns = [
      makeTxn({
        id: "sal",
        merchant: "ACME SALARY",
        categoryID: "income",
        transactionType: "Income",
        amountPaise: 10_000_000,
        transactionDate: "2026-11-28T06:30:00.000Z",
        flags: { ...emptyFlags(), countsAsIncome: true },
      }),
      makeTxn({ id: "e1", amountPaise: 500_000, transactionDate: "2026-12-10T06:30:00.000Z" }),
    ];
    const r = computeSalaryRunway({
      availableBalancePaise: 5_000_000, // ₹50,000
      transactions: txns,
      asOfIso: "2026-12-25T08:00:00.000Z", // 25 Dec IST → 3 days to 28 Dec
      upcomingBillsPaise: 1_000_000, // ₹10,000
    });
    expect(r.nextSalaryDate).toBe("2026-12-28");
    expect(r.daysLeft).toBe(3);
    expect(r.status).toBe("comfortable");
    expect(r.projectedEndBalancePaise).toBeGreaterThan(3_000_000);
    expect(r.daysUntilZero).toBeNull();
  });

  test("flags shortfall when pace + bills exceed available balance", () => {
    const txns = [
      makeTxn({ id: "e1", amountPaise: 1_400_000, transactionDate: "2026-12-20T06:30:00.000Z" }), // ₹1,000/day over 14d
    ];
    const r = computeSalaryRunway({
      availableBalancePaise: 200_000, // ₹2,000
      transactions: txns,
      asOfIso: "2026-12-20T08:00:00.000Z", // 8 days to 28 Dec
      upcomingBillsPaise: 0,
      fallbackSalaryDay: 28,
    });
    expect(r.status).toBe("shortfall");
    expect(r.projectedEndBalancePaise).toBeLessThan(0);
    expect(r.daysUntilZero).toBe(2);
  });
});
