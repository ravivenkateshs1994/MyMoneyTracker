import { CategoryCatalog } from "../core/category";
import { nowIso } from "../core/calendar";
import { DEMO_IDS, demoTransactions } from "../core/demo";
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
  ManualCashEntry,
  ManualEntry,
  PaymentMethod,
  PersonalLedgerState,
  RecurrenceFrequency,
  RecurringRule,
  RestorePreview,
  TransactionType,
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

  static async open(): Promise<LedgerSession> {
    const state = await loadLedger();
    const session = new LedgerSession(state);
    if (session.applyDueRecurring() > 0) await session.persist();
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
      emis: this.state.emis ?? [],
      bills: this.state.bills ?? [],
      splitGroups: this.state.splitGroups ?? [],
      splitExpenses: this.state.splitExpenses ?? [],
      lentBorrowed: this.state.lentBorrowed ?? [],
      incomeSources: this.state.incomeSources ?? [],
      trips: this.state.trips ?? [],
    };
  }

  async persist(): Promise<void> {
    this.state = this.snapshot();
    try {
      await saveLedger(this.state);
      this.lastSaveError = null;
    } catch {
      this.lastSaveError = "The local ledger file could not be saved. Nothing was uploaded.";
    }
  }

  addCash(entry: ManualCashEntry): IngestionOutcome {
    return this.pipeline.ingestCash(entry);
  }

  addManual(entry: ManualEntry): IngestionOutcome {
    return this.pipeline.ingestManual(entry);
  }

  updateTransaction(
    id: string,
    patch: {
      amountPaise?: number;
      merchant?: string;
      categoryID?: string;
      transactionType?: TransactionType;
      paymentMethod?: PaymentMethod;
      transactionDate?: string;
      notes?: string | null;
      cardLast4?: string | null;
    },
  ) {
    return this.pipeline.updateTransaction(id, patch);
  }

  cardSpendPaise(last4: string, fromMs: number, toMs: number): number {
    return this.visibleTransactions()
      .filter((txn) => {
        const at = Date.parse(txn.transactionDate);
        return txn.cardLast4 === last4 && txn.flags.countsAsConsumptionExpense && at >= fromMs && at <= toMs;
      })
      .reduce((sum, txn) => sum + txn.amountPaise, 0);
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
    const all = this.repository.all();
    if (this.state.settings.demoModeEnabled) {
      const demos = all.filter((txn) => DEMO_IDS.includes(txn.id));
      return demos.length > 0 ? demos : demoTransactions();
    }
    return all.filter((txn) => !DEMO_IDS.includes(txn.id));
  }

  setDemoMode(enabled: boolean): void {
    if (enabled) {
      for (const transaction of demoTransactions()) this.repository.upsert(transaction);
    } else {
      for (const id of DEMO_IDS) this.repository.delete(id);
    }
    this.state.settings.demoModeEnabled = enabled;
  }

  async exportEncrypted(password: string): Promise<Uint8Array> {
    return exportBackup(this.snapshot(), password);
  }

  async inspectBackup(archive: Uint8Array, password: string): Promise<RestorePreview> {
    const incoming = await restoreBackup(archive, password);
    return previewRestore(this.snapshot(), incoming);
  }

  async restore(archive: Uint8Array, password: string, replaceAll: boolean): Promise<void> {
    const incoming = await restoreBackup(archive, password);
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

export function newGoalId(): string {
  return newId();
}
