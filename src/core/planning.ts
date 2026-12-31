import { CategoryCatalog, CategoryID } from "./category";
import {
  addDays,
  addMonths,
  addSalaryCycles,
  dayDistance,
  formatYmdLabel,
  indiaDateString,
  monthsUntil,
  salaryCycleContaining,
  salaryCycleContains,
  yearMonthContaining,
  yearMonthContains,
  yearMonthLabel,
} from "./calendar";
import type { SalaryCycle } from "./calendar";
import { merchantKey } from "./merchant";
import { displayPaise } from "./money";
import { milliRatio, saturatingAdd, saturatingMultiply } from "./paiseMath";
import type {
  BudgetProgress,
  CashFlowForecast,
  CategoryTotal,
  DetectedSubscription,
  EmergencyFundRecommendation,
  FinancialGoal,
  GoalProgress,
  Insight,
  MonthlyBudget,
  MonthlyCashFlowPoint,
  MonthlyFigures,
  RecurrenceFrequency,
  Transaction,
  YearMonth,
} from "./types";
import { affectsTotals } from "./types";

function included(transactions: Transaction[], month: YearMonth, currencyCode: string): Transaction[] {
  return transactions.filter(
    (txn) => affectsTotals(txn) && txn.currencyCode === currencyCode && yearMonthContains(month, txn.transactionDate),
  );
}

function sum(rows: Transaction[]): number {
  return rows.reduce((total, txn) => saturatingAdd(total, txn.amountPaise), 0);
}

function includedInCycle(transactions: Transaction[], cycle: SalaryCycle, currencyCode: string): Transaction[] {
  return transactions.filter(
    (txn) => affectsTotals(txn) && txn.currencyCode === currencyCode && salaryCycleContains(cycle, txn.transactionDate),
  );
}

function summarizeRows(
  rows: Transaction[],
  month: YearMonth,
  currencyCode: string,
  availableBalancePaise: number | null,
): MonthlyFigures {
  const income = sum(rows.filter((txn) => txn.flags.countsAsIncome));
  const investment = sum(rows.filter((txn) => txn.flags.countsAsInvestment));
  const grossExpense = sum(rows.filter((txn) => txn.flags.countsAsConsumptionExpense));
  const refunds = sum(rows.filter((txn) => txn.flags.reducesConsumptionExpense));
  const consumption = Math.max(0, grossExpense - refunds);
  const net = saturatingAdd(saturatingAdd(income, -consumption), -investment);
  const bank = rows.reduce((total, txn) => saturatingAdd(total, txn.flags.householdCashFlowPaise), 0);
  return {
    month,
    currencyCode,
    incomePaise: income,
    consumptionExpensePaise: consumption,
    investmentContributionPaise: investment,
    netCashFlowPaise: net,
    savingsRateMilli: milliRatio(income - consumption, income),
    bankCashFlowPaise: bank,
    availableBalancePaise,
  };
}

export function summarizeMonth(
  transactions: Transaction[],
  month: YearMonth,
  currencyCode = "INR",
  availableBalancePaise: number | null = null,
): MonthlyFigures {
  return summarizeRows(included(transactions, month, currencyCode), month, currencyCode, availableBalancePaise);
}

/**
 * Figures for one salary cycle (e.g. 28 Nov – 27 Dec). When an opening
 * balance is supplied, available/closing balance = opening + bank cash flow.
 */
export function summarizeSalaryCycle(
  transactions: Transaction[],
  cycle: SalaryCycle,
  currencyCode = "INR",
  openingBalancePaise: number | null = null,
): MonthlyFigures {
  const figures = summarizeRows(
    includedInCycle(transactions, cycle, currencyCode),
    cycle.startYearMonth,
    currencyCode,
    null,
  );
  const closing = openingBalancePaise == null ? null : saturatingAdd(openingBalancePaise, figures.bankCashFlowPaise);
  return {
    ...figures,
    availableBalancePaise: closing,
    openingBalancePaise,
    closingBalancePaise: closing,
    periodStart: cycle.startDate,
    periodEnd: cycle.endDate,
  };
}

export function categoryTotalsInCycle(
  transactions: Transaction[],
  cycle: SalaryCycle,
  catalog: CategoryCatalog = CategoryCatalog.standard(),
  currencyCode = "INR",
): CategoryTotal[] {
  const rows = includedInCycle(transactions, cycle, currencyCode);
  return categoryTotalsFromRows(rows, catalog);
}

export function categoryTotalsInDateRange(
  transactions: Transaction[],
  startDate: string,
  endDate: string,
  catalog: CategoryCatalog = CategoryCatalog.standard(),
  currencyCode = "INR",
): CategoryTotal[] {
  const rows = transactions.filter((txn) => {
    if (!affectsTotals(txn) || txn.currencyCode !== currencyCode) return false;
    const date = indiaDateString(txn.transactionDate);
    return date >= startDate && date <= endDate;
  });
  return categoryTotalsFromRows(rows, catalog);
}

function categoryTotalsFromRows(rows: Transaction[], catalog: CategoryCatalog): CategoryTotal[] {
  const sums = new Map<string, number>();
  const byId = new Map(rows.map((txn) => [txn.id, txn]));

  // Apply expenses first, then refunds, while resolving linked transactions
  // through an index rather than repeatedly searching the complete row list.
  for (const txn of rows) {
    if (!txn.flags.countsAsConsumptionExpense || txn.categoryID == null) continue;
    sums.set(txn.categoryID, saturatingAdd(sums.get(txn.categoryID) ?? 0, txn.amountPaise));
  }
  for (const txn of rows) {
    if (!txn.flags.reducesConsumptionExpense) continue;
    const original = txn.linkedTransactionID ? byId.get(txn.linkedTransactionID) : undefined;
    const id = original?.categoryID ?? txn.categoryID;
    if (!id || (original && !original.flags.countsAsConsumptionExpense)) continue;
    sums.set(id, Math.max(0, (sums.get(id) ?? 0) - txn.amountPaise));
  }

  return Array.from(sums.keys())
    .sort()
    .flatMap((id) => {
      const paise = sums.get(id) ?? 0;
      if (paise <= 0) return [];
      return [{ categoryID: id, name: catalog.name(id), paise }];
    });
}

export function categoryTotals(
  transactions: Transaction[],
  month: YearMonth,
  catalog: CategoryCatalog = CategoryCatalog.standard(),
  currencyCode = "INR",
): CategoryTotal[] {
  const rows = included(transactions, month, currencyCode);
  return categoryTotalsFromRows(rows, catalog);
}

export function cashFlowPoints(
  transactions: Transaction[],
  months: YearMonth[],
  currencyCode = "INR",
): MonthlyCashFlowPoint[] {
  // Index only the requested months, then aggregate the ledger once rather than
  // rescanning the full transaction list for each point in the chart.
  const requested = new Map<string, { month: YearMonth; incomePaise: number; expensePaise: number; refundsPaise: number }>();
  for (const month of months) {
    const key = `${month.year}-${month.month}`;
    if (!requested.has(key)) requested.set(key, { month, incomePaise: 0, expensePaise: 0, refundsPaise: 0 });
  }

  for (const txn of transactions) {
    if (!affectsTotals(txn) || txn.currencyCode !== currencyCode) continue;
    const txnMonth = yearMonthContaining(txn.transactionDate);
    const bucket = requested.get(`${txnMonth.year}-${txnMonth.month}`);
    if (!bucket) continue;
    if (txn.flags.countsAsIncome) bucket.incomePaise = saturatingAdd(bucket.incomePaise, txn.amountPaise);
    if (txn.flags.countsAsConsumptionExpense) bucket.expensePaise = saturatingAdd(bucket.expensePaise, txn.amountPaise);
    if (txn.flags.reducesConsumptionExpense) bucket.refundsPaise = saturatingAdd(bucket.refundsPaise, txn.amountPaise);
  }

  return months.map((month) => {
    const bucket = requested.get(`${month.year}-${month.month}`);
    return {
      month,
      incomePaise: bucket?.incomePaise ?? 0,
      expensePaise: Math.max(0, (bucket?.expensePaise ?? 0) - (bucket?.refundsPaise ?? 0)),
    };
  });
}

/** Returns a copy of the latest earlier budget for a month that has no budget yet. */
export function carriedForwardBudget(budgets: MonthlyBudget[], month: YearMonth): MonthlyBudget | null {
  const alreadyConfigured = budgets.some((budget) => budget.month.year === month.year && budget.month.month === month.month);
  if (alreadyConfigured) return null;
  const targetIndex = month.year * 12 + month.month;
  const previous = budgets
    .filter((budget) => budget.month.year * 12 + budget.month.month < targetIndex)
    .sort((a, b) => (b.month.year * 12 + b.month.month) - (a.month.year * 12 + a.month.month))[0];
  if (!previous) return null;
  return {
    month: { ...month },
    currencyCode: previous.currencyCode,
    overallLimitPaise: previous.overallLimitPaise,
    categories: previous.categories.map((category) => ({ ...category })),
  };
}

export function budgetProgress(
  transactions: Transaction[],
  budget: MonthlyBudget,
  catalog: CategoryCatalog = CategoryCatalog.standard(),
): BudgetProgress[] {
  const figures = summarizeMonth(transactions, budget.month, budget.currencyCode);
  const totals = categoryTotals(transactions, budget.month, catalog, budget.currencyCode);
  const results: BudgetProgress[] = [];
  if (budget.overallLimitPaise != null) {
    results.push(makeProgress(null, "Overall", figures.consumptionExpensePaise, budget.overallLimitPaise));
  }
  for (const item of budget.categories) {
    if (item.limitPaise <= 0) continue;
    const spent = totals.find((total) => total.categoryID === item.categoryID)?.paise ?? 0;
    results.push(makeProgress(item.categoryID, catalog.name(item.categoryID), spent, item.limitPaise));
  }
  return results;
}

function makeProgress(categoryID: string | null, name: string, spent: number, limit: number): BudgetProgress {
  const remaining = saturatingAdd(limit, -spent);
  let used = 0;
  if (limit > 0 && spent >= 0 && spent <= Math.floor(Number.MAX_SAFE_INTEGER / 1000)) {
    used = Math.trunc((spent * 1000) / limit);
  }
  let warning: BudgetProgress["warning"] = null;
  if (spent > limit) warning = "exceeded";
  else if (isApproaching(spent, limit)) warning = "approaching";
  return { categoryID, name, spentPaise: spent, limitPaise: limit, remainingPaise: remaining, usedMilli: used, warning };
}

function isApproaching(spent: number, limit: number): boolean {
  if (limit <= 0 || spent < 0 || spent > limit) return false;
  if (limit > Math.floor(Number.MAX_SAFE_INTEGER / 100) || spent > Math.floor(Number.MAX_SAFE_INTEGER / 100)) return false;
  return spent * 100 >= limit * 80;
}

export function goalProgress(goal: FinancialGoal, today: string): GoalProgress {
  const remaining = Math.max(0, saturatingAdd(goal.targetPaise, -goal.currentSavedPaise));
  let ratio: number | null = null;
  if (goal.targetPaise > 0 && goal.currentSavedPaise >= 0 && goal.currentSavedPaise <= Math.floor(Number.MAX_SAFE_INTEGER / 1000)) {
    ratio = Math.trunc((goal.currentSavedPaise * 1000) / goal.targetPaise);
  }
  if (goal.targetDate == null) {
    return {
      goalID: goal.id,
      progressMilli: ratio,
      remainingPaise: remaining,
      suggestedMonthlyContributionPaise: null,
      suggestionIsEstimate: false,
    };
  }
  const months = monthsUntil(yearMonthContaining(today), yearMonthContaining(goal.targetDate));
  let suggestion = 0;
  if (remaining === 0) suggestion = 0;
  else if (months <= 0) suggestion = remaining;
  else suggestion = Math.trunc(remaining / months);
  return {
    goalID: goal.id,
    progressMilli: ratio,
    remainingPaise: remaining,
    suggestedMonthlyContributionPaise: suggestion,
    suggestionIsEstimate: true,
  };
}

export const defaultEssentialCategoryIDs = new Set<string>([
  CategoryID.rent,
  CategoryID.electricity,
  CategoryID.utilities,
  CategoryID.groceries,
  CategoryID.healthcare,
  CategoryID.insurance,
  CategoryID.loanEMI,
  CategoryID.housing,
]);

export function recommendEmergencyFund(
  transactions: Transaction[],
  months: YearMonth[],
  targetMonths: number,
  currentSavedPaise: number,
  essentialCategoryIDs: Set<string> = defaultEssentialCategoryIDs,
  currencyCode = "INR",
): EmergencyFundRecommendation {
  if (targetMonths <= 0) {
    return {
      essentialMonthlyPaise: 0,
      monthsUsed: 0,
      targetMonths,
      recommendedPaise: 0,
      currentSavedPaise,
      gapPaise: 0,
      progressMilli: null,
      isEstimate: false,
      note: "Choose a positive number of months. No recommendation was invented.",
    };
  }
  const usable = months.filter((month) => month.month >= 1 && month.month <= 12);
  if (usable.length === 0) {
    return {
      essentialMonthlyPaise: 0,
      monthsUsed: 0,
      targetMonths,
      recommendedPaise: 0,
      currentSavedPaise,
      gapPaise: Math.max(0, -currentSavedPaise),
      progressMilli: null,
      isEstimate: true,
      note: "Not enough history to estimate essential spending.",
    };
  }
  const monthlyTotals = usable.map((month) => {
    const totals = categoryTotals(transactions, month, CategoryCatalog.standard(), currencyCode);
    return totals
      .filter((total) => essentialCategoryIDs.has(total.categoryID))
      .reduce((sumPaise, total) => saturatingAdd(sumPaise, total.paise), 0);
  });
  const average = Math.trunc(monthlyTotals.reduce((a, b) => a + b, 0) / usable.length);
  const recommended = saturatingMultiply(average, targetMonths) ?? 0;
  const gap = Math.max(0, recommended - currentSavedPaise);
  const progress =
    recommended > 0 && currentSavedPaise <= Math.floor(Number.MAX_SAFE_INTEGER / 1000)
      ? Math.trunc((currentSavedPaise * 1000) / recommended)
      : null;
  return {
    essentialMonthlyPaise: average,
    monthsUsed: usable.length,
    targetMonths,
    recommendedPaise: recommended,
    currentSavedPaise,
    gapPaise: gap,
    progressMilli: progress,
    isEstimate: true,
    note: "Estimate from essential categories in the months you supplied. It is not a balance from the bank.",
  };
}

export function projectCashFlow(history: MonthlyFigures[], forwardMonths: number, starting: YearMonth): CashFlowForecast {
  const methodology =
    "Projection. Each figure is the integer average of the supplied history. It is not a bank balance and it is not an investment return.";
  if (forwardMonths <= 0 || history.length === 0) {
    return { isProjection: true, insufficientHistory: true, sampleSize: history.length, methodology, months: [] };
  }
  const count = history.length;
  const income = Math.trunc(history.reduce((total, item) => saturatingAdd(total, item.incomePaise), 0) / count);
  const expense = Math.trunc(history.reduce((total, item) => saturatingAdd(total, item.consumptionExpensePaise), 0) / count);
  const investment = Math.trunc(history.reduce((total, item) => saturatingAdd(total, item.investmentContributionPaise), 0) / count);
  const net = saturatingAdd(saturatingAdd(income, -expense), -investment);
  const months = [];
  for (let offset = 0; offset < forwardMonths; offset += 1) {
    const month = addMonths(starting, offset);
    if (!month) break;
    months.push({
      month,
      projectedIncomePaise: income,
      projectedConsumptionPaise: expense,
      projectedInvestmentPaise: investment,
      projectedNetCashFlowPaise: net,
    });
  }
  return {
    isProjection: true,
    insufficientHistory: history.length < 2,
    sampleSize: history.length,
    methodology,
    months,
  };
}

export function detectSubscriptions(transactions: Transaction[], currencyCode = "INR"): DetectedSubscription[] {
  const rows = transactions.filter(
    (txn) => affectsTotals(txn) && txn.currencyCode === currencyCode && txn.flags.countsAsConsumptionExpense,
  );
  const groups = new Map<string, Transaction[]>();
  for (const txn of rows) {
    const key = merchantKey(txn.merchant);
    const list = groups.get(key) ?? [];
    list.push(txn);
    groups.set(key, list);
  }
  const detected: DetectedSubscription[] = [];
  for (const [key, items] of groups) {
    if (key === "unknown" || items.length < 2) continue;
    const sorted = [...items].sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));
    const gaps: number[] = [];
    for (let i = 1; i < sorted.length; i += 1) {
      const gap = dayDistance(sorted[i - 1].transactionDate, sorted[i].transactionDate);
      if (gap > 0) gaps.push(gap);
    }
    const medianGap = median(gaps);
    const frequency = medianGap == null ? null : frequencyFor(medianGap);
    if (medianGap == null || frequency == null) continue;
    const amounts = sorted.map((txn) => txn.amountPaise);
    const typical = median(amounts);
    if (typical == null || typical <= 0 || !amounts.every((amount) => withinTolerance(amount, typical))) continue;
    const previous = median(amounts.slice(0, -1));
    const last = amounts[amounts.length - 1];
    detected.push({
      name: sorted[sorted.length - 1].merchant,
      merchantKey: key,
      typicalAmountPaise: typical,
      lastAmountPaise: last,
      previousTypicalPaise: previous,
      frequency,
      nextEstimatedDate: addDays(sorted[sorted.length - 1].transactionDate, medianGap),
      annualisedCostPaise: saturatingMultiply(typical, periodsPerYear(frequency)),
      isEstimate: true,
      occurrenceCount: sorted.length,
    });
  }
  return detected.sort((a, b) => a.name.localeCompare(b.name));
}

function withinTolerance(amount: number, typical: number): boolean {
  const delta = amount >= typical ? amount - typical : typical - amount;
  if (delta > Math.floor(Number.MAX_SAFE_INTEGER / 100) || typical > Math.floor(Number.MAX_SAFE_INTEGER / 100)) return false;
  return delta * 100 <= typical * 15;
}

function frequencyFor(gap: number): RecurrenceFrequency | null {
  if (gap >= 5 && gap <= 9) return "weekly";
  if (gap >= 25 && gap <= 35) return "monthly";
  if (gap >= 80 && gap <= 100) return "quarterly";
  if (gap >= 330 && gap <= 400) return "yearly";
  return null;
}

function periodsPerYear(frequency: RecurrenceFrequency): number {
  switch (frequency) {
    case "weekly":
      return 52;
    case "monthly":
      return 12;
    case "quarterly":
      return 4;
    case "yearly":
      return 1;
  }
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return Math.trunc((sorted[middle - 1] + sorted[middle]) / 2);
}

export function generateInsights(input: {
  current: MonthlyFigures;
  previous: MonthlyFigures | null;
  budgetProgress: BudgetProgress[];
  subscriptions: DetectedSubscription[];
  emergency: EmergencyFundRecommendation | null;
  transactionsInMonth?: Transaction[];
}): Insight[] {
  const insights: Insight[] = [];
  if (input.previous) {
    const delta = input.current.consumptionExpensePaise - input.previous.consumptionExpensePaise;
    const increasedSharply =
      input.previous.consumptionExpensePaise > 0 &&
      delta > 0 &&
      delta <= Math.floor(Number.MAX_SAFE_INTEGER / 100) &&
      input.previous.consumptionExpensePaise <= Math.floor(Number.MAX_SAFE_INTEGER / 100) &&
      delta * 100 >= input.previous.consumptionExpensePaise * 20;
    insights.push({
      id: `spend-${yearMonthLabel(input.current.month)}`,
      kind: "spendVsLastMonth",
      title: "Spending versus last month",
      detail: `This month ${displayPaise(input.current.consumptionExpensePaise)}. Last month ${displayPaise(input.previous.consumptionExpensePaise)}.`,
      severity: increasedSharply ? "warning" : "info",
    });
  }
  for (const item of input.budgetProgress) {
    if (!item.warning) continue;
    insights.push({
      id: `budget-${item.categoryID ?? "overall"}`,
      kind: item.warning === "exceeded" ? "budgetExceeded" : "budgetApproaching",
      title: item.warning === "exceeded" ? `${item.name} budget exceeded` : `${item.name} budget is nearly used`,
      detail: `Spent ${displayPaise(item.spentPaise)} of ${displayPaise(item.limitPaise)}.`,
      severity: item.warning === "exceeded" ? "warning" : "info",
    });
  }
  for (const subscription of input.subscriptions) {
    const prior = subscription.previousTypicalPaise;
    if (prior == null || prior <= 0 || subscription.lastAmountPaise <= prior) continue;
    const delta = subscription.lastAmountPaise - prior;
    if (delta > Math.floor(Number.MAX_SAFE_INTEGER / 100) || prior > Math.floor(Number.MAX_SAFE_INTEGER / 100) || delta * 100 < prior * 5) {
      continue;
    }
    insights.push({
      id: `sub-${subscription.merchantKey}`,
      kind: "subscriptionIncrease",
      title: `${subscription.name} amount increased`,
      detail: `Latest ${displayPaise(subscription.lastAmountPaise)}. Earlier typical ${displayPaise(prior)}. This is only a local observation. Nothing is cancelled.`,
      severity: "warning",
    });
  }
  if (input.previous && input.current.savingsRateMilli != null && input.previous.savingsRateMilli != null) {
    const drop = input.previous.savingsRateMilli - input.current.savingsRateMilli;
    insights.push({
      id: `savings-${yearMonthLabel(input.current.month)}`,
      kind: "savingsRateChange",
      title: "Savings rate change",
      detail: `This month ${formatMilli(input.current.savingsRateMilli)}. Last month ${formatMilli(input.previous.savingsRateMilli)}. Savings rate is (income − consumption) / income.`,
      severity: drop >= 50 ? "warning" : "info",
    });
  }
  if (input.emergency && input.emergency.recommendedPaise > 0) {
    const percent = input.emergency.progressMilli == null ? "unknown" : formatMilli(input.emergency.progressMilli);
    insights.push({
      id: "emergency",
      kind: "emergencyFundProgress",
      title: "Emergency fund progress",
      detail: `${percent} of the ${input.emergency.targetMonths}-month estimate (${displayPaise(input.emergency.recommendedPaise)}). ${input.emergency.note}`,
      severity: (input.emergency.progressMilli ?? 0) < 500 ? "warning" : "info",
    });
  }
  const confirmed = (input.transactionsInMonth ?? []).filter(affectsTotals);
  const withdrawn = confirmed
    .filter((txn) => txn.flags.isCashWithdrawal)
    .reduce((total, txn) => saturatingAdd(total, txn.amountPaise), 0);
  const cashSpend = confirmed
    .filter((txn) => txn.paymentMethod === "Cash" && txn.flags.countsAsConsumptionExpense)
    .reduce((total, txn) => saturatingAdd(total, txn.amountPaise), 0);
  if (withdrawn > cashSpend) {
    insights.push({
      id: "cash-withdrawal",
      kind: "cashWithdrawalNotSpending",
      title: "Cash withdrawals are not spending",
      detail: `Withdrawn ${displayPaise(withdrawn)}. Recorded cash expenses ${displayPaise(cashSpend)}. Unrecorded cash makes savings look higher.`,
      severity: "info",
    });
  }
  return insights;
}

function formatMilli(milli: number): string {
  const sign = milli < 0 ? "-" : "";
  const magnitude = Math.abs(milli);
  return sign + String(Math.trunc(magnitude / 10)) + "." + String(magnitude % 10) + "%";
}

export interface SalaryCycleSummary {
  startDate: string;
  endDate: string;
  label: string;
  autoDetected: boolean;
  salaryPaise: number;
  spentPaise: number;
  savedPaise: number;
  excessFromPrevPaise: number;
  spentPct: number;
}

const SALARY_HINT_RE = /\b(salary|payroll|sal\b|wages|stipend)\b/i;

function isSalaryCandidate(txn: Transaction): boolean {
  return affectsTotals(txn) && (txn.flags.countsAsIncome || txn.transactionType === "Income") && txn.amountPaise > 0;
}

function prevYmd(ymd: string): string {
  const ms = Date.parse(`${ymd}T00:00:00+05:30`);
  if (!Number.isFinite(ms)) return ymd;
  return indiaDateString(new Date(ms - 86_400_000).toISOString());
}

function shortRangeLabel(startDate: string, endDate: string): string {
  const a = formatYmdLabel(startDate);
  const b = formatYmdLabel(endDate);
  const aParts = a.split(" ");
  const bParts = b.split(" ");
  if (aParts.length === 3 && bParts.length === 3 && aParts[2] === bParts[2]) {
    return `${aParts[0]} ${aParts[1]} – ${bParts[0]} ${bParts[1]}`;
  }
  return `${a} – ${b}`;
}

export interface CashWalletSummary {
  /** ATM withdrawals + cash income/refunds, in paise. */
  cashInPaise: number;
  /** Cash expenses/investments you logged, in paise. */
  loggedPaise: number;
  /** CashIn − Logged, clamped at 0. Carries across months (physical cash does). */
  unaccountedPaise: number;
  /** 0–100 share of cash-in that has been logged. */
  loggedPct: number;
  hasCash: boolean;
}

function isCashIn(txn: Transaction): boolean {
  if (txn.flags.isCashWithdrawal || txn.transferSubtype === "cashWithdrawal") return true;
  return (
    txn.paymentMethod === "Cash" &&
    (txn.flags.countsAsIncome || txn.transactionType === "Income" || txn.transactionType === "Refund")
  );
}

function isCashOut(txn: Transaction): boolean {
  return (
    txn.paymentMethod === "Cash" &&
    (txn.flags.countsAsConsumptionExpense || txn.flags.countsAsInvestment)
  );
}

/**
 * Physical cash wallet: money taken out at an ATM (or received in cash) minus
 * cash spends you logged. Cumulative — optionally from `startDateYmd` (YYYY-MM-DD,
 * e.g. your starting-balance date). Never negative.
 */
export function cashWalletSummary(
  transactions: Transaction[],
  startDateYmd?: string | null,
): CashWalletSummary {
  let cashInPaise = 0;
  let loggedPaise = 0;
  for (const txn of transactions) {
    if (!affectsTotals(txn)) continue;
    if (startDateYmd && indiaDateString(txn.transactionDate) < startDateYmd) continue;
    const amount = Math.abs(txn.amountPaise);
    if (isCashIn(txn)) cashInPaise = saturatingAdd(cashInPaise, amount);
    else if (isCashOut(txn)) loggedPaise = saturatingAdd(loggedPaise, amount);
  }
  const unaccountedPaise = Math.max(0, cashInPaise - loggedPaise);
  const loggedPct = cashInPaise > 0 ? Math.min(100, Math.round((loggedPaise * 100) / cashInPaise)) : 0;
  return {
    cashInPaise,
    loggedPaise,
    unaccountedPaise,
    loggedPct,
    hasCash: cashInPaise > 0 || loggedPaise > 0,
  };
}

/** True when a cash expense/investment was logged on the given India date (YYYY-MM-DD). */
export function hasLoggedCashSpendOn(transactions: Transaction[], indiaDateYmd: string): boolean {
  return transactions.some(
    (txn) => affectsTotals(txn) && isCashOut(txn) && indiaDateString(txn.transactionDate) === indiaDateYmd,
  );
}

export interface SalaryRunwayForecast {
  nextSalaryDate: string;
  daysLeft: number;
  availableBalancePaise: number;
  upcomingBillsPaise: number;
  dailyPacePaise: number;
  safeDailyPaise: number;
  projectedEndBalancePaise: number;
  daysUntilZero: number | null;
  status: "comfortable" | "tight" | "shortfall";
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function diffDaysYmd(fromYmd: string, toYmd: string): number {
  const [fy, fm, fd] = fromYmd.split("-").map(Number);
  const [ty, tm, td] = toYmd.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

/**
 * Forecasts savings-account runway until the next predicted salary credit,
 * factoring in current available balance, upcoming card bills due before payday,
 * and recent daily spending pace.
 */
export function computeSalaryRunway(input: {
  availableBalancePaise: number;
  transactions: Transaction[];
  asOfIso: string;
  upcomingBillsPaise?: number;
  fallbackSalaryDay?: number;
}): SalaryRunwayForecast {
  const today = indiaDateString(input.asOfIso);
  const [ty, tm, td] = today.split("-").map(Number);
  const latestSalary = detectLatestSalaryDate(input.transactions, input.asOfIso);
  const salaryDay = latestSalary
    ? Math.min(28, Math.max(1, Number(latestSalary.slice(8, 10))))
    : Math.min(28, Math.max(1, Math.trunc(input.fallbackSalaryDay ?? 28)));

  let nextY = ty;
  let nextM = tm;
  if (td >= salaryDay) {
    nextM += 1;
    if (nextM > 12) {
      nextM = 1;
      nextY += 1;
    }
  }
  const nextSalaryDate = `${nextY}-${String(nextM).padStart(2, "0")}-${String(salaryDay).padStart(2, "0")}`;
  const daysLeft = Math.max(1, diffDaysYmd(today, nextSalaryDate));

  // Measure daily pace from the active salary cycle (at least 3 days) or last 14 days.
  const cycleStart = latestSalary && diffDaysYmd(latestSalary, today) >= 2 ? latestSalary : addDaysYmd(today, -13);
  const elapsedDays = Math.max(1, diffDaysYmd(cycleStart, today) + 1);
  let spentPaise = 0;
  for (const txn of input.transactions) {
    if (!affectsTotals(txn)) continue;
    const d = indiaDateString(txn.transactionDate);
    if (d < cycleStart || d > today) continue;
    if (txn.flags.countsAsConsumptionExpense) spentPaise = saturatingAdd(spentPaise, txn.amountPaise);
    else if (txn.flags.reducesConsumptionExpense) spentPaise = Math.max(0, spentPaise - txn.amountPaise);
  }
  const dailyPacePaise = Math.round(spentPaise / elapsedDays);
  const upcomingBillsPaise = Math.max(0, Math.trunc(input.upcomingBillsPaise ?? 0));
  const afterBillsPaise = input.availableBalancePaise - upcomingBillsPaise;
  const projectedEndBalancePaise = afterBillsPaise - dailyPacePaise * daysLeft;
  const safeDailyPaise = Math.max(0, Math.floor(afterBillsPaise / daysLeft));
  const daysUntilZero =
    projectedEndBalancePaise < 0 && dailyPacePaise > 0
      ? Math.max(0, Math.floor(afterBillsPaise / dailyPacePaise))
      : null;

  const status: SalaryRunwayForecast["status"] =
    projectedEndBalancePaise < 0
      ? "shortfall"
      : projectedEndBalancePaise < Math.max(500_000, Math.round(input.availableBalancePaise * 0.1))
        ? "tight"
        : "comfortable";

  return {
    nextSalaryDate,
    daysLeft,
    availableBalancePaise: input.availableBalancePaise,
    upcomingBillsPaise,
    dailyPacePaise,
    safeDailyPaise,
    projectedEndBalancePaise,
    daysUntilZero,
    status,
  };
}
export function detectLatestSalaryDate(transactions: Transaction[], asOfIso: string): string | null {
  const today = indiaDateString(asOfIso);
  const incomes = transactions.filter((txn) => isSalaryCandidate(txn) && indiaDateString(txn.transactionDate) <= today);
  if (incomes.length === 0) return null;
  const hinted = incomes.filter((txn) => SALARY_HINT_RE.test(`${txn.merchant} ${txn.notes ?? ""} ${txn.subcategory ?? ""}`));
  const pool = hinted.length > 0 ? hinted : incomes;
  let latest = "";
  for (const txn of pool) {
    const d = indiaDateString(txn.transactionDate);
    if (d > latest) latest = d;
  }
  return latest || null;
}

/**
 * Builds recent salary-cycle summaries (newest first). Uses auto-detected salary
 * credit dates when available, falling back to `fallbackSalaryDay` (1–28).
 */
export function buildSalaryCycleHistory(
  transactions: Transaction[],
  asOfIso: string,
  fallbackSalaryDay = 28,
  count = 4,
): SalaryCycleSummary[] {
  const today = indiaDateString(asOfIso);
  const incomes = transactions.filter((txn) => isSalaryCandidate(txn) && indiaDateString(txn.transactionDate) <= today);
  const hinted = incomes.filter((txn) => SALARY_HINT_RE.test(`${txn.merchant} ${txn.notes ?? ""} ${txn.subcategory ?? ""}`));
  const salaryPool = hinted.length > 0 ? hinted : incomes;

  // Pick one salary credit date per calendar month (the latest one in that month).
  const byMonth = new Map<string, string>();
  for (const txn of salaryPool) {
    const ymd = indiaDateString(txn.transactionDate);
    const ym = ymd.slice(0, 7);
    const prev = byMonth.get(ym);
    if (!prev || ymd > prev) byMonth.set(ym, ymd);
  }
  const detectedStarts = Array.from(byMonth.values()).sort((a, b) => b.localeCompare(a));

  const periods: Array<{ startDate: string; endDate: string; autoDetected: boolean }> = [];
  for (let i = 0; i < Math.min(detectedStarts.length, count); i += 1) {
    const startDate = detectedStarts[i];
    const endDate = i === 0 ? today : prevYmd(detectedStarts[i - 1]);
    periods.push({ startDate, endDate, autoDetected: true });
  }

  return periods.map(({ startDate, endDate, autoDetected }, index) => {
    const inPeriod = transactions.filter((txn) => {
      if (!affectsTotals(txn)) return false;
      const d = indiaDateString(txn.transactionDate);
      return d >= startDate && d <= endDate;
    });
    const salaryPaise = inPeriod
      .filter((txn) => txn.flags.countsAsIncome || txn.transactionType === "Income")
      .reduce((total, txn) => saturatingAdd(total, Math.abs(txn.amountPaise)), 0);
    const grossSpent = inPeriod
      .filter((txn) => txn.flags.countsAsConsumptionExpense || txn.flags.countsAsInvestment)
      .reduce((total, txn) => saturatingAdd(total, Math.abs(txn.amountPaise)), 0);
    const refunds = inPeriod
      .filter((txn) => txn.flags.reducesConsumptionExpense)
      .reduce((total, txn) => saturatingAdd(total, Math.abs(txn.amountPaise)), 0);
    const spentPaise = Math.max(0, grossSpent - refunds);
    const savedPaise = Math.max(0, salaryPaise - spentPaise);
    const excessFromPrevPaise = Math.max(0, spentPaise - salaryPaise);
    const spentPct = salaryPaise > 0 ? Math.round((spentPaise * 100) / salaryPaise) : 0;
    const cycleStart = salaryCycleContaining(`${startDate}T12:00:00.000Z`, Number(startDate.slice(8, 10)));
    const nextSalaryDate = index === 0 ? addSalaryCycles(cycleStart, 1)?.startDate : null;
    return {
      startDate,
      endDate,
      label: shortRangeLabel(startDate, nextSalaryDate ?? endDate),
      autoDetected,
      salaryPaise,
      spentPaise,
      savedPaise,
      excessFromPrevPaise,
      spentPct,
    };
  });
}
