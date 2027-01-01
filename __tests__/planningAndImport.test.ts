import { makeYearMonth } from "../src/core/calendar";
import { CategoryID } from "../src/core/category";
import { commitCSV, exportTransactionsCSV, previewCSV, readyRowNumbers } from "../src/data/csv";
import {
  budgetProgress,
  carriedForwardBudget,
  categoryTotalsInDateRange,
  detectSubscriptions,
  generateInsights,
  goalProgress,
  projectCashFlow,
  recommendEmergencyFund,
} from "../src/core/planning";
import type { MonthlyBudget, MonthlyFigures } from "../src/core/types";
import { decemberFigures, makeTransaction, TestWorld, testDate } from "./support";

describe("Planning and import", () => {
  test("category totals use the inclusive date window and keep refunds separate", () => {
    const before = makeTransaction({ paise: 9_000, type: "Expense", category: CategoryID.food, date: testDate(2026, 11, 30) });
    const spend = makeTransaction({ paise: 5_000, type: "Expense", category: CategoryID.food, date: testDate(2026, 12, 1) });
    const refund = { ...makeTransaction({ paise: 1_000, type: "Refund", category: CategoryID.food, date: testDate(2026, 12, 2) }), linkedTransactionID: spend.id };
    const throughEnd = makeTransaction({ paise: 3_000, type: "Expense", category: CategoryID.shopping, date: testDate(2026, 12, 3) });
    const after = makeTransaction({ paise: 8_000, type: "Expense", category: CategoryID.food, date: testDate(2026, 12, 4) });

    expect(categoryTotalsInDateRange([before, spend, refund, throughEnd, after], "2026-12-01", "2026-12-03")).toEqual([
      { categoryID: CategoryID.food, name: "Food", paise: 5_000 },
      { categoryID: CategoryID.shopping, name: "Shopping", paise: 3_000 },
    ]);
  });

  test("carries the latest budget forward without changing historical months", () => {
    const january = makeYearMonth(2026, 1)!;
    const february = makeYearMonth(2026, 2)!;
    const march = makeYearMonth(2026, 3)!;
    const original: MonthlyBudget = {
      month: january,
      currencyCode: "INR",
      overallLimitPaise: 6_000_000,
      categories: [{ categoryID: CategoryID.food, limitPaise: 1_500_000 }],
    };
    const carried = carriedForwardBudget([original], february);
    expect(carried).toEqual({
      month: february,
      currencyCode: "INR",
      overallLimitPaise: 6_000_000,
      categories: [{ categoryID: CategoryID.food, limitPaise: 1_500_000 }],
    });
    expect(carriedForwardBudget([original, carried!], february)).toBeNull();
    const updated = { ...carried!, overallLimitPaise: 7_000_000 };
    expect(carriedForwardBudget([original, updated], march)?.overallLimitPaise).toBe(7_000_000);
    expect(original.overallLimitPaise).toBe(6_000_000);
    expect(carriedForwardBudget([], february)).toBeNull();
  });

  test("monthly figures, savings rate, and budget", () => {
    const income = makeTransaction({ paise: 100_000, type: "Income", category: CategoryID.income, method: "Bank Transfer", date: testDate(2026, 12, 1) });
    const expense = makeTransaction({ paise: 40_000, type: "Expense", category: CategoryID.food, date: testDate(2026, 12, 2) });
    const investment = makeTransaction({ paise: 10_000, type: "Investment", category: CategoryID.sip, method: "Bank Transfer", date: testDate(2026, 12, 3) });
    const pending = makeTransaction({ paise: 99_000, type: "Expense", category: CategoryID.shopping, date: testDate(2026, 12, 4), status: "pendingReview" });
    const voided = makeTransaction({ paise: 50_000, type: "Expense", category: CategoryID.travel, date: testDate(2026, 12, 5), voidedBy: crypto.randomUUID() });
    const card = makeTransaction({ paise: 20_000, type: "Expense", category: CategoryID.shopping, method: "Credit Card", date: testDate(2026, 12, 6) });
    const settlement = makeTransaction({ paise: 20_000, type: "Transfer", category: CategoryID.creditCardPayment, method: "Net Banking", date: testDate(2026, 12, 7) });
    const withdrawal = makeTransaction({ paise: 30_000, type: "Transfer", category: CategoryID.cashWithdrawal, method: "Debit Card", date: testDate(2026, 12, 8) });
    const refund = makeTransaction({ paise: 5_000, type: "Refund", category: CategoryID.food, date: testDate(2026, 12, 9) });
    const rows = [income, expense, investment, pending, voided, card, settlement, withdrawal, refund];
    const figures = decemberFigures(rows, 9_000);
    expect(figures.incomePaise).toBe(100_000);
    expect(figures.consumptionExpensePaise).toBe(60_000);
    expect(figures.investmentContributionPaise).toBe(10_000);
    expect(figures.netCashFlowPaise).toBe(30_000);
    expect(figures.savingsRateMilli).toBe(400);
    expect(figures.availableBalancePaise).toBe(9_000);
    expect(figures.bankCashFlowPaise).toBe(100_000 - 40_000 - 10_000 + 5_000 - 20_000 - 30_000);
    expect(decemberFigures(rows).availableBalancePaise).toBeNull();

    const month = makeYearMonth(2026, 12)!;
    const budget: MonthlyBudget = {
      month,
      currencyCode: "INR",
      overallLimitPaise: 100_000,
      categories: [
        { categoryID: CategoryID.food, limitPaise: 100_000 },
        { categoryID: CategoryID.shopping, limitPaise: 10_000 },
      ],
    };
    const progress = budgetProgress(rows, budget);
    expect(progress.find((item) => item.categoryID == null)?.warning).toBeNull();
    expect(progress.find((item) => item.categoryID === CategoryID.shopping)?.warning).toBe("exceeded");
    expect(progress.find((item) => item.categoryID === CategoryID.shopping)?.remainingPaise).toBe(-10_000);
    const food = budgetProgress([expense], { month, currencyCode: "INR", overallLimitPaise: null, categories: [{ categoryID: CategoryID.food, limitPaise: 40_000 }] });
    expect(food[0].warning).toBe("approaching");
  });

  test("goals, emergency, forecast, subscriptions, and insights", () => {
    const goal = {
      id: crypto.randomUUID(),
      kind: "Car" as const,
      name: "Car",
      targetPaise: 100_000,
      currentSavedPaise: 25_000,
      targetDate: testDate(2027, 6, 21),
      monthlyContributionPaise: 0,
    };
    const progress = goalProgress(goal, testDate(2026, 12, 21));
    expect(progress.progressMilli).toBe(250);
    expect(progress.remainingPaise).toBe(75_000);
    expect(progress.suggestedMonthlyContributionPaise).toBe(12_500);
    expect(progress.suggestionIsEstimate).toBe(true);
    expect(goalProgress({ ...goal, targetDate: null }, testDate(2026, 12, 21)).suggestedMonthlyContributionPaise).toBeNull();

    const months = [10, 11, 12].map((month) => makeYearMonth(2026, month)!);
    const rent = months.map((month) =>
      makeTransaction({
        paise: 2_000_000,
        type: "Expense",
        category: CategoryID.rent,
        method: "Bank Transfer",
        merchant: "Landlord",
        date: testDate(month.year, month.month, 5),
      }),
    );
    const emergency = recommendEmergencyFund(rent, months, 6, 4_000_000);
    expect(emergency.essentialMonthlyPaise).toBe(2_000_000);
    expect(emergency.recommendedPaise).toBe(12_000_000);
    expect(emergency.gapPaise).toBe(8_000_000);
    expect(emergency.progressMilli).toBe(333);
    expect(emergency.isEstimate).toBe(true);
    const empty = recommendEmergencyFund([], [], 6, 0);
    expect(empty.recommendedPaise).toBe(0);
    expect(empty.note).toContain("Not enough");

    const history: MonthlyFigures[] = [100, 200, 300].map((income) => ({
      month: makeYearMonth(2026, 1)!,
      currencyCode: "INR",
      incomePaise: income,
      consumptionExpensePaise: 40,
      investmentContributionPaise: 10,
      netCashFlowPaise: income - 50,
      savingsRateMilli: null,
      bankCashFlowPaise: 0,
      availableBalancePaise: null,
    }));
    const forecast = projectCashFlow(history, 2, makeYearMonth(2026, 4)!);
    expect(forecast.isProjection).toBe(true);
    expect(forecast.methodology).toContain("Projection");
    expect(forecast.months.map((item) => item.projectedIncomePaise)).toEqual([200, 200]);
    expect(forecast.months.map((item) => item.projectedNetCashFlowPaise)).toEqual([150, 150]);
    const none = projectCashFlow([], 3, makeYearMonth(2026, 4)!);
    expect(none.isProjection).toBe(true);
    expect(none.insufficientHistory).toBe(true);
    expect(none.months).toEqual([]);

    const charges = [
      makeTransaction({ paise: 64_900, type: "Expense", category: CategoryID.subscriptions, merchant: "Netflix", date: testDate(2026, 1, 5) }),
      makeTransaction({ paise: 64_900, type: "Expense", category: CategoryID.subscriptions, merchant: "Netflix", date: testDate(2026, 2, 5) }),
      makeTransaction({ paise: 64_900, type: "Expense", category: CategoryID.subscriptions, merchant: "Netflix", date: testDate(2026, 3, 5) }),
    ];
    const detected = detectSubscriptions(charges);
    expect(detected[0].frequency).toBe("monthly");
    expect(detected[0].annualisedCostPaise).toBe(778_800);
    expect(detected[0].nextEstimatedDate).toBe(testDate(2026, 4, 3));
    expect(detected[0].isEstimate).toBe(true);

    const rising = [
      makeTransaction({ paise: 10_000, type: "Expense", category: CategoryID.subscriptions, merchant: "Spotify", date: testDate(2026, 1, 5) }),
      makeTransaction({ paise: 10_000, type: "Expense", category: CategoryID.subscriptions, merchant: "Spotify", date: testDate(2026, 2, 5) }),
      makeTransaction({ paise: 11_400, type: "Expense", category: CategoryID.subscriptions, merchant: "Spotify", date: testDate(2026, 3, 5) }),
    ];
    const spotify = detectSubscriptions(rising);
    const current: MonthlyFigures = {
      month: makeYearMonth(2026, 3)!,
      currencyCode: "INR",
      incomePaise: 100_000,
      consumptionExpensePaise: 70_000,
      investmentContributionPaise: 0,
      netCashFlowPaise: 30_000,
      savingsRateMilli: 300,
      bankCashFlowPaise: 0,
      availableBalancePaise: null,
    };
    const previous: MonthlyFigures = {
      month: makeYearMonth(2026, 2)!,
      currencyCode: "INR",
      incomePaise: 100_000,
      consumptionExpensePaise: 40_000,
      investmentContributionPaise: 0,
      netCashFlowPaise: 60_000,
      savingsRateMilli: 600,
      bankCashFlowPaise: 0,
      availableBalancePaise: null,
    };
    const insights = generateInsights({
      current,
      previous,
      budgetProgress: [
        {
          categoryID: CategoryID.food,
          name: "Food",
          spentPaise: 11_000,
          limitPaise: 10_000,
          remainingPaise: -1_000,
          usedMilli: 1100,
          warning: "exceeded",
        },
      ],
      subscriptions: spotify,
      emergency,
      transactionsInMonth: [
        makeTransaction({ paise: 30_000, type: "Transfer", category: CategoryID.cashWithdrawal, method: "Debit Card", date: testDate(2026, 3, 8) }),
      ],
    });
    const kinds = new Set(insights.map((item) => item.kind));
    expect(kinds.has("spendVsLastMonth")).toBe(true);
    expect(kinds.has("budgetExceeded")).toBe(true);
    expect(kinds.has("subscriptionIncrease")).toBe(true);
    expect(kinds.has("savingsRateChange")).toBe(true);
    expect(kinds.has("emergencyFundProgress")).toBe(true);
    expect(kinds.has("cashWithdrawalNotSpending")).toBe(true);
    expect(insights.some((item) => item.detail.includes("Nothing is cancelled."))).toBe(true);
    expect(insights.some((item) => item.detail.toLowerCase().includes("cancelled your"))).toBe(false);
  });

  test("CSV preview, commit, dedup, and unsupported documents", () => {
    const world = new TestWorld();
    world.pipeline.ingestStatement({
      rowNumber: 1,
      date: testDate(2026, 12, 21),
      narration: "SWIGGY",
      debitPaise: 25_000,
      creditPaise: null,
      referenceID: "REF123456",
      balancePaise: null,
    });
    const csv = `Date,Narration,Debit,Credit,Ref
2026-12-21,UPI/SWIGGY/REF123456,250.00,,REF123456
2026-12-01,SALARY ACME,,80000.00,SAL123456
2026-12-21,"Landlord, rent",1000.00,,
2026-12-21,,50.00,,
,MISC,10.00,,
`;
    const preview = previewCSV(csv, null, world.pipeline);
    expect(world.repository.all().length).toBe(1);
    expect(preview.rows.length).toBe(5);
    expect(preview.rows[0].duplicateOf).not.toBeNull();
    expect(preview.rows[1].needsConfirmation).toBe(false);
    expect(preview.rows[2].suggestedCategoryID).toBe(CategoryID.rent);
    expect(preview.rows[3].needsConfirmation).toBe(true);
    expect(preview.rows[4].needsConfirmation).toBe(true);
    const outcomes = commitCSV(csv, preview.mapping!, new Set(readyRowNumbers(preview)), world.pipeline);
    expect(outcomes.length).toBe(2);
    const figures = decemberFigures(world.repository.all());
    expect(figures.incomePaise).toBe(8_000_000);
    expect(figures.consumptionExpensePaise).toBe(25_000 + 100_000);
    const second = commitCSV(csv, preview.mapping!, new Set(readyRowNumbers(preview)), world.pipeline);
    expect(second.length).toBe(0);
    expect(world.repository.all().filter((txn) => txn.bankReferenceID === "REF123456").length).toBe(1);

    const unsigned = `Date,Description,Amount
2026-12-21,AMAZON,10.00
`;
    const unsignedPreview = previewCSV(unsigned, null, world.pipeline);
    expect(unsignedPreview.rows.length).toBe(1);
    expect(unsignedPreview.rows[0].needsConfirmation).toBe(true);
    expect(readyRowNumbers(unsignedPreview)).toEqual([]);

    const quoted = exportTransactionsCSV(world.repository.all());
    expect(quoted).toContain("amount_paise");
    expect(quoted).toContain("25000");
    expect(quoted).not.toContain("9999888877776666");
  });
});
