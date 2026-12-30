import { normalizeSalaryDay } from "./calendar";
import { CategoryCatalog } from "./category";
import { findDuplicate } from "./duplicates";
import { makeOwnAccount } from "./ownAccount";
import type {
  OwnAccount,
  PersonalDeviceSettings,
  PersonalLedgerState,
  RestorePreview,
  Transaction,
} from "./types";
import { LEDGER_EDITION, LEDGER_SCHEMA_VERSION, LEGACY_LEDGER_EDITION } from "./types";
import { accountingFlags } from "./accounting";
import { CategoryID } from "./category";

export class PersonalLedgerError extends Error {
  code: "unsupportedSchema" | "unsupportedEdition" | "unsupportedCurrency" | "invalidPayload";
  constructor(code: PersonalLedgerError["code"], message: string) {
    super(message);
    this.code = code;
    this.name = "PersonalLedgerError";
  }
}

export function defaultSettings(): PersonalDeviceSettings {
  return {
    edition: LEDGER_EDITION,
    currencyCode: "INR",
    faceIDLockEnabled: false,
    remindersEnabled: false,
    onboardingComplete: false,
    demoModeEnabled: false,
    salaryDay: 28,
    cashReminderTime: "20:00",
  };
}

export function emptyLedger(exportedAt: string): PersonalLedgerState {
  return {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    edition: LEDGER_EDITION,
    exportedAt,
    transactions: [],
    reviewItems: [],
    categories: CategoryCatalog.standard().categories,
    merchantCorrections: [],
    budgets: [],
    goals: [],
    settings: defaultSettings(),
    ownAccounts: [],
    recurringRules: [],
    creditCards: [],
    incomeSources: [],
    savingsStartingBalance: null,
    savingsAccount: null,
  };
}

export function normalizeLedger(state: PersonalLedgerState): PersonalLedgerState {
  const base = emptyLedger(state.exportedAt || new Date().toISOString());
  const existingCategories = state.categories?.length ? [...state.categories] : [...base.categories];
  const existingIds = new Set(existingCategories.map((c) => c.id));
  for (const std of base.categories) {
    if (!existingIds.has(std.id)) existingCategories.push(std);
  }
  const migrateTransaction = (raw: Transaction): Transaction => {
    const legacyCategory = raw.categoryID;
    const inferredSubtype =
      raw.transferSubtype ??
      (legacyCategory === CategoryID.creditCardPayment ? "creditCardPayment" :
        legacyCategory === CategoryID.cashWithdrawal ? "cashWithdrawal" :
          legacyCategory === CategoryID.transfers ? "ownAccount" : null);
    const categoryID = raw.transactionType === "Expense" ? legacyCategory ?? CategoryID.uncategorized : null;
    const transferSubtype = raw.transactionType === "Transfer" ? inferredSubtype ?? "ownAccount" : null;
    return {
      ...raw,
      categoryID,
      transferSubtype,
      flags: accountingFlags(raw.transactionType, raw.paymentMethod, raw.amountPaise, transferSubtype),
    };
  };
  const transactions = (state.transactions ?? []).map(migrateTransaction);
  const migratedByID = new Map(transactions.map((txn) => [txn.id, txn]));
  const reviewItems = (state.reviewItems ?? []).map((item) => ({
    ...item,
    transaction: migratedByID.get(item.transaction.id) ?? migrateTransaction(item.transaction),
  }));
  return {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    edition: state.edition === LEGACY_LEDGER_EDITION || !state.edition ? LEDGER_EDITION : state.edition,
    exportedAt: state.exportedAt || base.exportedAt,
    categories: existingCategories,
    recurringRules: state.recurringRules ?? [],
    creditCards: state.creditCards ?? [],
    incomeSources: state.incomeSources ?? [],
    savingsStartingBalance: state.savingsStartingBalance ?? null,
    savingsAccount: state.savingsAccount ?? null,
    transactions,
    reviewItems,
    merchantCorrections: state.merchantCorrections ?? [],
    budgets: state.budgets ?? [],
    goals: state.goals ?? [],
    ownAccounts: state.ownAccounts ?? [],
    settings: {
      ...base.settings,
      ...state.settings,
      salaryDay: normalizeSalaryDay(state.settings?.salaryDay),
      cashReminderEnabled:
        typeof state.settings?.cashReminderEnabled === "boolean"
          ? state.settings.cashReminderEnabled
          : undefined,
      cashReminderTime:
        typeof state.settings?.cashReminderTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(state.settings.cashReminderTime)
          ? state.settings.cashReminderTime
          : "20:00",
      edition: state.settings?.edition === LEGACY_LEDGER_EDITION || !state.settings?.edition ? LEDGER_EDITION : state.settings.edition,
    },
  };
}

export function validatePersonalEdition(state: PersonalLedgerState): PersonalLedgerState {
  state = normalizeLedger(state);
  if (state.schemaVersion !== LEDGER_SCHEMA_VERSION) {
    throw new PersonalLedgerError("unsupportedSchema", "This backup was written by a different ledger version.");
  }
  if (state.edition !== LEDGER_EDITION || state.settings.edition !== LEDGER_EDITION) {
    throw new PersonalLedgerError("unsupportedEdition", "This backup is not a personal ledger.");
  }
  if (state.settings.currencyCode !== "INR") {
    throw new PersonalLedgerError("unsupportedCurrency", "This personal edition keeps amounts in INR only.");
  }
  for (const transaction of state.transactions) {
    if (!Number.isInteger(transaction.amountPaise) || transaction.amountPaise < 0) {
      throw new PersonalLedgerError("invalidPayload", "The backup payload failed validation.");
    }
    if (transaction.currencyCode !== "INR") {
      throw new PersonalLedgerError("unsupportedCurrency", "This personal edition keeps amounts in INR only.");
    }
    if (transaction.confidenceMilli < 0 || transaction.confidenceMilli > 1000) {
      throw new PersonalLedgerError("invalidPayload", "The backup payload failed validation.");
    }
  }
  if (state.savingsStartingBalance) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(state.savingsStartingBalance.asOfDate) || !Number.isInteger(state.savingsStartingBalance.amountPaise)) {
      throw new PersonalLedgerError("invalidPayload", "The backup payload failed validation.");
    }
  }
  for (const account of state.ownAccounts) {
    if (
      makeOwnAccount({
        id: account.id,
        label: account.label,
        accountLast4: account.accountLast4,
        upiID: account.upiID,
        kind: account.kind,
      }) == null
    ) {
      throw new PersonalLedgerError("invalidPayload", "The backup payload failed validation.");
    }
  }
  return state;
}

function normalized(reference: string | null): string | null {
  if (reference == null) return null;
  const value = reference.trim().toUpperCase();
  return value.length === 0 ? null : value;
}

function isDuplicate(candidate: Transaction, existing: Transaction[]): boolean {
  if (existing.some((item) => item.id === candidate.id)) return true;
  const reference = normalized(candidate.bankReferenceID);
  if (
    reference &&
    existing.some((item) => normalized(item.bankReferenceID) === reference && item.direction === candidate.direction)
  ) {
    return true;
  }
  return findDuplicate(candidate, existing) != null;
}

function ownsEquivalent(account: OwnAccount, existing: OwnAccount[]): boolean {
  return existing.some(
    (other) =>
      other.id === account.id ||
      (account.accountLast4 != null && other.accountLast4 === account.accountLast4) ||
      (account.upiID != null && other.upiID?.toLowerCase() === account.upiID.toLowerCase()),
  );
}

function budgetKey(budget: { month: { year: number; month: number } }): string {
  return `${budget.month.year}-${budget.month.month}`;
}

function countAdded<T>(current: T[], incoming: T[]): number {
  const existing = new Set(current);
  return incoming.filter((item) => !existing.has(item)).length;
}

function relationshipCount(transactions: Transaction[]): number {
  return transactions.reduce((count, transaction) => {
    return (
      count +
      (transaction.linkedTransactionID == null ? 0 : 1) +
      (transaction.voidedByTransactionID == null ? 0 : 1) +
      (transaction.transferGroupingIdentifier ? 1 : 0)
    );
  }, 0);
}

function missingLinks(transactions: Transaction[]): number {
  const ids = new Set(transactions.map((item) => item.id));
  return transactions.reduce((count, transaction) => {
    let missing = count;
    if (transaction.linkedTransactionID && !ids.has(transaction.linkedTransactionID)) missing += 1;
    if (transaction.voidedByTransactionID && !ids.has(transaction.voidedByTransactionID)) missing += 1;
    return missing;
  }, 0);
}

function merge(current: PersonalLedgerState, incoming: PersonalLedgerState): PersonalLedgerState {
  const transactions = [...current.transactions];
  const sortedIncoming = [...incoming.transactions].sort((a, b) => a.id.localeCompare(b.id));
  for (const candidate of sortedIncoming) {
    if (!isDuplicate(candidate, transactions)) transactions.push(candidate);
  }

  const categories = [...current.categories];
  const categoryIDs = new Set(categories.map((item) => item.id));
  for (const category of incoming.categories) {
    if (!categoryIDs.has(category.id)) categories.push(category);
  }

  const budgets = [...current.budgets];
  const budgetKeys = new Set(budgets.map(budgetKey));
  for (const budget of incoming.budgets) {
    if (!budgetKeys.has(budgetKey(budget))) budgets.push(budget);
  }

  const goals = [...current.goals];
  const goalIDs = new Set(goals.map((item) => item.id));
  for (const goal of incoming.goals) {
    if (!goalIDs.has(goal.id)) goals.push(goal);
  }

  const recurringRules = [...(current.recurringRules ?? [])];
  const recurringIDs = new Set(recurringRules.map((item) => item.id));
  for (const rule of incoming.recurringRules ?? []) {
    if (!recurringIDs.has(rule.id)) recurringRules.push(rule);
  }

  const creditCards = mergeById(current.creditCards, incoming.creditCards);

  const corrections = [...current.merchantCorrections];
  const correctionKeys = new Set(corrections.map((item) => item.merchantKey));
  const incomeSources = mergeById(current.incomeSources, incoming.incomeSources);
  const savingsStartingBalance = incoming.savingsStartingBalance ?? current.savingsStartingBalance ?? null;
  const savingsAccount = incoming.savingsAccount ?? current.savingsAccount ?? null;
  for (const correction of incoming.merchantCorrections) {
    if (!correctionKeys.has(correction.merchantKey)) corrections.push(correction);
  }

  const accounts = [...current.ownAccounts];
  for (const account of incoming.ownAccounts) {
    if (!ownsEquivalent(account, accounts)) accounts.push(account);
  }

  const reviews = [...current.reviewItems];
  const reviewIDs = new Set(reviews.map((item) => item.id));
  const transactionIDs = new Set(transactions.map((item) => item.id));
  for (const item of incoming.reviewItems) {
    if (reviewIDs.has(item.id) || transactionIDs.has(item.id) || isDuplicate(item.transaction, transactions)) continue;
    reviews.push(item);
  }

  return {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    edition: LEDGER_EDITION,
    exportedAt: incoming.exportedAt,
    transactions,
    reviewItems: reviews,
    categories,
    merchantCorrections: corrections,
    budgets,
    goals,
    settings: current.settings,
    ownAccounts: accounts,
    recurringRules,
    creditCards,
    incomeSources,
    savingsStartingBalance,
    savingsAccount,
  };
}

function mergeById<T extends { id: string }>(current: T[] | undefined, incoming: T[] | undefined): T[] {
  const rows = [...(current ?? [])];
  const ids = new Set(rows.map((item) => item.id));
  for (const item of incoming ?? []) {
    if (!ids.has(item.id)) rows.push(item);
  }
  return rows;
}

export function previewRestore(current: PersonalLedgerState, incoming: PersonalLedgerState): RestorePreview {
  const left = validatePersonalEdition(current);
  const right = validatePersonalEdition(incoming);
  const merged = merge(left, right);
  return {
    exportedAt: right.exportedAt,
    currencyCode: right.settings.currencyCode,
    currentTransactions: left.transactions.length,
    incomingTransactions: right.transactions.length,
    transactionsToAdd: merged.transactions.length - left.transactions.length,
    duplicateTransactions: right.transactions.length - (merged.transactions.length - left.transactions.length),
    categoriesToAdd: countAdded(
      left.categories.map((item) => item.id),
      right.categories.map((item) => item.id),
    ),
    budgetsToAdd: countAdded(left.budgets.map(budgetKey), right.budgets.map(budgetKey)),
    goalsToAdd: countAdded(
      left.goals.map((item) => item.id),
      right.goals.map((item) => item.id),
    ),
    correctionsToAdd: countAdded(
      left.merchantCorrections.map((item) => item.merchantKey),
      right.merchantCorrections.map((item) => item.merchantKey),
    ),
    accountsToAdd: merged.ownAccounts.length - left.ownAccounts.length,
    reviewItemsToAdd: merged.reviewItems.length - left.reviewItems.length,
    relationshipsInFile: relationshipCount(right.transactions),
    missingLinksIfAdded: missingLinks(merged.transactions),
    missingLinksIfReplaced: missingLinks(right.transactions),
  };
}

export function addingNewRecords(current: PersonalLedgerState, incoming: PersonalLedgerState): PersonalLedgerState {
  return merge(validatePersonalEdition(current), validatePersonalEdition(incoming));
}

export function replacingAll(incoming: PersonalLedgerState): PersonalLedgerState {
  return validatePersonalEdition(incoming);
}
