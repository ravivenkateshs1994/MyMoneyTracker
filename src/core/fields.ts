import { bestMerchantMatch } from "./category";
import { cleanedDisplay } from "./merchant";
import { acceptableReference, containsToken } from "./privacy";
import type { ExtractedFields, PaymentMethod, StatementContext, StatementRow } from "./types";

export function emptyFields(): ExtractedFields {
  return {
    amountPaise: null,
    candidateAmountsPaise: [],
    currencyCode: "INR",
    merchant: null,
    transactionDate: null,
    dateIsExplicit: false,
    direction: null,
    paymentMethod: "Other",
    referenceID: null,
    upiID: null,
    bankIdentifier: null,
    sourceAccountLast4: null,
    destinationAccountLast4: null,
    cardLast4: null,
    status: "posted",
    isUPILite: false,
    isLiabilitySettlement: false,
    isCashWithdrawal: false,
    isInvestment: false,
    isSIP: false,
    isOwnAccountHint: false,
    isP2P: false,
    isBankCharge: false,
    isEMI: false,
    isIncomeHint: false,
    ambiguousAmount: false,
    ambiguousDirection: false,
    sensitiveCredentialMessage: false,
    reportedBalancePaise: null,
    warnings: [],
  };
}

export function finalize(fields: ExtractedFields): { fields: ExtractedFields; confidenceMilli: number; ambiguous: boolean } {
  const knownMerchant = fields.merchant ? bestMerchantMatch(fields.merchant) != null : false;
  const handle = fields.upiID?.split("@").pop() ?? "";
  fields.isP2P =
    fields.paymentMethod === "UPI" &&
    fields.upiID != null &&
    !knownMerchant &&
    !handle.includes("biz") &&
    !fields.isInvestment &&
    !fields.isLiabilitySettlement &&
    !fields.isCashWithdrawal;
  let confidence = score(fields);
  if (fields.ambiguousAmount || fields.ambiguousDirection) confidence = Math.min(confidence, 650);
  if (fields.direction == null && fields.status !== "reversed" && fields.status !== "refunded") {
    confidence = Math.min(confidence, 450);
  }
  if (!fields.dateIsExplicit) confidence = Math.min(confidence, 700);
  if (fields.isP2P) confidence = Math.min(confidence, 650);
  return { fields, confidenceMilli: Math.min(1000, confidence), ambiguous: fields.ambiguousAmount || fields.ambiguousDirection };
}

function score(fields: ExtractedFields): number {
  let milli = 0;
  if (fields.amountPaise != null) milli += 250;
  if (fields.direction != null) milli += 200;
  if (fields.merchant && fields.merchant.length > 0 && fields.merchant !== "Unknown") milli += 150;
  if (fields.dateIsExplicit) milli += 150;
  if (fields.referenceID != null) milli += 100;
  if (fields.paymentMethod !== "Other") milli += 100;
  return Math.min(1000, milli);
}

function methodOf(lowered: string): PaymentMethod {
  if (lowered.includes("credit card")) return "Credit Card";
  if (lowered.includes("debit card")) return "Debit Card";
  if (containsToken("upi", lowered)) return "UPI";
  if (lowered.includes("netbanking") || lowered.includes("net banking") || containsToken("neft", lowered) || containsToken("imps", lowered)) {
    return "Net Banking";
  }
  if (containsToken("wallet", lowered) || lowered.includes("paytm")) return "Wallet";
  if (containsToken("cash", lowered) || containsToken("atm", lowered)) return "Cash";
  return "Other";
}

/** Builds fields from CSV columns. Narration is a label, not a bank message. */
export function statementFieldsFromRow(row: StatementRow): {
  fields: ExtractedFields;
  confidenceMilli: number;
  ambiguous: boolean;
} {
  const fields = emptyFields();
  const narration = row.narration.trim();
  const lowered = narration.toLowerCase();
  const debit = row.debitPaise ?? 0;
  const credit = row.creditPaise ?? 0;
  if (debit > 0 && credit > 0) {
    fields.amountPaise = debit;
    fields.direction = "debit";
    fields.ambiguousAmount = true;
    fields.candidateAmountsPaise = [debit, credit];
    fields.warnings.push("both_debit_and_credit");
  } else if (debit > 0) {
    fields.amountPaise = debit;
    fields.direction = "debit";
    fields.candidateAmountsPaise = [debit];
  } else if (credit > 0) {
    fields.amountPaise = credit;
    fields.direction = "credit";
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
  const cleaned = cleanedDisplay(narration);
  fields.merchant = cleaned === "Unknown" || narration.length === 0 ? null : cleaned;
  fields.paymentMethod = methodOf(lowered);
  fields.isUPILite = lowered.includes("upi lite") || lowered.includes("upilite");
  fields.isLiabilitySettlement = isCardBillPayment(lowered);
  fields.isCashWithdrawal =
    containsToken("atm", lowered) || lowered.includes("cash withdrawal") || containsToken("withdrawn", lowered);
  fields.isSIP = containsToken("sip", lowered) || lowered.includes("systematic investment");
  const merchantInvestmentMatch = bestMerchantMatch(narration);
  fields.isInvestment =
    fields.isSIP ||
    lowered.includes("mutual fund") ||
    merchantInvestmentMatch?.categoryID === "investments" ||
    merchantInvestmentMatch?.categoryID === "sip";
  fields.isOwnAccountHint =
    lowered.includes("self transfer") || lowered.includes("own account") || lowered.includes("to self");
  fields.isBankCharge =
    lowered.includes("bank charge") ||
    lowered.includes("annual fee") ||
    lowered.includes("processing fee") ||
    lowered.includes("minimum balance") ||
    lowered.includes("service charge");
  fields.isEMI = containsToken("emi", lowered) || lowered.includes("loan installment");
  fields.isIncomeHint = ["salary", "payroll", "interest", "dividend", "stipend"].some((word) => containsToken(word, lowered));
  if (fields.isCashWithdrawal) fields.merchant = "ATM withdrawal";
  if (fields.isLiabilitySettlement) {
    fields.merchant = "Credit card payment";
    // Paid from the bank account, so the method is how the money left the account.
    const method = methodOf(lowered.replace(/credit card/g, ""));
    fields.paymentMethod = method === "Other" ? "Net Banking" : method;
  }
  if (fields.isBankCharge && fields.merchant == null) fields.merchant = "Bank charges";
  if (fields.isEMI && fields.merchant == null) fields.merchant = "Loan EMI";
  return finalize(fields);
}

/** A bank-account row that pays off a credit card bill. */
function isCardBillPayment(lowered: string): boolean {
  if (/\bcc\s*(bill|payment|pymt|pmt)\b|ccbill|cred\s*club|credclub/.test(lowered)) return true;
  return lowered.includes("credit card") && /payment|pymt|bill|\bbil\b|autopay|bbps/.test(lowered);
}

/**
 * Card statements: debits are card spends, payment credits settle the bill,
 * and any other credit (refund, reversal, surcharge waiver) lowers spending.
 */
export function cardStatementFieldsFromRow(
  row: StatementRow,
  context: StatementContext,
): { fields: ExtractedFields; confidenceMilli: number; ambiguous: boolean } {
  const leading = row.narration.trim().match(/^(\d{8,})\s+(.*)$/);
  const narration = (leading ? leading[2] : row.narration)
    .replace(/(\s+(IN|CR|DR|\d{1,2}))+\s*$/i, "")
    .trim();
  const { fields } = statementFieldsFromRow({ ...row, narration: narration || row.narration });
  if (leading && !fields.referenceID) fields.referenceID = acceptableReference(leading[1]) ?? null;
  const lowered = row.narration.toLowerCase();
  fields.paymentMethod = "Credit Card";
  fields.cardLast4 = context.cardLast4;
  fields.upiID = null;
  fields.isIncomeHint = false;
  fields.isOwnAccountHint = false;
  fields.isCashWithdrawal = fields.isCashWithdrawal && fields.direction === "debit";
  fields.isLiabilitySettlement = false;
  if (fields.direction === "credit") {
    const creditBack = /refund|reversal|reversed|cashback|cash back|surcharge|waiver|waived|chargeback/.test(lowered);
    const payment = /payment|bbps|autopay|auto debit|\bneft\b|\bimps\b|\bupi\b|thank you|received/.test(lowered);
    if (payment && !creditBack) {
      fields.isLiabilitySettlement = true;
      fields.merchant = "Credit card payment";
    } else {
      fields.status = "refunded";
      fields.isBankCharge = false;
      fields.isEMI = false;
    }
  }
  return finalize(fields);
}
