import { makeYearMonth } from "../src/core/calendar";
import { CategoryID } from "../src/core/category";
import { cashFlowPoints, summarizeMonth } from "../src/core/planning";
import { makeTransaction, testDate } from "./support";

describe("Insights cash-flow trend aggregation", () => {
  test("matches monthly figures while aggregating requested months in one pass", () => {
    const rows = [
      makeTransaction({ paise: 120_000, type: "Income", category: CategoryID.income, date: testDate(2026, 10, 1) }),
      makeTransaction({ paise: 45_000, type: "Expense", category: CategoryID.food, date: testDate(2026, 10, 5) }),
      makeTransaction({ paise: 5_000, type: "Refund", category: CategoryID.food, date: testDate(2026, 10, 8) }),
      makeTransaction({ paise: 80_000, type: "Income", category: CategoryID.income, date: testDate(2026, 11, 1) }),
      makeTransaction({ paise: 30_000, type: "Expense", category: CategoryID.shopping, date: testDate(2026, 11, 4) }),
      makeTransaction({ paise: 90_000, type: "Expense", category: CategoryID.travel, date: testDate(2026, 12, 2), status: "pendingReview" }),
      makeTransaction({ paise: 70_000, type: "Expense", category: CategoryID.travel, date: testDate(2026, 12, 3), voidedBy: crypto.randomUUID() }),
    ];
    const months = [makeYearMonth(2026, 10)!, makeYearMonth(2026, 11)!, makeYearMonth(2026, 12)!];

    expect(cashFlowPoints(rows, months)).toEqual(months.map((month) => {
      const figures = summarizeMonth(rows, month);
      return {
        month,
        incomePaise: figures.incomePaise,
        expensePaise: figures.consumptionExpensePaise,
      };
    }));
    expect(cashFlowPoints(rows, [months[0], months[0]])).toEqual([
      { month: months[0], incomePaise: 120_000, expensePaise: 45_000 },
      { month: months[0], incomePaise: 120_000, expensePaise: 45_000 },
    ]);
  });
});
