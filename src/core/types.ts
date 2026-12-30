/** Integer money. 100 paise = 1 rupee. Never store currency as a float. */

export type TransactionType = "Expense" | "Income" | "Investment" | "Transfer" | "Refund" | "Reversal";
export type TransferSubtype = "ownAccount" | "creditCardPayment" | "cashWithdrawal";
export type PaymentMethod =
  | "UPI"
  | "Debit Card"
  | "Credit Card"
  | "Net Banking"
  | "Cash"
  | "Wallet"
  | "Bank Transfer"
  | "Investment"
  | "Other";
export type TransactionSource = "sms" | "statement" | "receipt" | "manual" | "shortcut";
export type ReviewStatus = "confirmed" | "pendingReview";
export type CashDirection = "debit" | "credit";
export type ParseStatus = "posted" | "reversed" | "failed" | "refunded";
export type CategoryGroup = "consumption" | "income" | "investment" | "transfer" | "system";
export type AccountKind = "bank" | "creditCard" | "wallet" | "cash";
export type GoalKind = "Emergency fund" | "Car" | "Home" | "Vacation" | "Education" | "Retirement" | "Custom";
export type BudgetWarning = "approaching" | "exceeded";
export type RecurrenceFrequency = "weekly" | "monthly" | "quarterly" | "yearly";
export type InsightKind =
  | "spendVsLastMonth"
  | "budgetExceeded"
  | "budgetApproaching"
  | "subscriptionIncrease"
  | "savingsRateChange"
  | "emergencyFundProgress"
  | "cashWithdrawalNotSpending";
export type InsightSeverity = "info" | "warning";
export type DocumentImportFormat = "pdf" | "xlsx";

export interface AccountingFlags {
  countsAsConsumptionExpense: boolean;
  countsAsIncome: boolean;
  countsAsInvestment: boolean;
  reducesConsumptionExpense: boolean;
  isLiabilitySettlement: boolean;
  isOwnAccountTransfer: boolean;
  isCashWithdrawal: boolean;
  householdCashFlowPaise: number;
}

export const emptyFlags = (): AccountingFlags => ({
  countsAsConsumptionExpense: false,
  countsAsIncome: false,
  countsAsInvestment: false,
  reducesConsumptionExpense: false,
  isLiabilitySettlement: false,
  isOwnAccountTransfer: false,
  isCashWithdrawal: false,
  householdCashFlowPaise: 0,
});

export interface Transaction {
  id: string;
  amountPaise: number;
  currencyCode: string;
  merchant: string;
  categoryID: string | null;
  transferSubtype: TransferSubtype | null;
  subcategory: string | null;
  paymentMethod: PaymentMethod;
  transactionType: TransactionType;
  transactionDate: string;
  createdAt: string;
  bankReferenceID: string | null;
  source: TransactionSource;
  confidenceMilli: number;
  reviewStatus: ReviewStatus;
  linkedTransactionID: string | null;
  notes: string | null;
  recurringTransactionIdentifier: string | null;
  transferGroupingIdentifier: string | null;
  bankIdentifier: string | null;
  upiID: string | null;
  sourceAccountLast4: string | null;
  destinationAccountLast4: string | null;
  cardLast4: string | null;
  direction: CashDirection | null;
  isUPILite: boolean;
  voidedByTransactionID: string | null;
  flags: AccountingFlags;
}

export interface ReviewItem {
  id: string;
  transaction: Transaction;
  reasons: string[];
  createdAt: string;
}

export type IngestionOutcome =
  | { kind: "confirmed"; transaction: Transaction }
  | { kind: "needsReview"; item: ReviewItem }
  | { kind: "duplicate"; existingID: string; candidate: Transaction }
  | { kind: "rejected"; reason: string };

export function outcomeSummary(outcome: IngestionOutcome): string {
  switch (outcome.kind) {
    case "confirmed":
      return `Saved ${outcome.transaction.transactionType} ${outcome.transaction.amountPaise} paise ${outcome.transaction.merchant}`;
    case "needsReview":
      return "Needs review: " + outcome.item.reasons.join("; ");
    case "duplicate":
      return "Duplicate ignored";
    case "rejected":
      return outcome.reason;
  }
}

export function outcomeTransaction(outcome: IngestionOutcome): Transaction | null {
  switch (outcome.kind) {
    case "confirmed":
      return outcome.transaction;
    case "needsReview":
      return outcome.item.transaction;
    case "duplicate":
      return outcome.candidate;
    case "rejected":
      return null;
  }
}

export function affectsTotals(txn: Transaction): boolean {
  return txn.reviewStatus === "confirmed" && txn.voidedByTransactionID == null;
}

export interface Category {
  id: string;
  name: string;
  parentID: string | null;
  isCustom: boolean;
  group: CategoryGroup;
}

export interface OwnAccount {
  id: string;
  label: string;
  accountLast4: string | null;
  upiID: string | null;
  kind: AccountKind;
}

export interface MerchantCategoryCorrection {
  merchantKey: string;
  categoryID: string;
  updatedAt: string;
}

export interface YearMonth {
  year: number;
  month: number;
}

export interface MonthlyFigures {
  month: YearMonth;
  currencyCode: string;
  incomePaise: number;
  consumptionExpensePaise: number;
  investmentContributionPaise: number;
  netCashFlowPaise: number;
  savingsRateMilli: number | null;
  bankCashFlowPaise: number;
  availableBalancePaise: number | null;
  /** Salary-cycle figures only: opening balance carried/set for the cycle. */
  openingBalancePaise?: number | null;
  closingBalancePaise?: number | null;
  periodStart?: string | null;
  periodEnd?: string | null;
}

export interface CategoryTotal {
  categoryID: string;
  name: string;
  paise: number;
}

export interface CategoryBudget {
  categoryID: string;
  limitPaise: number;
}

export interface MonthlyBudget {
  month: YearMonth;
  currencyCode: string;
  overallLimitPaise: number | null;
  categories: CategoryBudget[];
}

export interface BudgetProgress {
  categoryID: string | null;
  name: string;
  spentPaise: number;
  limitPaise: number;
  remainingPaise: number;
  usedMilli: number;
  warning: BudgetWarning | null;
}

export interface FinancialGoal {
  id: string;
  kind: GoalKind;
  name: string;
  targetPaise: number;
  currentSavedPaise: number;
  targetDate: string | null;
  monthlyContributionPaise: number;
}

export interface GoalProgress {
  goalID: string;
  progressMilli: number | null;
  remainingPaise: number;
  suggestedMonthlyContributionPaise: number | null;
  suggestionIsEstimate: boolean;
}

export interface EmergencyFundRecommendation {
  essentialMonthlyPaise: number;
  monthsUsed: number;
  targetMonths: number;
  recommendedPaise: number;
  currentSavedPaise: number;
  gapPaise: number;
  progressMilli: number | null;
  isEstimate: boolean;
  note: string;
}

export interface ForecastMonth {
  month: YearMonth;
  projectedIncomePaise: number;
  projectedConsumptionPaise: number;
  projectedInvestmentPaise: number;
  projectedNetCashFlowPaise: number;
}

export interface CashFlowForecast {
  isProjection: boolean;
  insufficientHistory: boolean;
  sampleSize: number;
  methodology: string;
  months: ForecastMonth[];
}

export interface DetectedSubscription {
  name: string;
  merchantKey: string;
  typicalAmountPaise: number;
  lastAmountPaise: number;
  previousTypicalPaise: number | null;
  frequency: RecurrenceFrequency;
  nextEstimatedDate: string | null;
  annualisedCostPaise: number | null;
  isEstimate: boolean;
  occurrenceCount: number;
}

export interface Insight {
  id: string;
  kind: InsightKind;
  title: string;
  detail: string;
  severity: InsightSeverity;
}

export interface MonthlyCashFlowPoint {
  month: YearMonth;
  incomePaise: number;
  expensePaise: number;
}

export interface ManualCashEntry {
  amountPaise: number;
  currencyCode: string;
  merchant: string;
  categoryID: string | null;
  transferSubtype?: TransferSubtype | null;
  transactionType: TransactionType;
  transactionDate: string;
  notes: string | null;
}

export interface ManualEntry extends ManualCashEntry {
  paymentMethod: PaymentMethod;
  cardLast4?: string | null;
  bankReferenceID?: string | null;
}

export interface RecurringRule {
  id: string;
  amountPaise: number;
  merchant: string;
  categoryID: string;
  transactionType: TransactionType;
  paymentMethod: PaymentMethod;
  notes: string | null;
  frequency: RecurrenceFrequency;
  nextDate: string;
  active: boolean;
}

export interface CreditCardStatementRecord {
  statementDate: string;
  dueDate: string | null;
  totalDuePaise: number;
  estimated: boolean;
}

export interface CreditCardAccount {
  id: string;
  name: string;
  last4: string;
  limitPaise: number;
  billingDay: number;
  /** Last day of the latest imported statement period (ISO). */
  statementDate?: string | null;
  /** "Total amount due" printed on that statement. */
  statementDuePaise?: number | null;
  /** True when the total due was worked out from the statement rows, not read or typed. */
  statementDueEstimated?: boolean;
  dueDate?: string | null;
  /** Imported statement history (newest first), including historical statements. */
  statements?: CreditCardStatementRecord[];
}

/** Imports a statement as rows of one credit card instead of a bank account. */
export interface StatementContext {
  cardLast4: string;
}

export interface EmiPlan {
  id: string;
  name: string;
  principalPaise: number;
  remainingPaise: number;
  monthlyPaise: number;
  dueDay: number;
  remainingMonths: number;
}

export interface PlannedBill {
  id: string;
  name: string;
  amountPaise: number;
  dueDay: number;
  categoryID: string;
  active: boolean;
}

export interface SplitMember {
  id: string;
  name: string;
}

export interface SplitGroup {
  id: string;
  name: string;
  members: SplitMember[];
}

export interface SplitShare {
  memberID: string;
  sharePaise: number;
}

export interface SplitExpense {
  id: string;
  groupID: string;
  title: string;
  amountPaise: number;
  paidByMemberID: string;
  shares: SplitShare[];
  date: string;
  settled: boolean;
}

export interface LentBorrowed {
  id: string;
  person: string;
  amountPaise: number;
  direction: "lent" | "borrowed";
  note: string | null;
  settled: boolean;
}

export interface IncomeSource {
  id: string;
  name: string;
  monthlyPaise: number;
}

export interface TripPlan {
  id: string;
  name: string;
  budgetPaise: number;
}

export interface StatementRow {
  rowNumber: number;
  date: string | null;
  narration: string;
  debitPaise: number | null;
  creditPaise: number | null;
  referenceID: string | null;
  balancePaise: number | null;
}

export interface ColumnMapping {
  date: string;
  narration: string;
  debit: string | null;
  credit: string | null;
  amount: string | null;
  direction: string | null;
  reference: string | null;
  balance: string | null;
}

export interface StatementPreviewRow {
  rowNumber: number;
  statementRow: StatementRow | null;
  issues: string[];
  needsConfirmation: boolean;
  duplicateOf: string | null;
  suggestedMerchant: string | null;
  suggestedCategoryID: string | null;
  amountPaise: number | null;
}

export interface StatementPreview {
  mapping: ColumnMapping | null;
  rows: StatementPreviewRow[];
  fileIssues: string[];
}

export interface ExtractedFields {
  amountPaise: number | null;
  candidateAmountsPaise: number[];
  currencyCode: string;
  merchant: string | null;
  transactionDate: string | null;
  dateIsExplicit: boolean;
  direction: CashDirection | null;
  paymentMethod: PaymentMethod;
  referenceID: string | null;
  upiID: string | null;
  bankIdentifier: string | null;
  sourceAccountLast4: string | null;
  destinationAccountLast4: string | null;
  cardLast4: string | null;
  status: ParseStatus;
  isUPILite: boolean;
  isLiabilitySettlement: boolean;
  isCashWithdrawal: boolean;
  isInvestment: boolean;
  isSIP: boolean;
  isOwnAccountHint: boolean;
  isP2P: boolean;
  isBankCharge: boolean;
  isEMI: boolean;
  isIncomeHint: boolean;
  ambiguousAmount: boolean;
  ambiguousDirection: boolean;
  sensitiveCredentialMessage: boolean;
  reportedBalancePaise: number | null;
  warnings: string[];
}

export interface PersonalDeviceSettings {
  edition: string;
  currencyCode: string;
  faceIDLockEnabled: boolean;
  remindersEnabled: boolean;
  onboardingComplete: boolean;
  demoModeEnabled: boolean;
  /** Day of month the salary / savings cycle starts on (1–28). Defaults to 28. */
  salaryDay?: number;
  /** Optional display name shown in the Home greeting. */
  displayName?: string | null;
  /** Enables iPhone-style translucent liquid glass surfaces. */
  liquidGlassEnabled?: boolean;
  /** Daily cash push reminder enabled globally across all devices. */
  cashReminderEnabled?: boolean;
  /** Daily cash push reminder time in IST (HH:MM, 24-hour). Defaults to "20:00". */
  cashReminderTime?: string;
}

/** Starting balance for the savings account as of a specific India date (YYYY-MM-DD). */
export interface SavingsStartingBalance {
  asOfDate: string;
  amountPaise: number;
}

/** Display label for the savings account (bank name and last 4 digits). */
export interface SavingsAccountInfo {
  bankName: string;
  last4: string | null;
}

export interface PersonalLedgerState {
  schemaVersion: number;
  edition: string;
  exportedAt: string;
  transactions: Transaction[];
  reviewItems: ReviewItem[];
  categories: Category[];
  merchantCorrections: MerchantCategoryCorrection[];
  budgets: MonthlyBudget[];
  goals: FinancialGoal[];
  settings: PersonalDeviceSettings;
  ownAccounts: OwnAccount[];
  recurringRules: RecurringRule[];
  creditCards: CreditCardAccount[];
  incomeSources: IncomeSource[];
  savingsStartingBalance?: SavingsStartingBalance | null;
  savingsAccount?: SavingsAccountInfo | null;
}

export interface RestorePreview {
  exportedAt: string;
  currencyCode: string;
  currentTransactions: number;
  incomingTransactions: number;
  transactionsToAdd: number;
  duplicateTransactions: number;
  categoriesToAdd: number;
  budgetsToAdd: number;
  goalsToAdd: number;
  correctionsToAdd: number;
  accountsToAdd: number;
  reviewItemsToAdd: number;
  relationshipsInFile: number;
  missingLinksIfAdded: number;
  missingLinksIfReplaced: number;
}

export interface Assessment {
  type: TransactionType;
  categoryID: string | null;
  transferSubtype: TransferSubtype | null;
  method: PaymentMethod;
  merchant: string;
  flags: AccountingFlags;
  requiresReview: boolean;
  requiresOriginalLink: boolean;
  reasons: string[];
  recurringTransactionIdentifier: string | null;
  subcategory: string | null;
  learningKey: string;
}

export const LEDGER_SCHEMA_VERSION = 2;
export const LEDGER_EDITION = "personal-local";
export const LEGACY_LEDGER_EDITION = "personal-iphone";
export const ENGINE_VERSION = "0.1.0";
export const MONEY_UNIT = "paise";
