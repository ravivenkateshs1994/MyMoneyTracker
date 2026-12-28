import { CategoryID } from "../src/core/category";
import { dueRecurringDates } from "../src/core/recurring";
import { confirmedOutcome, TestWorld, testDate } from "./support";

describe("Manual entries", () => {
  test("UPI expense, income, edit, and delete stay on integer paise", () => {
    const world = new TestWorld();
    const expense = confirmedOutcome(
      world.pipeline.ingestManual({
        amountPaise: 12_050,
        currencyCode: "INR",
        merchant: "Metro",
        categoryID: CategoryID.transport,
        transactionType: "Expense",
        paymentMethod: "UPI",
        transactionDate: testDate(2026, 12, 21),
        notes: "Office trip",
        bankReferenceID: "435612345678",
      }),
    );
    expect(expense.amountPaise).toBe(12_050);
    expect(expense.paymentMethod).toBe("UPI");
    expect(expense.bankReferenceID).toBe("435612345678");
    expect(expense.flags.countsAsConsumptionExpense).toBe(true);
    expect(expense.flags.householdCashFlowPaise).toBe(-12_050);

    const income = confirmedOutcome(
      world.pipeline.ingestManual({
        amountPaise: 80_000_00,
        currencyCode: "INR",
        merchant: "Salary",
        categoryID: CategoryID.income,
        transactionType: "Income",
        paymentMethod: "Bank Transfer",
        transactionDate: testDate(2026, 12, 1),
        notes: null,
      }),
    );
    expect(income.transactionType).toBe("Income");
    expect(income.flags.countsAsIncome).toBe(true);

    const edited = world.pipeline.updateTransaction(expense.id, { amountPaise: 15_000, merchant: "Metro card" });
    expect(edited.amountPaise).toBe(15_000);
    expect(edited.merchant).toBe("Metro card");
    expect(edited.flags.householdCashFlowPaise).toBe(-15_000);

    world.pipeline.deleteTransaction(expense.id);
    expect(world.repository.transaction(expense.id)).toBeNull();
    expect(world.repository.transaction(income.id)?.amountPaise).toBe(80_000_00);
  });

  test("a due monthly rule lists the dates that should post", () => {
    const dates = dueRecurringDates(
      {
        id: "rule-1",
        amountPaise: 50_000,
        merchant: "Rent",
        categoryID: CategoryID.rent,
        transactionType: "Expense",
        paymentMethod: "Bank Transfer",
        notes: null,
        frequency: "monthly",
        nextDate: testDate(2026, 10, 5),
        active: true,
      },
      testDate(2026, 12, 21),
    );
    expect(dates).toHaveLength(3);
  });
});
