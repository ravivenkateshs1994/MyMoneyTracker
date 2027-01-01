import { CategoryID } from "../src/core/category";
import { weeklyWrap } from "../src/core/wrap";
import { makeTransaction, testDate } from "./support";

describe("weekly wrap", () => {
  test("uses the Home Sunday-to-Saturday week for current and previous-week analytics", () => {
    const transactions = [
      makeTransaction({
        paise: 1_000,
        type: "Expense",
        category: CategoryID.food,
        date: testDate(2026, 12, 27),
      }),
      makeTransaction({
        paise: 2_000,
        type: "Expense",
        category: CategoryID.transport,
        date: testDate(2027, 1, 2),
      }),
      makeTransaction({
        paise: 900,
        type: "Refund",
        category: CategoryID.food,
        date: testDate(2026, 12, 31),
      }),
      makeTransaction({
        paise: 5_000,
        type: "Income",
        category: CategoryID.income,
        date: testDate(2026, 12, 31),
      }),
      makeTransaction({
        paise: 3_000,
        type: "Expense",
        category: CategoryID.food,
        date: testDate(2026, 12, 26),
      }),
      makeTransaction({
        paise: 4_000,
        type: "Expense",
        category: CategoryID.food,
        date: testDate(2026, 12, 20),
      }),
      makeTransaction({
        paise: 10_000,
        type: "Expense",
        category: CategoryID.food,
        date: testDate(2026, 12, 19),
      }),
    ];

    const wrap = weeklyWrap(transactions, testDate(2026, 12, 30));

    expect(wrap.startIso).toBe(testDate(2026, 12, 27));
    expect(wrap.endIso).toBe(testDate(2027, 1, 2));
    expect(wrap.spentPaise).toBe(3_000);
    expect(wrap.incomePaise).toBe(5_000);
    expect(wrap.previousSpentPaise).toBe(7_000);
    expect(wrap.topCategoryName).toBe("Transport");
    expect(wrap.transactionCount).toBe(3);
  });
});
