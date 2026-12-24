import { CategoryID } from "../src/core/category";
import { cashWalletSummary, hasLoggedCashSpendOn } from "../src/core/planning";
import { makeTransaction, testDate } from "./support";

const atmWithdrawal = (paise: number, date: string) =>
  makeTransaction({ paise, type: "Transfer", category: CategoryID.cashWithdrawal, method: "Debit Card", merchant: "ATM withdrawal", date });

const cashSpend = (paise: number, date: string) =>
  makeTransaction({ paise, type: "Expense", category: CategoryID.food, method: "Cash", merchant: "Chai stall", date });

describe("cashWalletSummary", () => {
  test("unaccounted = withdrawals − logged cash spends, with pct", () => {
    const rows = [
      atmWithdrawal(1_000_000, testDate(2026, 12, 20)), // ₹10,000
      cashSpend(180_000, testDate(2026, 12, 21)), // ₹1,800
      makeTransaction({ paise: 500_000, type: "Expense", category: CategoryID.food, method: "UPI", merchant: "Swiggy", date: testDate(2026, 12, 21) }),
    ];
    const summary = cashWalletSummary(rows);
    expect(summary.cashInPaise).toBe(1_000_000);
    expect(summary.loggedPaise).toBe(180_000);
    expect(summary.unaccountedPaise).toBe(820_000);
    expect(summary.loggedPct).toBe(18);
    expect(summary.hasCash).toBe(true);
  });

  test("cash received counts as cash in; never goes below zero", () => {
    const rows = [
      atmWithdrawal(100_000, testDate(2026, 12, 1)),
      cashSpend(250_000, testDate(2026, 12, 2)), // spent more cash than withdrawn (pre-tracking cash)
    ];
    const summary = cashWalletSummary(rows);
    expect(summary.unaccountedPaise).toBe(0);
    expect(summary.loggedPct).toBe(100);
  });

  test("cash income counts as cash in, not as a logged spend", () => {
    const rows = [
      makeTransaction({ paise: 200_000, type: "Income", category: CategoryID.income, method: "Cash", merchant: "Refund from friend", date: testDate(2026, 12, 5) }),
    ];
    const summary = cashWalletSummary(rows);
    expect(summary.cashInPaise).toBe(200_000);
    expect(summary.loggedPaise).toBe(0);
    expect(summary.unaccountedPaise).toBe(200_000);
  });

  test("start date window excludes earlier movements", () => {
    const rows = [
      atmWithdrawal(1_000_000, testDate(2026, 11, 1)),
      atmWithdrawal(500_000, testDate(2026, 12, 1)),
    ];
    expect(cashWalletSummary(rows, "2026-12-01").cashInPaise).toBe(500_000);
    expect(cashWalletSummary(rows).cashInPaise).toBe(1_500_000);
  });

  test("no cash activity → hasCash false", () => {
    const rows = [
      makeTransaction({ paise: 100_000, type: "Expense", category: CategoryID.food, method: "UPI", merchant: "Swiggy", date: testDate(2026, 12, 21) }),
    ];
    expect(cashWalletSummary(rows).hasCash).toBe(false);
    expect(cashWalletSummary([]).hasCash).toBe(false);
  });

  test("hasLoggedCashSpendOn matches the India date only", () => {
    const rows = [cashSpend(10_000, testDate(2026, 12, 24))];
    expect(hasLoggedCashSpendOn(rows, "2026-12-24")).toBe(true);
    expect(hasLoggedCashSpendOn(rows, "2026-12-23")).toBe(false);
  });
});
