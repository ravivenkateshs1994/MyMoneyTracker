import type { MerchantCategoryCorrection, OwnAccount, ReviewItem, Transaction } from "./types";

export class StoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreError";
  }
}

export interface MerchantCategoryLearningStore {
  learnedCategoryID(key: string): string | null;
  learn(merchantKey: string, categoryID: string, at: string): void;
  allCorrections(): MerchantCategoryCorrection[];
}

export interface OwnAccountProviding {
  accounts(): OwnAccount[];
  containsAccountLast4(last4: string): boolean;
  containsUPI(upiID: string): boolean;
}

export interface TransactionRepository {
  upsert(transaction: Transaction): void;
  delete(id: string): void;
  transaction(id: string): Transaction | null;
  all(): Transaction[];
}

export interface ReviewQueueStoring {
  upsert(item: ReviewItem): void;
  pending(): ReviewItem[];
  remove(id: string): void;
}

export class InMemoryTransactionRepository implements TransactionRepository {
  private items = new Map<string, Transaction>();

  upsert(transaction: Transaction): void {
    this.items.set(transaction.id, { ...transaction, flags: { ...transaction.flags } });
  }

  delete(id: string): void {
    this.items.delete(id);
  }

  transaction(id: string): Transaction | null {
    const item = this.items.get(id);
    return item ? { ...item, flags: { ...item.flags } } : null;
  }

  all(): Transaction[] {
    return Array.from(this.items.values()).map((item) => ({ ...item, flags: { ...item.flags } }));
  }

  replaceAll(transactions: Transaction[]): void {
    this.items.clear();
    for (const transaction of transactions) this.upsert(transaction);
  }
}

export class InMemoryReviewQueue implements ReviewQueueStoring {
  private items = new Map<string, ReviewItem>();

  upsert(item: ReviewItem): void {
    this.items.set(item.id, item);
  }

  pending(): ReviewItem[] {
    return Array.from(this.items.values())
      .filter((item) => item.transaction.reviewStatus === "pendingReview")
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  remove(id: string): void {
    this.items.delete(id);
  }

  replace(pendingItems: ReviewItem[]): void {
    this.items.clear();
    for (const item of pendingItems) this.items.set(item.id, item);
  }
}

export class InMemoryOwnAccountRegistry implements OwnAccountProviding {
  private stored: OwnAccount[];

  constructor(accounts: OwnAccount[] = []) {
    this.stored = accounts;
  }

  accounts(): OwnAccount[] {
    return [...this.stored];
  }

  add(account: OwnAccount): void {
    this.stored.push(account);
  }

  containsAccountLast4(last4: string): boolean {
    return this.stored.some((account) => account.accountLast4 === last4);
  }

  containsUPI(upiID: string): boolean {
    const needle = upiID.toLowerCase();
    return this.stored.some((account) => account.upiID?.toLowerCase() === needle);
  }

  replace(accounts: OwnAccount[]): void {
    this.stored = [...accounts];
  }
}

export class InMemoryMerchantCategoryStore implements MerchantCategoryLearningStore {
  private items = new Map<string, MerchantCategoryCorrection>();

  learnedCategoryID(key: string): string | null {
    return this.items.get(key)?.categoryID ?? null;
  }

  learn(merchantKey: string, categoryID: string, at: string): void {
    this.items.set(merchantKey, { merchantKey, categoryID, updatedAt: at });
  }

  allCorrections(): MerchantCategoryCorrection[] {
    return Array.from(this.items.values());
  }

  replace(corrections: MerchantCategoryCorrection[]): void {
    this.items.clear();
    for (const correction of corrections) this.items.set(correction.merchantKey, correction);
  }
}

export const DisabledEmailIngestion = {
  isEnabled: false,
  statusMessage: "Cloud email sync is disabled by default. No mailbox credentials are stored or requested.",
};
