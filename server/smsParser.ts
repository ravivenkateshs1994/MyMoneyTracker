import { nowIso } from "../src/core/calendar";
import { CategoryCatalog, classifyMerchant } from "../src/core/category";
import { parseBankDate } from "../src/core/dateParser";
import { parsePaise } from "../src/core/money";
import { parseTypedPayment } from "../src/core/typedEntry";
import type { Category, PaymentMethod, TransactionType } from "../src/core/types";

export interface ParsedIngestPayment {
  amountPaise: number;
  merchant: string;
  categoryID: string;
  transactionType: TransactionType;
  paymentMethod: PaymentMethod;
  transactionDate: string;
  notes: string | null;
}

function detectMethod(text: string): PaymentMethod {
  if (/\b(upi|vpa|gpay|phonepe|paytm|bhim|@ok|@ybl|@ibl|@axl)\b/i.test(text)) return "UPI";
  if (/\bcredit\s*card\b|\bcc\b/i.test(text)) return "Credit Card";
  if (/\bdebit\s*card\b|\batm\b|\bpos\b/i.test(text)) return "Debit Card";
  if (/\b(imps|neft|rtgs)\b/i.test(text)) return "Bank Transfer";
  if (/\bnet\s*banking\b/i.test(text)) return "Net Banking";
  if (/\bwallet\b/i.test(text)) return "Wallet";
  if (/\bcash\b/i.test(text)) return "Cash";
  return "UPI";
}

function detectType(text: string): TransactionType {
  if (/\b(refund|reversed|reversal|cashback)\b/i.test(text)) return "Refund";
  if (/\b(credited|received|deposited|salary)\b/i.test(text) && !/\bdebited\b/i.test(text)) return "Income";
  return "Expense";
}

function extractAmountPaise(text: string): number | null {
  const match =
    text.match(/(?:rs\.?|inr|₹)\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i) ??
    text.match(/(?:debited|credited|spent|paid|sent|received)\s+(?:by\s+|for\s+|of\s+)?(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i);
  if (!match?.[1]) return null;
  const paise = parsePaise(match[1].replace(/,/g, ""));
  return paise != null && paise > 0 ? paise : null;
}

function cleanMerchant(raw: string): string {
  return raw
    .replace(/\b(on|via|ref|upi|utr|avl|avail|bal|balance|not\s+you|call|sms|info)\b.*$/i, "")
    .replace(/[.,;:\s-]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
}

function extractMerchant(text: string, fallback = "Bank Alert"): string {
  const patterns = [
    /\b(?:at|to\s+vpa|to|towards|for|merchant)\s+([A-Za-z0-9@._&*' -]{2,50})/i,
    /\b(?:from|by)\s+([A-Za-z0-9@._&*' -]{2,50})/i,
    /UPI\/(?:P2M|P2A|DR|CR)\/[^/]+\/([A-Za-z0-9 ._-]{2,40})/i,
  ];
  for (const pattern of patterns) {
    const m = text.match(pattern);
    if (m?.[1]) {
      const cleaned = cleanMerchant(m[1]);
      if (cleaned.length >= 2 && !/^(a\/c|acct|account|card|xx\d+|your\s+a\/c)$/i.test(cleaned)) {
        return cleaned;
      }
    }
  }
  return fallback;
}

function extractDate(text: string, fallbackIso: string): string {
  const m = text.match(/\b(\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{1,2}[- ](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[- ]\d{2,4})\b/i);
  if (m?.[1]) {
    const parsed = parseBankDate(m[1]);
    if (parsed) return parsed;
  }
  return fallbackIso;
}

export function parseIngestText(
  rawText: string,
  categories: Category[],
  referenceIso = nowIso(),
): ParsedIngestPayment | null {
  const text = rawText.trim();
  if (!text) return null;

  const catalog = new CategoryCatalog(categories);
  const looksLikeBankSms =
    /\b(debited|credited|a\/c|acct|upi|vpa|rs\.?|inr|₹|card|spent|avl\s*bal|utr|ref\s*no)\b/i.test(text) &&
    text.length > 24;

  if (looksLikeBankSms) {
    const amountPaise = extractAmountPaise(text);
    if (!amountPaise) return null;
    const transactionType = detectType(text);
    const paymentMethod = detectMethod(text);
    const merchant = extractMerchant(text, transactionType === "Income" ? "Bank Credit" : "UPI Payment");
    const transactionDate = extractDate(text, referenceIso);
    const classified = classifyMerchant(`${merchant} ${text}`, catalog, () => null);
    return {
      amountPaise,
      merchant,
      categoryID: classified.categoryID,
      transactionType,
      paymentMethod,
      transactionDate,
      notes: text.slice(0, 240),
    };
  }

  const typed = parseTypedPayment(text, referenceIso, catalog);
  if (!typed) return null;
  return {
    amountPaise: typed.amountPaise,
    merchant: typed.merchant,
    categoryID: typed.categoryID,
    transactionType: typed.transactionType,
    paymentMethod: typed.paymentMethod,
    transactionDate: typed.transactionDate,
    notes: null,
  };
}
