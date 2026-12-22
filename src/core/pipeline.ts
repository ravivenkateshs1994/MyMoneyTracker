import { accountingFlags, assess } from "./accounting";
import { bestMerchantMatch, CategoryCatalog, CategoryID } from "./category";
import { findDuplicate, findReferenceConflict } from "./duplicates";
import { newId } from "./ids";
import { refundOriginal, reversalOriginal, transferCounterpart } from "./linker";
import { cleanedDisplay, merchantKey } from "./merchant";
import { extract, finalize, parseMessage } from "./parser";
import { acceptableReference } from "./privacy";
import type {
  MerchantCategoryLearningStore,
  OwnAccountProviding,
  ReviewQueueStoring,
  TransactionRepository,
} from "./stores";
import { StoreError } from "./stores";
import type {
  Assessment,
  BankMessage,
  ExtractedFields,
  IngestionOutcome,
  ManualCashEntry,
  ManualEntry,
  PaymentMethod,
  ReceiptExtraction,
  ReviewItem,
  StatementRow,
  Transaction,
  TransactionSource,
  TransactionType,
} from "./types";
import { emptyFields } from "./parser";

interface Interpretation {
  outcome: IngestionOutcome;
  additionalWrites: Transaction[];
}

export class IngestionPipeline {
  catalog: CategoryCatalog;
  learning: MerchantCategoryLearningStore;
  accounts: OwnAccountProviding;
  repository: TransactionRepository;
  reviewQueue: ReviewQueueStoring;
  now: () => string;
  autoConfirmThresholdMilli: number;

  constructor(input: {
    catalog?: CategoryCatalog;
    learning: MerchantCategoryLearningStore;
    accounts: OwnAccountProviding;
    repository: TransactionRepository;
    reviewQueue: ReviewQueueStoring;
    now?: () => string;
    autoConfirmThresholdMilli?: number;
  }) {
    this.catalog = input.catalog ?? CategoryCatalog.standard();
    this.learning = input.learning;
    this.accounts = input.accounts;
    this.repository = input.repository;
    this.reviewQueue = input.reviewQueue;
    this.now = input.now ?? (() => new Date().toISOString());
    this.autoConfirmThresholdMilli = input.autoConfirmThresholdMilli ?? 800;
  }

  currentTransactions(): Transaction[] {
    return this.repository.all();
  }

  plan(message: BankMessage, existing: Transaction[]): IngestionOutcome {
    return this.interpretMessage(message, existing).outcome;
  }

  ingest(message: BankMessage): IngestionOutcome {
    const existing = this.repository.all();
    const result = this.interpretMessage(message, existing);
    this.apply(result);
    return result.outcome;
  }

  planStatement(statement: StatementRow, existing: Transaction[]): IngestionOutcome {
    const built = makeStatementFields(statement);
    return this.interpretFields({
      fields: built.fields,
      confidenceMilli: built.confidenceMilli,
      ambiguous: built.ambiguous,
      source: "statement",
      existing,
      userEntered: false,
      forceReview: false,
      noteOverride: null,
    }).outcome;
  }

  ingestStatement(statement: StatementRow): IngestionOutcome {
    const existing = this.repository.all();
    const built = makeStatementFields(statement);
    const result = this.interpretFields({
      fields: built.fields,
      confidenceMilli: built.confidenceMilli,
      ambiguous: built.ambiguous,
      source: "statement",
      existing,
      userEntered: false,
      forceReview: false,
      noteOverride: null,
    });
    this.apply(result);
    return result.outcome;
  }

  ingestCash(entry: ManualCashEntry): IngestionOutcome {
    return this.ingestManual({ ...entry, paymentMethod: "Cash" });
  }

  ingestManual(entry: ManualEntry): IngestionOutcome {
    if (!Number.isInteger(entry.amountPaise) || entry.amountPaise <= 0) {
      return { kind: "rejected", reason: "Enter an amount greater than zero." };
    }
    if (!this.catalog.contains(entry.categoryID)) {
      return { kind: "rejected", reason: "Choose a category that exists in the catalog." };
    }
    const fields = emptyFields();
    fields.amountPaise = entry.amountPaise;
    fields.currencyCode = entry.currencyCode.toUpperCase();
    fields.merchant = entry.merchant;
    fields.transactionDate = entry.transactionDate;
    fields.dateIsExplicit = true;
    fields.paymentMethod = entry.paymentMethod;
    fields.status = "posted";
    fields.direction = entry.transactionType === "Income" || entry.transactionType === "Refund" ? "credit" : "debit";
    if (entry.categoryID === CategoryID.cashWithdrawal) fields.isCashWithdrawal = true;
    if (entry.categoryID === CategoryID.creditCardPayment) fields.isLiabilitySettlement = true;
    if (entry.categoryID === CategoryID.transfers) fields.isOwnAccountHint = true;
    if (entry.categoryID === CategoryID.sip || entry.transactionType === "Investment") fields.isInvestment = true;
    if (entry.categoryID === CategoryID.sip) fields.isSIP = true;
    if (entry.transactionType === "Income") fields.isIncomeHint = true;
    const note = entry.notes ? cleanedDisplay(entry.notes) : null;
    const existing = this.repository.all();
    const result = this.interpretFields({
      fields,
      confidenceMilli: 1000,
      ambiguous: false,
      source: "manual",
      existing,
      userEntered: true,
      forceReview: false,
      noteOverride: note === "Unknown" ? null : note,
      forcedCategoryID: entry.categoryID,
      forcedType: entry.transactionType,
    });
    this.apply(result);
    return result.outcome;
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
    },
  ): Transaction {
    const txn = this.repository.transaction(id);
    if (!txn) throw new StoreError("The transaction was not found.");
    if (patch.amountPaise != null) {
      if (!Number.isInteger(patch.amountPaise) || patch.amountPaise <= 0) {
        throw new StoreError("Enter an amount greater than zero.");
      }
      txn.amountPaise = patch.amountPaise;
    }
    if (patch.merchant != null) txn.merchant = cleanedDisplay(patch.merchant);
    if (patch.categoryID != null) {
      if (!this.catalog.contains(patch.categoryID)) throw new StoreError("Unknown category.");
      txn.categoryID = patch.categoryID;
    }
    if (patch.transactionType != null) txn.transactionType = patch.transactionType;
    if (patch.paymentMethod != null) txn.paymentMethod = patch.paymentMethod;
    if (patch.transactionDate != null) txn.transactionDate = patch.transactionDate;
    if (patch.notes !== undefined) txn.notes = patch.notes;
    txn.direction = txn.transactionType === "Income" || txn.transactionType === "Refund" ? "credit" : "debit";
    txn.flags = accountingFlags(txn.transactionType, txn.paymentMethod, txn.amountPaise, txn.categoryID);
    this.repository.upsert(txn);
    const review = this.reviewQueue.pending().find((item) => item.id === id);
    if (review) this.reviewQueue.upsert({ ...review, transaction: txn });
    if (txn.reviewStatus === "confirmed" && (txn.transactionType === "Expense" || txn.transactionType === "Investment")) {
      this.learn(txn.merchant, txn.categoryID);
    }
    return txn;
  }

  deleteTransaction(id: string): void {
    const txn = this.repository.transaction(id);
    if (!txn) throw new StoreError("The transaction was not found.");
    for (const other of this.repository.all()) {
      if (other.voidedByTransactionID === id) {
        other.voidedByTransactionID = null;
        this.repository.upsert(other);
      }
    }
    this.repository.delete(id);
    this.reviewQueue.remove(id);
  }

  ingestReceipt(receipt: ReceiptExtraction): IngestionOutcome {
    if (receipt.amountPaise == null || receipt.amountPaise <= 0) {
      return { kind: "rejected", reason: "The receipt has no amount, so nothing was stored." };
    }
    const fields = emptyFields();
    fields.amountPaise = receipt.amountPaise;
    fields.currencyCode = receipt.currencyCode.toUpperCase();
    fields.merchant = receipt.merchant;
    fields.transactionDate = receipt.transactionDate ?? this.now();
    fields.dateIsExplicit = receipt.transactionDate != null;
    fields.paymentMethod = receipt.paymentMethod ?? "Other";
    fields.direction = "debit";
    fields.status = "posted";
    const existing = this.repository.all();
    const result = this.interpretFields({
      fields,
      confidenceMilli: 400,
      ambiguous: false,
      source: "receipt",
      existing,
      userEntered: false,
      forceReview: true,
      noteOverride: "Receipt awaiting confirmation",
    });
    this.apply(result);
    return result.outcome;
  }

  confirm(
    id: string,
    options: { type?: TransactionType; categoryID?: string; paymentMethod?: PaymentMethod } = {},
  ): Transaction {
    const txn = this.repository.transaction(id);
    if (!txn) throw new StoreError("The transaction was not found.");
    if (txn.reviewStatus !== "pendingReview") {
      throw new StoreError("Only a pending transaction can be confirmed.");
    }
    if (options.type) txn.transactionType = options.type;
    if (options.categoryID) {
      if (!this.catalog.contains(options.categoryID)) throw new StoreError("Unknown category.");
      txn.categoryID = options.categoryID;
    }
    if (options.paymentMethod) txn.paymentMethod = options.paymentMethod;
    txn.flags = accountingFlags(txn.transactionType, txn.paymentMethod, txn.amountPaise, txn.categoryID);
    txn.reviewStatus = "confirmed";
    txn.confidenceMilli = Math.max(txn.confidenceMilli, this.autoConfirmThresholdMilli);
    if (txn.transactionType === "Expense" || txn.transactionType === "Investment") {
      this.learn(txn.merchant, txn.categoryID);
    }
    if (txn.transactionType === "Reversal" && txn.linkedTransactionID) {
      const original = this.repository.transaction(txn.linkedTransactionID);
      if (original && original.amountPaise === txn.amountPaise) {
        original.voidedByTransactionID = txn.id;
        this.repository.upsert(original);
      }
    }
    this.repository.upsert(txn);
    this.reviewQueue.remove(id);
    return txn;
  }

  private interpretMessage(message: BankMessage, existing: Transaction[]): Interpretation {
    const parsed = parseMessage(message);
    return this.interpretFields({
      fields: parsed.fields,
      confidenceMilli: parsed.confidenceMilli,
      ambiguous: parsed.ambiguous,
      source: message.source,
      existing,
      userEntered: false,
      forceReview: false,
      noteOverride: null,
    });
  }

  private interpretFields(input: {
    fields: ExtractedFields;
    confidenceMilli: number;
    ambiguous: boolean;
    source: TransactionSource;
    existing: Transaction[];
    userEntered: boolean;
    forceReview: boolean;
    noteOverride: string | null;
    forcedCategoryID?: string;
    forcedType?: TransactionType;
  }): Interpretation {
    const fields = input.fields;
    if (fields.sensitiveCredentialMessage) {
      return {
        outcome: {
          kind: "rejected",
          reason: "This message looks like a one-time password or card security code. It was not stored.",
        },
        additionalWrites: [],
      };
    }
    if (fields.status === "failed") {
      return {
        outcome: {
          kind: "rejected",
          reason: "The message describes a failed or declined transaction. It was not stored as spending.",
        },
        additionalWrites: [],
      };
    }
    if (fields.amountPaise == null || fields.amountPaise <= 0) {
      return { outcome: { kind: "rejected", reason: "No transaction amount was found." }, additionalWrites: [] };
    }
    const amount = fields.amountPaise;
    let confidence = input.confidenceMilli;
    if (
      input.source === "statement" &&
      !input.ambiguous &&
      !fields.ambiguousAmount &&
      !fields.ambiguousDirection &&
      fields.dateIsExplicit &&
      fields.direction != null
    ) {
      confidence = Math.min(1000, confidence + 150);
    }

    const own =
      !fields.isInvestment && !fields.isLiabilitySettlement && !fields.isCashWithdrawal && this.isOwnAccount(fields);
    const learned: Record<string, string> = {};
    for (const correction of this.learning.allCorrections()) {
      learned[correction.merchantKey] = correction.categoryID;
    }
    const assessment = assess({
      amountPaise: amount,
      direction: fields.direction,
      method: fields.paymentMethod,
      merchant: fields.merchant ?? "",
      status: fields.status,
      isLiabilitySettlement: fields.isLiabilitySettlement,
      isCashWithdrawal: fields.isCashWithdrawal,
      isInvestment: fields.isInvestment,
      isSIP: fields.isSIP,
      isOwnAccount: own,
      isP2P: fields.isP2P && !own,
      isBankCharge: fields.isBankCharge,
      isEMI: fields.isEMI,
      isIncomeHint: fields.isIncomeHint,
      ambiguousDirection: fields.ambiguousDirection,
      catalog: this.catalog,
      learnedCategoryID: (key) => learned[key] ?? null,
    });
    if (input.forcedType) assessment.type = input.forcedType;
    if (input.forcedCategoryID && this.catalog.contains(input.forcedCategoryID)) {
      assessment.categoryID = input.forcedCategoryID;
      assessment.flags = accountingFlags(assessment.type, assessment.method, amount, input.forcedCategoryID);
      assessment.requiresReview = false;
    }

    const newID = newId();
    const reasons = [...assessment.reasons];
    const amountWarning = fields.warnings.find((warning) => warning.startsWith("amounts:"));
    if (amountWarning) {
      reasons.push(`More than one amount was found (${amountWarning.slice("amounts:".length)} paise). Nothing was auto-confirmed.`);
    }
    if (fields.warnings.includes("both_debit_and_credit")) {
      reasons.push("The row has both a debit and a credit.");
    }
    if (!fields.dateIsExplicit && !input.userEntered) {
      reasons.push("No transaction date was found in the message.");
    }

    let requiresReview = assessment.requiresReview || confidence < this.autoConfirmThresholdMilli || input.ambiguous;
    // Own-account UPI is capped as P2P in the parser. Once the VPA is recognised as the user's, confirm it.
    if (own && assessment.flags.isOwnAccountTransfer && fields.dateIsExplicit && !fields.ambiguousAmount && !input.ambiguous) {
      requiresReview = assessment.requiresReview;
    }
    if (!fields.dateIsExplicit && !input.userEntered) requiresReview = true;
    if (fields.isP2P && !assessment.flags.isOwnAccountTransfer) requiresReview = true;

    let probe = this.makeTransaction({
      id: newID,
      amount,
      fields,
      assessment,
      source: input.source,
      confidence,
      status: requiresReview ? "pendingReview" : "confirmed",
      linked: null,
      group: null,
      subcategory: fields.isUPILite ? "UPI Lite" : assessment.subcategory,
      notes: input.noteOverride ?? this.notes(fields, assessment),
    });

    const duplicate = findDuplicate(probe, input.existing);
    if (duplicate) {
      const writes: Transaction[] = [];
      if (duplicate.shouldCopyReference) {
        const prior = input.existing.find((item) => item.id === duplicate.existingID);
        if (prior) {
          prior.bankReferenceID = probe.bankReferenceID;
          writes.push(prior);
        }
      }
      return { outcome: { kind: "duplicate", existingID: duplicate.existingID, candidate: probe }, additionalWrites: writes };
    }
    if (findReferenceConflict(probe, input.existing)) {
      requiresReview = true;
      reasons.push("The reference matches an existing transaction but the amount differs.");
    }

    let linked: string | null = null;
    if (assessment.type === "Refund") {
      const original = refundOriginal(amount, assessment.merchant, fields.transactionDate ?? this.now(), input.existing);
      if (original && amount <= original.amountPaise) {
        linked = original.id;
        assessment.categoryID = original.categoryID;
        assessment.flags = accountingFlags("Refund", assessment.method, amount, original.categoryID);
      } else if (refundOriginal(amount, assessment.merchant, fields.transactionDate ?? this.now(), input.existing)) {
        reasons.push("The refund is larger than the matching expense.");
      }
      const clearRefund =
        linked != null &&
        confidence >= this.autoConfirmThresholdMilli &&
        fields.dateIsExplicit &&
        !input.ambiguous &&
        !fields.ambiguousAmount;
      requiresReview = !clearRefund;
    }

    if (assessment.type === "Reversal") {
      const original = reversalOriginal(amount, assessment.merchant, fields.transactionDate ?? this.now(), input.existing);
      if (original) linked = original.id;
      const clearReversal = linked != null && fields.dateIsExplicit && !fields.ambiguousAmount && !input.ambiguous;
      requiresReview = !clearReversal;
      if (linked == null) reasons.push("No matching expense was found to reverse.");
    }

    if (input.userEntered && assessment.type !== "Refund" && assessment.type !== "Reversal") {
      requiresReview = false;
    }
    if (input.forceReview) {
      requiresReview = true;
      if (!reasons.includes("Receipt details need confirmation before they count.")) {
        reasons.push("Receipt details need confirmation before they count.");
      }
    }

    const additional: Transaction[] = [];
    let groupID: string | null = null;
    if (!requiresReview && assessment.flags.isOwnAccountTransfer) {
      const counterpart = transferCounterpart(
        amount,
        fields.direction,
        fields.transactionDate ?? this.now(),
        fields.referenceID,
        fields.sourceAccountLast4,
        fields.destinationAccountLast4,
        input.existing,
      );
      if (counterpart) {
        groupID = counterpart.transferGroupingIdentifier ?? newId();
        if (counterpart.transferGroupingIdentifier == null) {
          const updated = input.existing.find((item) => item.id === counterpart.id);
          if (updated) {
            updated.transferGroupingIdentifier = groupID;
            additional.push(updated);
          }
        }
      } else {
        groupID = newId();
      }
    }

    if (!requiresReview && assessment.type === "Reversal" && linked) {
      const original = input.existing.find((item) => item.id === linked);
      if (original) {
        original.voidedByTransactionID = newID;
        additional.push(original);
      }
    }

    const status = requiresReview ? "pendingReview" : "confirmed";
    probe = this.makeTransaction({
      id: newID,
      amount,
      fields,
      assessment,
      source: input.source,
      confidence,
      status,
      linked,
      group: groupID,
      subcategory: fields.isUPILite ? "UPI Lite" : assessment.subcategory,
      notes: input.noteOverride ?? this.notes(fields, assessment),
    });
    if (requiresReview) {
      const item: ReviewItem = {
        id: probe.id,
        transaction: probe,
        reasons: reasons.length === 0 ? ["Needs review."] : reasons,
        createdAt: this.now(),
      };
      return { outcome: { kind: "needsReview", item }, additionalWrites: additional };
    }
    return { outcome: { kind: "confirmed", transaction: probe }, additionalWrites: additional };
  }

  private apply(result: Interpretation): void {
    switch (result.outcome.kind) {
      case "confirmed":
        this.repository.upsert(result.outcome.transaction);
        break;
      case "needsReview":
        this.repository.upsert(result.outcome.item.transaction);
        this.reviewQueue.upsert(result.outcome.item);
        break;
      default:
        break;
    }
    for (const transaction of result.additionalWrites) this.repository.upsert(transaction);
  }

  private makeTransaction(input: {
    id: string;
    amount: number;
    fields: ExtractedFields;
    assessment: Assessment;
    source: TransactionSource;
    confidence: number;
    status: Transaction["reviewStatus"];
    linked: string | null;
    group: string | null;
    subcategory: string | null;
    notes: string | null;
  }): Transaction {
    if (!Number.isInteger(input.amount) || input.amount < 0) {
      throw new Error("Transaction amountPaise must be a non-negative integer.");
    }
    const note = input.notes?.trim() ?? "";
    return {
      id: input.id,
      amountPaise: input.amount,
      currencyCode: input.fields.currencyCode.toUpperCase(),
      merchant: input.assessment.merchant,
      categoryID: input.assessment.categoryID,
      subcategory: input.subcategory,
      paymentMethod: input.assessment.method,
      transactionType: input.assessment.type,
      transactionDate: input.fields.transactionDate ?? this.now(),
      createdAt: this.now(),
      bankReferenceID: input.fields.referenceID,
      source: input.source,
      confidenceMilli: Math.min(1000, Math.max(0, input.confidence)),
      reviewStatus: input.status,
      linkedTransactionID: input.linked,
      notes: note.length > 0 ? note : null,
      recurringTransactionIdentifier: input.assessment.recurringTransactionIdentifier,
      transferGroupingIdentifier: input.group,
      bankIdentifier: input.fields.bankIdentifier,
      upiID: input.fields.upiID,
      sourceAccountLast4: input.fields.sourceAccountLast4,
      destinationAccountLast4: input.fields.destinationAccountLast4,
      cardLast4: input.fields.cardLast4,
      direction: input.fields.direction,
      isUPILite: input.fields.isUPILite,
      voidedByTransactionID: null,
      flags: input.assessment.flags,
    };
  }

  private isOwnAccount(fields: ExtractedFields): boolean {
    if (fields.isOwnAccountHint) return true;
    if (fields.upiID && this.accounts.containsUPI(fields.upiID)) return true;
    const sourceOwn = fields.sourceAccountLast4 ? this.accounts.containsAccountLast4(fields.sourceAccountLast4) : false;
    const destinationOwn = fields.destinationAccountLast4
      ? this.accounts.containsAccountLast4(fields.destinationAccountLast4)
      : false;
    if (sourceOwn && destinationOwn) return true;
    if (fields.direction === "debit" && destinationOwn) return true;
    if (fields.direction === "credit" && sourceOwn) return true;
    return false;
  }

  private notes(fields: ExtractedFields, assessment: Assessment): string | null {
    const lines: string[] = [];
    if (fields.isUPILite) lines.push("UPI Lite");
    if (assessment.flags.isLiabilitySettlement) {
      lines.push("Liability settlement. Card purchases are the expense.");
    }
    if (assessment.flags.isOwnAccountTransfer) lines.push("Own-account transfer");
    if (assessment.flags.isCashWithdrawal) lines.push("Cash withdrawal is not counted as spending.");
    if (assessment.type === "Investment") lines.push("Investment contribution, not everyday spending.");
    if (assessment.type === "Reversal") lines.push("Reversal. Not a new expense.");
    if (assessment.reasons.length > 0 && assessment.requiresReview) lines.push(...assessment.reasons);
    if (lines.length === 0) return null;
    return lines.join(" ");
  }

  private learn(merchant: string, categoryID: string): void {
    const when = this.now();
    const match = bestMerchantMatch(merchant);
    if (match) this.learning.learn(match.learningKey, categoryID, when);
    const key = merchantKey(merchant);
    if (key.length > 0 && key !== "unknown") this.learning.learn(key, categoryID, when);
  }
}

export function makeStatementFields(row: StatementRow): {
  fields: ExtractedFields;
  confidenceMilli: number;
  ambiguous: boolean;
} {
  const fields = extract(row.narration, row.date, null).fields;
  const debit = row.debitPaise ?? 0;
  const credit = row.creditPaise ?? 0;
  if (debit > 0 && credit > 0) {
    fields.amountPaise = debit;
    fields.direction = "debit";
    fields.ambiguousAmount = true;
    fields.candidateAmountsPaise = [debit, credit];
    if (!fields.warnings.includes("both_debit_and_credit")) fields.warnings.push("both_debit_and_credit");
  } else if (debit > 0) {
    fields.amountPaise = debit;
    fields.direction = "debit";
    fields.ambiguousAmount = false;
    fields.ambiguousDirection = false;
    fields.candidateAmountsPaise = [debit];
  } else if (credit > 0) {
    fields.amountPaise = credit;
    fields.direction = "credit";
    fields.ambiguousAmount = false;
    fields.ambiguousDirection = false;
    fields.candidateAmountsPaise = [credit];
  }
  if (row.date) {
    fields.transactionDate = row.date;
    fields.dateIsExplicit = true;
  }
  if (row.referenceID) {
    const accepted = acceptableReference(row.referenceID);
    if (accepted) fields.referenceID = accepted;
  }
  if (row.balancePaise != null) fields.reportedBalancePaise = row.balancePaise;
  if (fields.merchant == null) {
    const cleaned = cleanedDisplay(row.narration);
    fields.merchant = cleaned === "Unknown" ? null : cleaned;
  }
  if (row.narration.trim().length === 0) fields.merchant = null;
  return finalize(fields);
}
