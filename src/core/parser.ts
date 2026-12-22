import { bestMerchantMatch } from "./category";
import { parseBankDate } from "./dateParser";
import { cleanedDisplay } from "./merchant";
import { parsePaise } from "./money";
import { acceptableReference, containsToken, isCredentialMessage } from "./privacy";
import type {
  BankMessage,
  CashDirection,
  ExtractedFields,
  ParseResult,
  ParseStatus,
  PaymentMethod,
} from "./types";

export interface BankParserProfile {
  bankIdentifier: string;
  displayName: string;
  detectionKeywords: string[];
  merchantPatterns: RegExp[];
}

export const IndianBankProfiles: BankParserProfile[] = [
  {
    bankIdentifier: "HDFC",
    displayName: "HDFC Bank",
    detectionKeywords: ["hdfc"],
    merchantPatterns: [/info:\s*upi\/([^/]{2,40})\//i],
  },
  {
    bankIdentifier: "SBI",
    displayName: "State Bank of India",
    detectionKeywords: ["state bank", "sbi"],
    merchantPatterns: [/towards\s+upi\/([^/]{2,40})\//i],
  },
  {
    bankIdentifier: "ICICI",
    displayName: "ICICI Bank",
    detectionKeywords: ["icici"],
    merchantPatterns: [/\bat\s+([A-Za-z0-9][A-Za-z0-9 &]{1,40})/i],
  },
  {
    bankIdentifier: "AXIS",
    displayName: "Axis Bank",
    detectionKeywords: ["axis bank"],
    merchantPatterns: [/\bvpa\s+([a-z0-9.\-_]+@[a-z]+)/i],
  },
  {
    bankIdentifier: "KOTAK",
    displayName: "Kotak Mahindra Bank",
    detectionKeywords: ["kotak"],
    merchantPatterns: [/\bto\s+([A-Za-z0-9][A-Za-z0-9 &.\-]{1,40}?)\s+ref/i],
  },
  {
    bankIdentifier: "PNB",
    displayName: "Punjab National Bank",
    detectionKeywords: ["punjab national", "pnb"],
    merchantPatterns: [/\bfor\s+([A-Za-z0-9][A-Za-z0-9 &]{1,40})/i],
  },
  { bankIdentifier: "YES", displayName: "Yes Bank", detectionKeywords: ["yes bank"], merchantPatterns: [] },
  { bankIdentifier: "IDFC", displayName: "IDFC FIRST Bank", detectionKeywords: ["idfc"], merchantPatterns: [] },
];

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

export function notApplicable(): ParseResult {
  return { applicable: false, fields: emptyFields(), confidenceMilli: 0, warnings: [], ambiguous: false };
}

function profileMatches(profile: BankParserProfile, text: string): boolean {
  return profile.detectionKeywords.some((keyword) => {
    if (keyword.includes(" ")) return text.toLowerCase().includes(keyword.toLowerCase());
    return containsToken(keyword, text);
  });
}

export function parseMessage(message: BankMessage): ParseResult {
  const results: ParseResult[] = [];
  for (const profile of IndianBankProfiles) {
    if (!profileMatches(profile, message.text)) continue;
    const result = extract(message.text, message.receivedAt, profile);
    if (!result.applicable) continue;
    result.fields.bankIdentifier = profile.bankIdentifier;
    if (!result.fields.sensitiveCredentialMessage) {
      result.confidenceMilli = Math.min(1000, result.confidenceMilli + 50);
    }
    results.push(result);
  }
  results.push(extract(message.text, message.receivedAt, null));
  const applicable = results.filter((item) => item.applicable);
  if (applicable.length === 0) return notApplicable();
  let best = applicable.reduce((winner, item) => (item.confidenceMilli > winner.confidenceMilli ? item : winner));
  if (applicable.some((item) => item.fields.amountPaise != null && item.fields.amountPaise !== best.fields.amountPaise)) {
    best = {
      ...best,
      ambiguous: true,
      confidenceMilli: Math.min(best.confidenceMilli, 650),
      warnings: [...best.warnings, "parsers_disagree"],
    };
  }
  return best;
}

const UPI_HANDLES = new Set([
  "ybl", "oksbi", "okhdfcbank", "okicici", "okaxis", "okbizaxis", "axl", "ibl", "apl",
  "paytm", "ptyes", "ptaxis", "waaxis", "wahdfcbank", "wasbi", "waicici", "idfcbank",
  "freecharge", "yapl", "rapl", "abfspay", "upi",
]);
const EMAIL_HANDLES = new Set([
  "gmail", "yahoo", "outlook", "hotmail", "icloud", "rediffmail", "protonmail", "live", "msn",
]);

export function extract(text: string, receivedAt: string | null, profile: BankParserProfile | null): ParseResult {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return { applicable: false, fields: emptyFields(), confidenceMilli: 0, warnings: ["empty"], ambiguous: false };
  }
  if (isCredentialMessage(trimmed)) {
    const fields = emptyFields();
    fields.sensitiveCredentialMessage = true;
    return { applicable: true, fields, confidenceMilli: 0, warnings: ["credential_message"], ambiguous: false };
  }

  const lowered = trimmed.toLowerCase();
  const fields = emptyFields();
  fields.status = statusOf(lowered);
  fields.isUPILite = lowered.includes("upi lite") || lowered.includes("upilite");
  fields.isLiabilitySettlement = isSettlement(lowered);
  fields.isCashWithdrawal =
    containsToken("atm", lowered) || lowered.includes("cash withdrawal") || containsToken("withdrawn", lowered);
  fields.isSIP = containsToken("sip", lowered) || lowered.includes("systematic investment");
  fields.isInvestment = fields.isSIP || lowered.includes("mutual fund") || containsAny(lowered, ["groww", "zerodha", "kuvera"]);
  fields.isOwnAccountHint =
    lowered.includes("self transfer") ||
    lowered.includes("own account") ||
    lowered.includes("to self") ||
    lowered.includes("yourself");
  fields.isBankCharge = containsAnyPhrase(lowered, [
    "bank charge",
    "annual fee",
    "sms alert",
    "sms charge",
    "processing fee",
    "minimum balance",
    "service charge",
    "late payment fee",
    "finance charge",
  ]);
  fields.isEMI = containsToken("emi", lowered) || lowered.includes("loan installment");
  fields.isIncomeHint = containsAny(lowered, ["salary", "payroll", "interest", "dividend", "stipend"]);
  fields.currencyCode = lowered.includes("usd") ? "USD" : lowered.includes("eur") ? "EUR" : "INR";

  const amounts = scanAmounts(trimmed);
  fields.candidateAmountsPaise = amounts.transactions;
  fields.reportedBalancePaise = amounts.balances.length > 0 ? amounts.balances[amounts.balances.length - 1] : null;
  if (amounts.transactions.length === 1) {
    fields.amountPaise = amounts.transactions[0];
  } else if (amounts.transactions.length > 1) {
    fields.ambiguousAmount = true;
    fields.amountPaise = amounts.transactions[0];
    fields.warnings.push("amounts:" + amounts.transactions.map(String).join(","));
  }

  const direction = scanDirection(trimmed);
  fields.direction = direction.direction;
  fields.ambiguousDirection = direction.ambiguous;
  fields.paymentMethod = methodOf(lowered, fields.isUPILite);
  fields.referenceID = referenceOf(trimmed);
  fields.upiID = upiIDOf(trimmed);
  assignAccounts(trimmed, fields);

  const explicit = parseBankDate(trimmed);
  if (explicit) {
    fields.transactionDate = explicit;
    fields.dateIsExplicit = true;
  } else if (receivedAt) {
    fields.transactionDate = receivedAt;
    fields.dateIsExplicit = false;
    fields.warnings.push("date_from_received_at");
  }

  fields.merchant = merchantOf(trimmed, profile, fields.upiID);
  if (fields.isCashWithdrawal) fields.merchant = "ATM withdrawal";
  if (fields.isLiabilitySettlement) fields.merchant = "Credit card payment";
  if (fields.isBankCharge && (fields.merchant == null || fields.merchant === "Unknown")) {
    fields.merchant = "Bank charges";
  }
  if (fields.isEMI && (fields.merchant == null || fields.merchant === "Unknown")) {
    fields.merchant = "Loan EMI";
  }
  if (fields.isIncomeHint && (fields.merchant == null || fields.merchant === "Unknown")) {
    fields.merchant = incomeLabel(lowered);
  }

  const finalized = finalize(fields);
  return {
    applicable: true,
    fields: finalized.fields,
    confidenceMilli: finalized.confidenceMilli,
    warnings: finalized.fields.warnings,
    ambiguous: finalized.ambiguous,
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

function statusOf(lowered: string): ParseStatus {
  if (containsToken("declined", lowered) || containsToken("failed", lowered) || lowered.includes("unsuccessful")) {
    return "failed";
  }
  if (lowered.includes("reversed") || containsToken("reversal", lowered)) return "reversed";
  if (containsToken("refund", lowered) || lowered.includes("refunded")) return "refunded";
  return "posted";
}

function incomeLabel(lowered: string): string {
  if (containsAny(lowered, ["interest"])) return "Interest";
  if (containsAny(lowered, ["dividend"])) return "Dividend";
  if (containsAny(lowered, ["stipend"])) return "Stipend";
  if (containsAny(lowered, ["salary", "payroll"])) return "Salary";
  return "Income";
}

function isSettlement(lowered: string): boolean {
  const mentionsCard = lowered.includes("credit card") || lowered.includes("cc bill");
  if (!mentionsCard && !lowered.includes("credit card bill")) return false;
  if (lowered.includes("credit card bill") || lowered.includes("card bill") || lowered.includes("cc payment")) {
    return true;
  }
  const receivedPayment = lowered.includes("payment received") || (lowered.includes("payment of") && lowered.includes("received"));
  return mentionsCard && receivedPayment;
}

function containsAny(text: string, tokens: string[]): boolean {
  return tokens.some((token) => containsToken(token, text));
}

function containsAnyPhrase(text: string, phrases: string[]): boolean {
  return phrases.some((phrase) => text.includes(phrase));
}

function scanDirection(text: string): { direction: CashDirection | null; ambiguous: boolean } {
  let masked = text;
  const replacements: Array<[RegExp, string]> = [
    [/credit card/gi, "ccard"],
    [/debit card/gi, "dcard"],
    [/upi lite/gi, "upilite"],
    [/net banking/gi, "netbanking"],
  ];
  for (const [from, to] of replacements) masked = masked.replace(from, to);
  const lowered = masked.toLowerCase();
  const debit =
    ["debited", "spent", "withdrawn", "purchase", "purchased", "charged", "paid", "sent", "debit"].some((token) =>
      containsToken(token, lowered),
    ) || containsToken("dr", lowered);
  const credit =
    ["credited", "received", "deposited", "refund", "refunded", "credit"].some((token) => containsToken(token, lowered)) ||
    containsToken("cr", lowered);
  if (debit && credit) return { direction: null, ambiguous: true };
  if (debit) return { direction: "debit", ambiguous: false };
  if (credit) return { direction: "credit", ambiguous: false };
  return { direction: null, ambiguous: false };
}

function methodOf(lowered: string, isUPILite: boolean): PaymentMethod {
  if (isUPILite || lowered.includes("upi") || lowered.includes("vpa")) return "UPI";
  if (lowered.includes("credit card") || lowered.includes("ccard")) return "Credit Card";
  if (lowered.includes("debit card") || lowered.includes("dcard")) return "Debit Card";
  if (lowered.includes("wallet")) return "Wallet";
  if (lowered.includes("netbanking") || lowered.includes("net banking")) return "Net Banking";
  if (containsAny(lowered, ["imps", "neft", "rtgs"])) return "Bank Transfer";
  if (lowered.includes("investment account")) return "Investment";
  return "Other";
}

function referenceOf(text: string): string | null {
  const patterns = [
    /\b(?:upi\s*ref(?:erence)?|ref(?:erence)?(?:\s*(?:no|id|num|number))?|rrn|utr|txn(?:\s*id)?)\s*[:#\-]?\s*([A-Z0-9]{6,22})\b/gi,
    /\bupi\/[^/]{2,40}\/([A-Z0-9]{6,22})\b/gi,
  ];
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    const match = pattern.exec(text);
    if (match && match[1]) {
      const candidate = match[1];
      if (/^[0-9]+$/.test(candidate) && candidate.length < 6) continue;
      const accepted = acceptableReference(candidate);
      if (accepted && accepted.length >= 6) return accepted;
    }
  }
  return null;
}

function upiIDOf(text: string): string | null {
  const pattern = /\b([a-z0-9][a-z0-9.\-_]{1,40})@([a-z]{2,20})\b/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) != null) {
    const local = match[1].toLowerCase();
    const handle = match[2].toLowerCase();
    if (EMAIL_HANDLES.has(handle)) continue;
    const mentionsUPI = /upi/i.test(text) || /vpa/i.test(text);
    if (UPI_HANDLES.has(handle) || (mentionsUPI && !EMAIL_HANDLES.has(handle))) {
      return local + "@" + handle;
    }
  }
  return null;
}

function merchantOf(text: string, profile: BankParserProfile | null, upiID: string | null): string | null {
  if (profile) {
    for (const pattern of profile.merchantPatterns) {
      const match = text.match(pattern);
      if (match && match[1]) {
        const candidate = cleanMerchantCandidate(match[1]);
        if (candidate) return candidate;
      }
    }
  }
  const patterns = [
    /\bupi\/([^/]{2,40})\//i,
    /\bat\s+([A-Za-z0-9][A-Za-z0-9&._ \-]{1,40}?)(?=\s+on\b|\s+using\b|[.,]|$)/i,
    /\btowards\s+([A-Za-z0-9][A-Za-z0-9&._ \-]{1,50}?)(?=\s+on\b|\s+ref\b|[.]|$)/i,
    /\bfrom\s+([A-Za-z][A-Za-z0-9&._ \-]{1,40}?)(?=\s+ref\b|[.]|$)/i,
    /\bfor\s+([A-Za-z0-9][A-Za-z0-9&._ \-]{1,40}?)(?=\s+on\b|\s+ref\b|[.]|$)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match && match[1]) {
      const candidate = cleanMerchantCandidate(match[1]);
      if (candidate) return candidate;
    }
  }
  if (upiID) {
    const local = upiID.split("@")[0];
    return cleanMerchantCandidate(local.replace(/\./g, " "));
  }
  return null;
}

function cleanMerchantCandidate(raw: string): string | null {
  const cleaned = cleanedDisplay(raw);
  const lowered = cleaned.toLowerCase();
  if (cleaned === "Unknown") return null;
  if (lowered.startsWith("a/c") || lowered.startsWith("xx") || lowered.startsWith("vpa")) return null;
  if (/^[0-9 ]+$/.test(cleaned)) return null;
  return cleaned;
}

function assignAccounts(text: string, fields: ExtractedFields): void {
  const pattern = /(?:(?:a\/c|acct|account|card)\s*(?:no\.?)?\s*)?(?:xx+|\*{2,})(\d{4})\b/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) != null) {
    const last4 = match[1];
    const full = match[0];
    const start = match.index;
    const prefix = text.slice(Math.max(0, start - 24), start).toLowerCase();
    const matched = full.toLowerCase();
    // Include the matched text: "Credit Card XX4321" can consume "Card" so the prefix no longer contains "card".
    if ((prefix.includes("card") || matched.includes("card")) && fields.cardLast4 == null) {
      fields.cardLast4 = last4;
    } else if (prefix.includes(" to ") || prefix.endsWith("to ") || prefix.includes("to xx") || prefix.includes("to **")) {
      fields.destinationAccountLast4 = last4;
    } else if (prefix.includes("from")) {
      if (fields.sourceAccountLast4 == null) fields.sourceAccountLast4 = last4;
    } else if (fields.sourceAccountLast4 == null) {
      fields.sourceAccountLast4 = last4;
    } else if (fields.destinationAccountLast4 == null) {
      fields.destinationAccountLast4 = last4;
    }
  }
}

/**
 * Currency codes must be tokens. `USD123456` is a reference, not a second amount.
 * `USD 10.00` remains a transaction amount.
 */
function scanAmounts(text: string): { transactions: number[]; balances: number[] } {
  const pattern = /(?:₹|(?:inr|rs\.?|usd|eur)(?![A-Za-z0-9]))\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi;
  const hits: Array<{ paise: number; isBalance: boolean }> = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) != null) {
    const paise = parsePaise(match[1]);
    if (paise == null) continue;
    const prefix = text.slice(Math.max(0, match.index - 40), match.index).toLowerCase();
    const isBalance =
      prefix.includes("avl bal") ||
      prefix.includes("avl. bal") ||
      prefix.includes("available bal") ||
      prefix.includes("closing bal") ||
      prefix.includes("clr bal") ||
      prefix.includes("bal:");
    hits.push({ paise, isBalance });
  }
  return {
    balances: hits.filter((hit) => hit.isBalance).map((hit) => hit.paise),
    transactions: hits.filter((hit) => !hit.isBalance).map((hit) => hit.paise),
  };
}

export function bankMessage(text: string, receivedAt: string | null = null, source: BankMessage["source"] = "sms"): BankMessage {
  return { text, receivedAt, source };
}
