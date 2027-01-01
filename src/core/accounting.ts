import { CategoryCatalog, CategoryID, classifyMerchant } from "./category";
import { cleanedDisplay } from "./merchant";
import type {
  AccountingFlags,
  Assessment,
  CashDirection,
  ParseStatus,
  PaymentMethod,
  TransactionType,
  TransferSubtype,
} from "./types";
import { emptyFlags } from "./types";

export function accountingFlags(
  type: TransactionType,
  method: PaymentMethod,
  amountPaise: number,
  transferSubtype: TransferSubtype | null = null,
): AccountingFlags {
  switch (type) {
    case "Expense":
      return { ...emptyFlags(), countsAsConsumptionExpense: true, householdCashFlowPaise: bankImpact(method, -amountPaise) };
    case "Income":
      return { ...emptyFlags(), countsAsIncome: true, householdCashFlowPaise: bankImpact(method, amountPaise) };
    case "Investment":
      return { ...emptyFlags(), countsAsInvestment: true, householdCashFlowPaise: bankImpact(method, -amountPaise) };
    case "Transfer":
      if (transferSubtype === "creditCardPayment") {
        return { ...emptyFlags(), isLiabilitySettlement: true, householdCashFlowPaise: -amountPaise };
      }
      if (transferSubtype === "cashWithdrawal") {
        return { ...emptyFlags(), isCashWithdrawal: true, householdCashFlowPaise: -amountPaise };
      }
      return { ...emptyFlags(), isOwnAccountTransfer: true, householdCashFlowPaise: 0 };
    case "Refund":
      return { ...emptyFlags(), reducesConsumptionExpense: true, householdCashFlowPaise: bankImpact(method, amountPaise) };
    case "Reversal":
      return { ...emptyFlags(), householdCashFlowPaise: bankImpact(method, amountPaise) };
  }
}

function bankImpact(method: PaymentMethod, signed: number): number {
  switch (method) {
    case "Cash":
    case "Wallet":
    case "Credit Card":
      return 0;
    default:
      return signed;
  }
}

export function assess(input: {
  amountPaise: number;
  direction: CashDirection | null;
  method: PaymentMethod;
  merchant: string;
  status: ParseStatus;
  isLiabilitySettlement: boolean;
  isCashWithdrawal: boolean;
  isInvestment: boolean;
  isSIP: boolean;
  isOwnAccount: boolean;
  isP2P: boolean;
  isBankCharge: boolean;
  isEMI: boolean;
  isIncomeHint: boolean;
  ambiguousDirection: boolean;
  catalog: CategoryCatalog;
  learnedCategoryID: (key: string) => string | null;
}): Assessment {
  const classified = classifyMerchant(input.merchant, input.catalog, input.learnedCategoryID);

  if (input.status === "failed") {
    return {
      type: "Reversal",
      categoryID: null,
      transferSubtype: null,
      method: input.method,
      merchant: classified.merchant,
      flags: emptyFlags(),
      requiresReview: true,
      requiresOriginalLink: false,
      reasons: ["The message says the transaction failed, so it is not spending."],
      recurringTransactionIdentifier: null,
      subcategory: null,
      learningKey: classified.learningKey,
    };
  }

  if (input.status === "reversed") {
    return {
      type: "Reversal",
      categoryID: null,
      transferSubtype: null,
      method: input.method,
      merchant: classified.merchant,
      flags: emptyFlags(),
      requiresReview: true,
      requiresOriginalLink: true,
      reasons: ["Bank reversal. It is not a new expense. Confirm the original if it is still unclear."],
      recurringTransactionIdentifier: null,
      subcategory: null,
      learningKey: classified.learningKey,
    };
  }

  if (input.status === "refunded") {
    return {
      type: "Refund",
      categoryID: null,
      transferSubtype: null,
      method: input.method,
      merchant: classified.merchant,
      flags: accountingFlags("Refund", input.method, input.amountPaise),
      requiresReview: true,
      requiresOriginalLink: true,
      reasons: ["Refunds are linked to an earlier expense when there is a clear match."],
      recurringTransactionIdentifier: null,
      subcategory: null,
      learningKey: classified.learningKey,
    };
  }

  if (input.isLiabilitySettlement) {
    const transferSubtype = "creditCardPayment" as const;
    return {
      type: "Transfer",
      categoryID: null,
      transferSubtype,
      method: input.method === "Other" ? "Credit Card" : input.method,
      merchant: "Credit card payment",
      flags: accountingFlags("Transfer", input.method, input.amountPaise, transferSubtype),
      requiresReview: false,
      requiresOriginalLink: false,
      reasons: [],
      recurringTransactionIdentifier: null,
      subcategory: null,
      learningKey: "creditcardpayment",
    };
  }

  if (input.isCashWithdrawal) {
    const transferSubtype = "cashWithdrawal" as const;
    return {
      type: "Transfer",
      categoryID: null,
      transferSubtype,
      method: input.method === "Other" ? "Debit Card" : input.method,
      merchant: "ATM withdrawal",
      flags: accountingFlags("Transfer", input.method, input.amountPaise, transferSubtype),
      requiresReview: false,
      requiresOriginalLink: false,
      reasons: [],
      recurringTransactionIdentifier: null,
      subcategory: null,
      learningKey: "atmwithdrawal",
    };
  }

  if (input.isOwnAccount) {
    const transferSubtype = "ownAccount" as const;
    return {
      type: "Transfer",
      categoryID: null,
      transferSubtype,
      method: input.method,
      merchant: "Own account",
      flags: accountingFlags("Transfer", input.method, input.amountPaise, transferSubtype),
      requiresReview: false,
      requiresOriginalLink: false,
      reasons: [],
      recurringTransactionIdentifier: null,
      subcategory: null,
      learningKey: "ownaccount",
    };
  }

  if (input.isInvestment) {

    const resolvedMethod = input.method === "Other" ? "Investment" : input.method;
    return {
      type: "Investment",
      categoryID: null,
      transferSubtype: null,
      method: resolvedMethod,
      merchant: classified.merchant === "Unknown" ? (input.isSIP ? "SIP" : "Investment") : classified.merchant,
      flags: accountingFlags("Investment", resolvedMethod, input.amountPaise),
      requiresReview: false,
      requiresOriginalLink: false,
      reasons: [],
      recurringTransactionIdentifier: "sip:" + classified.learningKey,
      subcategory: cleanedDisplay(input.merchant),
      learningKey: classified.learningKey,
    };
  }

  if (input.isEMI) {
    return expense(
      CategoryID.loanEMI,
      input.method,
      classified.merchant === "Unknown" ? "Loan EMI" : classified.merchant,
      input.amountPaise,
      true,
      classified.learningKey,
      [],
    );
  }

  if (input.isBankCharge) {
    return expense(CategoryID.bankCharges, input.method, "Bank charges", input.amountPaise, true, "bankcharges", []);
  }

  if (input.direction === "credit" && input.isIncomeHint && !input.isP2P) {
    return {
      type: "Income",
      categoryID: null,
      transferSubtype: null,
      method: input.method,
      merchant: classified.merchant === "Unknown" ? "Income" : classified.merchant,
      flags: accountingFlags("Income", input.method, input.amountPaise),
      requiresReview: false,
      requiresOriginalLink: false,
      reasons: [],
      recurringTransactionIdentifier: null,
      subcategory: null,
      learningKey: classified.learningKey,
    };
  }

  if (input.direction === "credit") {
    return {
      type: "Income",
      categoryID: null,
      transferSubtype: null,
      method: input.method,
      merchant: classified.merchant,
      flags: accountingFlags("Income", input.method, input.amountPaise),
      requiresReview: true,
      requiresOriginalLink: false,
      reasons: ["A credit without a salary, interest, or dividend cue is not auto-confirmed as income."],
      recurringTransactionIdentifier: null,
      subcategory: null,
      learningKey: classified.learningKey,
    };
  }

  if (input.ambiguousDirection || input.direction == null) {
    return {
      type: "Expense",
      categoryID: CategoryID.uncategorized,
      transferSubtype: null,
      method: input.method,
      merchant: classified.merchant,
      flags: accountingFlags("Expense", input.method, input.amountPaise),
      requiresReview: true,
      requiresOriginalLink: false,
      reasons: ["Debit or credit could not be read. Nothing was auto-confirmed."],
      recurringTransactionIdentifier: null,
      subcategory: null,
      learningKey: classified.learningKey,
    };
  }

  const reasons: string[] = [];
  if (input.isP2P) reasons.push("Person-to-person UPI is not auto-confirmed.");
  if (!classified.isCertain) reasons.push("The merchant has no learned or known category.");
  const certain = classified.isCertain && !input.isP2P;
  return expense(
    classified.categoryID,
    input.method,
    classified.merchant,
    input.amountPaise,
    certain,
    classified.learningKey,
    reasons,
  );
}

function expense(
  categoryID: string,
  method: PaymentMethod,
  merchant: string,
  amountPaise: number,
  certain: boolean,
  learningKey: string,
  reasons: string[],
): Assessment {
  return {
    type: "Expense",
    categoryID,
    transferSubtype: null,
    method,
    merchant,
    flags: accountingFlags("Expense", method, amountPaise),
    requiresReview: !certain,
    requiresOriginalLink: false,
    reasons,
    recurringTransactionIdentifier: null,
    subcategory: null,
    learningKey,
  };
}
