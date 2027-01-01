import {
  addSalaryCycles,
  normalizeSalaryDay,
  salaryCycleContains,
  salaryCycleContaining,
  salaryCycleLabel,
} from "../src/core/calendar";
import { emptyLedger } from "../src/core/ledger";
import { salaryCyclePace } from "../src/core/pace";
import { buildSalaryCycleHistory, summarizeSalaryCycle } from "../src/core/planning";
import { CategoryID } from "../src/core/category";
import { LedgerSession } from "../src/client/session";
import { makeTransaction, testDate } from "./support";

describe("salary cycle (starts on the 28th)", () => {
  test("boundaries: 27th belongs to the previous cycle, 28th opens the next", () => {
    const before = salaryCycleContaining(testDate(2026, 11, 27));
    expect(before.startDate).toBe("2026-10-28");
    expect(before.endDate).toBe("2026-11-27");

    const onSalaryDay = salaryCycleContaining(testDate(2026, 11, 28));
    expect(onSalaryDay.startDate).toBe("2026-11-28");
    expect(onSalaryDay.endDate).toBe("2026-12-27");
    expect(onSalaryDay.days).toBe(30);
    expect(salaryCycleLabel(onSalaryDay)).toBe("28 Nov – 27 Dec 2026");

    expect(salaryCycleContaining(testDate(2026, 12, 27)).startDate).toBe("2026-11-28");

    const acrossYear = salaryCycleContaining(testDate(2026, 12, 28));
    expect(acrossYear.startDate).toBe("2026-12-28");
    expect(acrossYear.endDate).toBe("2027-01-27");
    expect(acrossYear.days).toBe(31);
    expect(salaryCycleLabel(acrossYear)).toBe("28 Dec 2026 – 27 Jan 2027");
    expect(salaryCycleContaining(testDate(2027, 1, 27)).startDate).toBe("2026-12-28");
    expect(salaryCycleContaining(testDate(2027, 1, 28)).startDate).toBe("2027-01-28");
  });

  test("contains, offsets, and a custom salary day", () => {
    const cycle = salaryCycleContaining(testDate(2026, 12, 10));
    expect(salaryCycleContains(cycle, testDate(2026, 11, 28))).toBe(true);
    expect(salaryCycleContains(cycle, testDate(2026, 12, 27))).toBe(true);
    expect(salaryCycleContains(cycle, testDate(2026, 11, 27))).toBe(false);
    expect(salaryCycleContains(cycle, testDate(2026, 12, 28))).toBe(false);
    expect(addSalaryCycles(cycle, 1)?.startDate).toBe("2026-12-28");
    expect(addSalaryCycles(cycle, -1)?.startDate).toBe("2026-10-28");
    expect(addSalaryCycles(cycle, 2)?.startDate).toBe("2027-01-28");

    expect(normalizeSalaryDay(28)).toBe(28);
    expect(normalizeSalaryDay(15)).toBe(15);
    expect(normalizeSalaryDay(31)).toBe(28);
    expect(normalizeSalaryDay(undefined)).toBe(28);
    const firstOfMonth = salaryCycleContaining(testDate(2026, 12, 10), 1);
    expect(firstOfMonth.startDate).toBe("2026-12-01");
    expect(firstOfMonth.endDate).toBe("2026-12-31");
    expect(firstOfMonth.days).toBe(31);
  });

  test("figures count only the cycle, and closing = opening + bank movement", () => {
    const cycle = salaryCycleContaining(testDate(2026, 12, 10));
    const rows = [
      makeTransaction({ paise: 100_000, type: "Income", category: CategoryID.income, method: "Bank Transfer", date: testDate(2026, 11, 28) }),
      makeTransaction({ paise: 40_000, type: "Expense", category: CategoryID.food, date: testDate(2026, 12, 27) }),
      makeTransaction({ paise: 99_000, type: "Expense", category: CategoryID.food, date: testDate(2026, 11, 27) }),
      makeTransaction({ paise: 88_000, type: "Income", category: CategoryID.income, method: "Bank Transfer", date: testDate(2026, 12, 28) }),
    ];
    const figures = summarizeSalaryCycle(rows, cycle, "INR", 50_000);
    expect(figures.incomePaise).toBe(100_000);
    expect(figures.consumptionExpensePaise).toBe(40_000);
    expect(figures.bankCashFlowPaise).toBe(60_000);
    expect(figures.openingBalancePaise).toBe(50_000);
    expect(figures.closingBalancePaise).toBe(110_000);
    expect(figures.availableBalancePaise).toBe(110_000);
    expect(figures.periodStart).toBe("2026-11-28");
    expect(figures.periodEnd).toBe("2026-12-27");
    expect(summarizeSalaryCycle(rows, cycle).closingBalancePaise).toBeNull();

    const pace = salaryCyclePace(rows, cycle, testDate(2026, 12, 10), null);
    // 10 Dec is day 13 of 28 Nov – 27 Dec (3 days of Nov + 10 of Dec).
    expect(pace.todayOffset).toBe(13);
    expect(pace.daysInCycle).toBe(30);
    expect(pace.spentPaise).toBe(40_000);

    // Refunds remain separate credits and never reduce cumulative purchase spend;
    // out-of-cycle rows must not contribute to either the daily series or total.
    const refundRows = [
      makeTransaction({ paise: 12_000, type: "Expense", category: CategoryID.food, date: testDate(2026, 11, 28) }),
      makeTransaction({ paise: 2_000, type: "Refund", category: CategoryID.food, date: testDate(2026, 11, 28) }),
      makeTransaction({ paise: 7_000, type: "Expense", category: CategoryID.food, date: testDate(2026, 11, 27) }),
      makeTransaction({ paise: 3_000, type: "Expense", category: CategoryID.food, date: testDate(2026, 12, 27) }),
    ];
    const refundPace = salaryCyclePace(refundRows, cycle, testDate(2026, 12, 10), null);
    expect(refundPace.spentPaise).toBe(15_000);
    expect(refundPace.cumulative[0]).toBe(12_000);
    expect(refundPace.cumulative[refundPace.daysInCycle - 1]).toBe(15_000);
  });

  test("current auto-detected cycle label ends on the tentative next salary date", () => {
    const salary = makeTransaction({
      paise: 100_000,
      type: "Income",
      category: CategoryID.income,
      method: "Bank Transfer",
      merchant: "ACME SALARY",
      date: testDate(2026, 12, 28),
    });

    const [current] = buildSalaryCycleHistory([salary], testDate(2026, 12, 28), 28);

    expect(current.label).toBe("28 Dec 2026 – 28 Jan 2027");
    expect(current.endDate).toBe("2026-12-28");
  });

  test("starting balance and SB balance available only count transactions on or after the starting date", () => {
    const state = emptyLedger(testDate(2026, 12, 28));
    state.transactions = [
      makeTransaction({ paise: 99_000, type: "Expense", category: CategoryID.food, date: testDate(2026, 12, 27) }),
      makeTransaction({ paise: 100_000, type: "Income", category: CategoryID.income, method: "Bank Transfer", date: testDate(2026, 12, 28) }),
      makeTransaction({ paise: 40_000, type: "Expense", category: CategoryID.food, date: testDate(2026, 12, 29) }),
      makeTransaction({ paise: 15_000, type: "Expense", category: CategoryID.shopping, method: "Credit Card", date: testDate(2026, 12, 29) }),
    ];
    const session = new LedgerSession(state);
    expect(session.savingsBalanceAvailable()).toBeNull();

    session.setSavingsStartingBalance("2026-12-28", 50_000);
    const bal = session.savingsBalanceAvailable();
    expect(bal).toEqual({
      asOfDate: "2026-12-28",
      startingBalancePaise: 50_000,
      movementPaise: 60_000,
      availablePaise: 110_000,
    });

    session.setSavingsStartingBalance(null, null);
    expect(session.savingsBalanceAvailable()).toBeNull();
  });
});
