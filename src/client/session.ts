import { CategoryCatalog } from "../core/category";
import { indiaDateString, indiaParts, nowIso, yearMonthContaining } from "../core/calendar";
import { affectsTotals } from "../core/types";
import { carriedForwardBudget } from "../core/planning";
import { DEMO_IDS, demoLedger } from "../core/demo";
import { newId } from "../core/ids";
import { addingNewRecords, emptyLedger, normalizeLedger, previewRestore, replacingAll } from "../core/ledger";
import { makeOwnAccount } from "../core/ownAccount";
import { IngestionPipeline } from "../core/pipeline";
import { advanceRecurringDate, dueRecurringDates } from "../core/recurring";
import {
  InMemoryMerchantCategoryStore,
  InMemoryOwnAccountRegistry,
  InMemoryReviewQueue,
  InMemoryTransactionRepository,
} from "../core/stores";
import type {
  IngestionOutcome,
  CategoryGroup,
  CreditCardAccount,
  ManualCashEntry,
  ManualEntry,
  PaymentMethod,
  PersonalLedgerState,
  RecurrenceFrequency,
  RecurringRule,
  RestorePreview,
  TransactionType,
  TransferSubtype,
} from "../core/types";
import { exportBackup, restoreBackup } from "../data/backup";
import { loadLedger, saveLedger } from "./storage";

export class LedgerSession {
  state: PersonalLedgerState;
  repository = new InMemoryTransactionRepository();
  learning = new InMemoryMerchantCategoryStore();
  accounts = new InMemoryOwnAccountRegistry();
  reviews = new InMemoryReviewQueue();
  pipeline: IngestionPipeline;
  lastSaveError: string | null = null;

  constructor(state: PersonalLedgerState) {
    this.state = state;
    this.pipeline = this.makePipeline();
    this.hydrate(state);
  }

  static async open(forceRefresh = false): Promise<LedgerSession> {
    return LedgerSession.fromState(await loadLedger(forceRefresh));
  }

  /** Build the app session from data returned by an already-authenticated request. */
  static async fromState(state: PersonalLedgerState): Promise<LedgerSession> {
    const session = new LedgerSession(state);
    const carriedBudget = carriedForwardBudget(session.state.budgets, yearMonthContaining(nowIso()));
    if (carriedBudget) session.state.budgets.push(carriedBudget);
    if (session.applyDueRecurring() > 0 || carriedBudget) await session.persist();
    if (state.settings?.demoModeEnabled) session.setDemoMode(true);
    return session;
  }

  snapshot(): PersonalLedgerState {
    return {
      schemaVersion: this.state.schemaVersion,
      edition: this.state.edition,
      exportedAt: new Date().toISOString(),
      transactions: this.repository.all(),
      reviewItems: this.reviews.pending(),
      categories: this.state.categories,
      merchantCorrections: this.learning.allCorrections(),
      budgets: this.state.budgets,
      goals: this.state.goals,
      settings: this.state.settings,
      ownAccounts: this.accounts.accounts(),
      recurringRules: this.state.recurringRules ?? [],
      creditCards: this.state.creditCards ?? [],
      incomeSources: this.state.incomeSources ?? [],
      savingsStartingBalance: this.state.savingsStartingBalance ?? null,
      savingsAccount: this.state.savingsAccount ?? null,
    };
  }

  /** The user's real ledger, set aside while demo mode is showing sample data. */
  private realState: PersonalLedgerState | null = null;

  get isDemo(): boolean {
    return this.realState != null;
  }

  async persist(): Promise<void> {
    this.state = this.snapshot();
    try {
      await saveLedger(this.realState ?? this.state);
      this.lastSaveError = null;
    } catch {
      this.lastSaveError = "MoneyTracker data could not be saved. Nothing was uploaded.";
    }
  }

  setSavingsAccount(bankName: string, last4: string): string | null {
    const name = bankName.trim();
    const digits = last4.trim();
    if (!name && !digits) {
      this.state.savingsAccount = null;
      return null;
    }
    if (digits && !/^\d{4}$/.test(digits)) return "Use exactly 4 digits for the account number.";
    this.state.savingsAccount = { bankName: name || "Savings account", last4: digits || null };
    return null;
  }

  setDisplayName(name: string): void {
    const trimmed = name.trim();
    this.state.settings.displayName = trimmed ? trimmed : null;
  }

  setLiquidGlass(enabled: boolean): void {
    this.state.settings.liquidGlassEnabled = enabled;
  }

  setCashReminderEnabled(enabled: boolean): void {
    this.state.settings.cashReminderEnabled = enabled;
  }

  setCashReminderTime(time: string): void {
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      this.state.settings.cashReminderTime = time;
    }
  }

  addCash(entry: ManualCashEntry): IngestionOutcome {
    return this.pipeline.ingestCash(entry);
  }

  addManual(entry: ManualEntry): IngestionOutcome {
    // A generic Credit Card selection can be linked automatically when there
    // is only one configured card. Multiple cards require an explicit choice.
    const cardLast4 =
      entry.paymentMethod === "Credit Card" && !entry.cardLast4 && this.state.creditCards.length === 1
        ? this.state.creditCards[0].last4
        : entry.cardLast4;
    const manualEntry = {
      ...entry,
      cardLast4,
      ...(entry.categoryID === "credit-card-payment" && cardLast4
        ? { transactionType: "Transfer" as const }
        : {}),
    };
    return this.pipeline.ingestManual(manualEntry);
  }

  updateTransaction(
    id: string,
    patch: {
      amountPaise?: number;
      merchant?: string;
      categoryID?: string | null;
      transferSubtype?: TransferSubtype | null;
      transactionType?: TransactionType;
      paymentMethod?: PaymentMethod;
      transactionDate?: string;
      notes?: string | null;
      cardLast4?: string | null;
    },
  ) {
    return this.pipeline.updateTransaction(id, patch);
  }

  /** Savings-account transactions only (no card spends or card bill payments). */
  savingsTransactions() {
    return this.visibleTransactions().filter((txn) => txn.paymentMethod !== "Credit Card" && txn.cardLast4 == null);
  }

  /** Sets (or clears, with null) the starting balance for the savings account on a specific date (YYYY-MM-DD). */
  setSavingsStartingBalance(asOfDate: string | null, amountPaise: number | null): void {
    if (!asOfDate || amountPaise == null) {
      this.state.savingsStartingBalance = null;
      return;
    }
    this.state.savingsStartingBalance = { asOfDate, amountPaise };
  }

  /**
   * Current Savings Bank (SB) balance available:
   * starting balance on `asOfDate` + net bank cash flow of all confirmed
   * savings-account transactions on or after `asOfDate`.
   */
  savingsBalanceAvailable(): {
    asOfDate: string;
    startingBalancePaise: number;
    movementPaise: number;
    availablePaise: number;
  } | null {
    const start = this.state.savingsStartingBalance;
    if (!start) return null;
    // Keep the original debit in the cash ledger even when a reversal voids it
    // for spending totals. The reversal contributes its own credit on its date.
    // This preserves correct balances for opening dates before or between the pair.
    let movementPaise = 0;
    for (const txn of this.savingsTransactions()) {
      if (txn.reviewStatus !== "confirmed" || indiaDateString(txn.transactionDate) < start.asOfDate) continue;
      movementPaise += txn.flags.householdCashFlowPaise;
    }
    return {
      asOfDate: start.asOfDate,
      startingBalancePaise: start.amountPaise,
      movementPaise,
      availablePaise: start.amountPaise + movementPaise,
    };
  }

  cardSpendPaise(last4: string, fromMs: number, toMs: number): number {
    // Spending is gross purchases; refunds and payments affect outstanding balance,
    // not the historical spend total.
    return this.cardSummary(last4, fromMs, toMs).spentPaise;
  }

  cardSummary(last4: string, fromMs: number, toMs: number): { spentPaise: number; paidPaise: number; balancePaise: number } {
    let spentPaise = 0;
    let paidPaise = 0;
    for (const txn of this.visibleTransactions()) {
      if (txn.cardLast4 !== last4) continue;
      const at = Date.parse(txn.transactionDate);
      if (at < fromMs || at > toMs) continue;
      if (txn.direction === "credit" || txn.transactionType === "Refund" || txn.transactionType === "Income" || txn.flags.isLiabilitySettlement) {
        paidPaise += txn.amountPaise;
      } else if (txn.flags.countsAsConsumptionExpense || txn.direction === "debit") {
        spentPaise += txn.amountPaise;
      }
    }
    return { spentPaise, paidPaise, balancePaise: Math.max(0, spentPaise - paidPaise) };
  }

  /**
   * With a statement on file: outstanding = total due − payments since, and
   * current balance = total due + spends since − payments/credits since.
   * Without one, everything recorded on the card is netted.
   */
  cardStatus(card: CreditCardAccount): CardStatus {
    const hasStatement = card.statementDate != null && card.statementDuePaise != null;
    const sinceMs = hasStatement ? Date.parse(card.statementDate as string) + 12 * 3_600_000 : 0;
    const since = this.cardSummary(card.last4, sinceMs, Number.MAX_SAFE_INTEGER);
    const due = hasStatement ? (card.statementDuePaise as number) : 0;
    const currentBalancePaise = Math.max(0, due + since.spentPaise - since.paidPaise);
    return {
      hasStatement,
      statementDuePaise: hasStatement ? due : null,
      outstandingPaise: hasStatement ? Math.max(0, due - since.paidPaise) : null,
      currentBalancePaise,
      availablePaise: Math.max(0, card.limitPaise - currentBalancePaise),
      spentSincePaise: since.spentPaise,
      paidSincePaise: since.paidPaise,
    };
  }

  recordCardStatement(
    cardID: string,
    input: { periodEnd: string; duePaise: number; estimated: boolean; dueDate: string | null },
  ): void {
    this.state.creditCards = (this.state.creditCards ?? []).map((card) => {
      if (card.id !== cardID) return card;
      const existing = [...(card.statements ?? [])];
      if (card.statementDate && card.statementDuePaise != null && !existing.some((item) => item.statementDate === card.statementDate)) {
        existing.push({
          statementDate: card.statementDate,
          dueDate: card.dueDate ?? null,
          totalDuePaise: card.statementDuePaise,
          estimated: Boolean(card.statementDueEstimated),
        });
      }
      const nextRecord = {
        statementDate: input.periodEnd,
        dueDate: input.dueDate,
        totalDuePaise: input.duePaise,
        estimated: input.estimated,
      };
      const statements = [
        ...existing.filter((item) => item.statementDate !== input.periodEnd),
        nextRecord,
      ].sort((a, b) => Date.parse(b.statementDate) - Date.parse(a.statementDate));

      if (card.statementDate && Date.parse(card.statementDate) > Date.parse(input.periodEnd)) {
        return { ...card, statements };
      }
      const billDay = Math.min(28, Math.max(1, indiaParts(input.periodEnd).day));
      return {
        ...card,
        billingDay: billDay,
        statementDate: input.periodEnd,
        statementDuePaise: input.duePaise,
        statementDueEstimated: input.estimated,
        dueDate: input.dueDate,
        statements,
      };
    });
  }

  /** Deletes credit card transactions, their pending reviews, and imported card statement balances. */
  clearCardTransactions(): number {
    const isCardTxn = (txn: { paymentMethod: PaymentMethod; cardLast4?: string | null }) =>
      txn.paymentMethod === "Credit Card" || txn.cardLast4 != null;
    const all = this.repository.all();
    const removed = all.filter((txn) => !DEMO_IDS.includes(txn.id) && isCardTxn(txn)).length;
    const keep = all.filter((txn) => !isCardTxn(txn));
    const keepIds = new Set(keep.map((txn) => txn.id));
    this.repository.replaceAll(keep);
    this.reviews.replace(this.reviews.pending().filter((item) => keepIds.has(item.id)));
    this.state.creditCards = (this.state.creditCards ?? []).map((card) => ({
      ...card,
      statementDate: null,
      statementDuePaise: null,
      statementDueEstimated: false,
      dueDate: null,
      statements: [],
    }));
    return removed;
  }

  /** Deletes savings/bank account transactions and their pending reviews; credit card data stays. */
  clearAccountTransactions(): number {
    const isCardTxn = (txn: { paymentMethod: PaymentMethod; cardLast4?: string | null }) =>
      txn.paymentMethod === "Credit Card" || txn.cardLast4 != null;
    const all = this.repository.all();
    const removed = all.filter((txn) => !DEMO_IDS.includes(txn.id) && !isCardTxn(txn)).length;
    const keep = all.filter((txn) => isCardTxn(txn));
    const keepIds = new Set(keep.map((txn) => txn.id));
    this.repository.replaceAll(keep);
    this.reviews.replace(this.reviews.pending().filter((item) => keepIds.has(item.id)));
    this.state.savingsStartingBalance = null;
    return removed;
  }

  /** Deletes every transaction and pending review; cards, categories and learned merchants stay. */
  clearAllTransactions(): number {
    const count = this.repository.all().filter((txn) => !DEMO_IDS.includes(txn.id)).length;
    this.repository.replaceAll([]);
    this.reviews.replace([]);
    this.state.settings.demoModeEnabled = false;
    this.state.creditCards = (this.state.creditCards ?? []).map((card) => ({
      ...card,
      statementDate: null,
      statementDuePaise: null,
      statementDueEstimated: false,
      dueDate: null,
      statements: [],
    }));
    this.state.savingsStartingBalance = null;
    return count;
  }

  deleteTransaction(id: string): void {
    this.pipeline.deleteTransaction(id);
  }

  addCustomCategory(name: string, group: CategoryGroup) {
    const catalog = new CategoryCatalog(this.state.categories);
    const category = catalog.addCustom(name, group);
    this.state.categories = catalog.categories;
    this.pipeline = this.makePipeline();
    return category;
  }

  deleteCustomCategory(id: string): string | null {
    const category = this.state.categories.find((item) => item.id === id);
    if (!category?.isCustom) return "Only a custom category can be removed.";
    if (this.repository.all().some((txn) => txn.categoryID === id)) {
      return "Move or delete entries in this category first.";
    }
    this.state.categories = this.state.categories.filter((item) => item.id !== id);
    this.pipeline = this.makePipeline();
    return null;
  }

  addRecurringRule(input: {
    amountPaise: number;
    merchant: string;
    categoryID: string;
    transactionType: TransactionType;
    paymentMethod: PaymentMethod;
    notes: string | null;
    frequency: RecurrenceFrequency;
    nextDate: string;
  }): RecurringRule {
    const rule: RecurringRule = { id: newId(), active: true, ...input };
    this.state.recurringRules = [...(this.state.recurringRules ?? []), rule];
    return rule;
  }

  setRecurringActive(id: string, active: boolean): void {
    this.state.recurringRules = (this.state.recurringRules ?? []).map((rule) => (rule.id === id ? { ...rule, active } : rule));
  }

  deleteRecurringRule(id: string): void {
    this.state.recurringRules = (this.state.recurringRules ?? []).filter((rule) => rule.id !== id);
  }

  applyDueRecurring(today = nowIso()): number {
    let created = 0;
    const nextRules: RecurringRule[] = [];
    for (const rule of this.state.recurringRules ?? []) {
      const dates = dueRecurringDates(rule, today);
      let nextDate = rule.nextDate;
      for (const date of dates) {
        const outcome = this.pipeline.ingestManual({
          amountPaise: rule.amountPaise,
          currencyCode: "INR",
          merchant: rule.merchant,
          categoryID: rule.categoryID,
          transactionType: rule.transactionType,
          paymentMethod: rule.paymentMethod,
          transactionDate: date,
          notes: rule.notes,
        });
        if (outcome.kind === "confirmed" || outcome.kind === "needsReview") created += 1;
        nextDate = advanceRecurringDate(date, rule.frequency);
      }
      nextRules.push({ ...rule, nextDate });
    }
    this.state.recurringRules = nextRules;
    return created;
  }

  confirm(id: string, categoryID?: string) {
    return this.pipeline.confirm(id, categoryID ? { categoryID } : {});
  }

  addOwnAccount(last4: string, upi: string | null): string | null {
    const account = makeOwnAccount({
      label: "My account",
      accountLast4: last4.trim().length === 0 ? null : last4.trim(),
      upiID: upi && upi.trim().length > 0 ? upi.trim() : null,
      kind: "bank",
    });
    if (!account) return "Use only the last 4 digits, or a UPI id such as name@bank.";
    this.accounts.add(account);
    return null;
  }

  visibleTransactions() {
    return this.repository.all().filter((txn) => !DEMO_IDS.includes(txn.id));
  }

  /**
   * Demo mode swaps in a separate sample ledger. The real ledger is kept aside
   * and is the only thing persisted, so demo edits never reach the database.
   */
  setDemoMode(enabled: boolean): void {
    if (enabled && !this.realState) {
      const real = this.snapshot();
      this.realState = {
        ...real,
        transactions: real.transactions.filter((txn) => !DEMO_IDS.includes(txn.id)),
        settings: { ...real.settings, demoModeEnabled: true },
      };
      this.hydrate(demoLedger(this.realState));
    } else if (!enabled && this.realState) {
      const real = { ...this.realState, settings: { ...this.realState.settings, demoModeEnabled: false } };
      this.realState = null;
      this.hydrate(real);
    } else if (!enabled) {
      this.state.settings.demoModeEnabled = false;
    }
  }

  async exportEncrypted(password: string): Promise<Uint8Array> {
    return exportBackup(this.realState ?? this.snapshot(), password);
  }

  async inspectBackup(archive: Uint8Array, password: string): Promise<RestorePreview> {
    const incoming = await restoreBackup(archive, password);
    return previewRestore(this.realState ?? this.snapshot(), incoming);
  }

  async restore(archive: Uint8Array, password: string, replaceAll: boolean): Promise<void> {
    const incoming = await restoreBackup(archive, password);
    if (this.realState) this.setDemoMode(false);
    const next = replaceAll ? replacingAll(incoming) : addingNewRecords(this.snapshot(), incoming);
    this.hydrate(next);
    await this.persist();
  }

  private makePipeline(): IngestionPipeline {
    return new IngestionPipeline({
      catalog: new CategoryCatalog(this.state.categories.length > 0 ? this.state.categories : CategoryCatalog.standard().categories),
      learning: this.learning,
      accounts: this.accounts,
      repository: this.repository,
      reviewQueue: this.reviews,
    });
  }

  private hydrate(state: PersonalLedgerState): void {
    this.state = normalizeLedger(state.categories?.length ? state : { ...emptyLedger(new Date().toISOString()), ...state });
    this.repository.replaceAll(state.transactions ?? []);
    this.learning.replace(state.merchantCorrections ?? []);
    this.accounts.replace(state.ownAccounts ?? []);
    this.reviews.replace(state.reviewItems ?? []);
    this.pipeline = this.makePipeline();
  }
}

export interface CardStatus {
  hasStatement: boolean;
  statementDuePaise: number | null;
  outstandingPaise: number | null;
  currentBalancePaise: number;
  availablePaise: number;
  spentSincePaise: number;
  paidSincePaise: number;
}

export function newGoalId(): string {
  return newId();
}
