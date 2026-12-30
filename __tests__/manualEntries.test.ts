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
        categoryID: null,
        transactionType: "Income",
        paymentMethod: "Bank Transfer",
        transactionDate: testDate(2026, 12, 1),
        notes: null,
      }),
    );
    expect(income.transactionType).toBe("Income");
    expect(income.flags.countsAsIncome).toBe(true);
    expect(income.categoryID).toBeNull();
    const investment = confirmedOutcome(world.pipeline.ingestManual({ amountPaise: 25000, currencyCode: "INR", merchant: "Index fund", categoryID: null, transactionType: "Investment", paymentMethod: "Bank Transfer", transactionDate: testDate(2026, 12, 2), notes: null }));
    expect(investment.categoryID).toBeNull();
    expect(investment.flags.countsAsInvestment).toBe(true);
    const ownTransfer = confirmedOutcome(world.pipeline.ingestManual({ amountPaise: 10000, currencyCode: "INR", merchant: "Savings transfer", categoryID: null, transferSubtype: "ownAccount", transactionType: "Transfer", paymentMethod: "Bank Transfer", transactionDate: testDate(2026, 12, 3), notes: null }));
    expect(ownTransfer.categoryID).toBeNull();
    expect(ownTransfer.flags.isOwnAccountTransfer).toBe(true);
    expect(ownTransfer.flags.householdCashFlowPaise).toBe(0);
    expect(world.pipeline.ingestManual({ amountPaise: 1000, currencyCode: "INR", merchant: "Invalid", categoryID: CategoryID.food, transactionType: "Income", paymentMethod: "UPI", transactionDate: testDate(2026, 12, 4), notes: null }).kind).toBe("rejected");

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
