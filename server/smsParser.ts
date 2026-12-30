import { indiaParts, nowIso } from "../src/core/calendar";
import { CategoryCatalog, CategoryID, classifyMerchant } from "../src/core/category";
import { parseBankDate } from "../src/core/dateParser";
import { parsePaise } from "../src/core/money";
import { acceptableReference } from "../src/core/privacy";
import { parseTypedPayment } from "../src/core/typedEntry";
import type { Category, PaymentMethod, TransactionType } from "../src/core/types";

export interface ParsedIngestPayment {
  amountPaise: number;
  merchant: string;
  payee: string | null;
  payeeCategoryID: string | null;
  referenceID: string | null;
  categoryID: string | null;
  transactionType: TransactionType;
  paymentMethod: PaymentMethod;
  transactionDate: string;
  transactionTimeKnown: boolean;
  notes: string | null;
  cardLast4: string | null;
}

function extractCardLast4(text: string): string | null {
  if (!/\bcard\b/i.test(text)) return null;
  const match =
    text.match(/\bcard\b[^0-9]{0,24}?(?:ending(?:\s+(?:with|in))?\s*)?(?:[x*•]+\s*)?([0-9]{4})\b/i) ??
    text.match(/\b(?:xx|x{3,}|\*{2,})([0-9]{4})\b/i);
  return match ? match[1] : null;
}

/** Which card an alert refers to, by whichever phrase appears first (subject/body). */
function detectCardKind(text: string): "credit" | "debit" | null {
  const creditAt = text.search(/\bcredit\s*card\b|\bcc\b/i);
  const debitAt = text.search(/\bdebit\s*card\b|\batm\b|\bpos\b/i);
  if (creditAt < 0 && debitAt < 0) return null;
  if (debitAt < 0 || (creditAt >= 0 && creditAt <= debitAt)) return "credit";
  return "debit";
}

function detectMethod(text: string, transactionType: TransactionType): PaymentMethod {
  // Explicit card alerts (e.g. ICICI email subjects) win over UPI: a credit
  // card spend via UPI must land on the card, and a debit card spend belongs
  // to the savings account.
  const cardKind = detectCardKind(text);
  if (cardKind === "credit") return "Credit Card";
  if (cardKind === "debit") return "Debit Card";
  if (/\b(fund\s*transfer|neft|imps|rtgs)\b/i.test(text)) return "Bank Transfer";
  const explicitUpi =
    /\b(?:via|through|using)\s+upi\b|\bupi\/(?:p2m|p2a|dr|cr)\b|\bupi\s+(?:ref(?:erence)?|transaction|txn|payment|transfer)\b/i.test(text) ||
    /\bvpa\b|@[a-z0-9._-]+\b|\b(gpay|phonepe|paytm|bhim|@ok|@ybl|@ibl|@axl)\b/i.test(text);
  if (explicitUpi) return "UPI";
  if (/\b(imps|neft|rtgs)\b/i.test(text)) return "Bank Transfer";
  if (/\bnet\s*banking\b/i.test(text)) return "Net Banking";
  if (/\bwallet\b/i.test(text)) return "Wallet";
  if (/\bcash\b/i.test(text)) return "Cash";
  return transactionType === "Income" ? "Bank Transfer" : "UPI";
}

function detectType(text: string): TransactionType {
  if (/dezerv\s+distribution\s+services\s+private\s+limited/i.test(text) && /(?:paid\s+successfully|payment\s+successful)/i.test(text)) return "Investment";
  if (/\b(refund|reversed|reversal|cashback)\b/i.test(text)) return "Refund";
  if (/\b(credited|received|deposited|salary)\b/i.test(text) && !/\bdebited\b/i.test(text)) return "Income";
  return "Expense";
}

function extractAmountPaise(text: string): number | null {
  const match =
    text.match(/(?:rs\.?|inr|₹)\s*[-.:]?\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i) ??
    text.match(/(?:debited|credited|spent|paid|sent|received)\s+(?:by\s+|for\s+|of\s+)?(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i) ??
    text.match(/([0-9][0-9,]*(?:\.\d{1,2})?)\s*(?:rs\.?|inr|rupees)\b/i) ??
    text.match(/(?:transaction|payment)\s+of\s+(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i) ??
    text.match(/(?:amount|amt|sum)\b[^0-9]{0,24}?([0-9][0-9,]*(?:\.\d{1,2})?)/i);
  if (!match?.[1]) return null;
  const paise = parsePaise(match[1].replace(/,/g, ""));
  return paise != null && paise > 0 ? paise : null;
}

function cleanMerchant(raw: string): string {
  return raw
    .replace(/\b(on|via|ref|upi|utr|avl|avail|available|bal|balance|not\s+you|call\s+\d|sms\s+(?:block|stop|to\s+\d)|info|the\s+available)\b.*$/i, "")
    .replace(/[.,;:\s-]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
}

function extractPayee(text: string): string | null {
  const match = text.match(
    /\bPayee\s*:\s*(.+?)(?=\s+(?:Date\s+and\s+Time|Transaction\s+ID|Account|Amount)\s*:|$)/i,
  );
  return match?.[1]?.trim() || null;
}

function extractReferenceID(text: string): string | null {
  const paymentId = text.match(/\bpayment\s*id\s*[:#-]?\s*(pay_[a-z0-9_]{4,40})\b/i)?.[1];
  if (paymentId) return paymentId;
  const match =
    text.match(/\bUPI\s*:\s*([a-z0-9]{4,22})\b/i) ??
    text.match(/\bUPI\/(?:P2M|P2A|DR|CR)\/([a-z0-9]{4,22})(?:\/|\b)/i) ??
    text.match(
      /\b(?:transaction\s*(?:id|no\.?|number)|upi\s*(?:ref(?:erence)?\.?|txn)(?:\s*(?:no\.?|number|id))?|ref(?:erence)?\.?\s*(?:no\.?|number|id)?\.?|utr|rrn)\s*[:#-]?\s*([a-z0-9]{4,22})\b/i,
    );
  return match?.[1] ? acceptableReference(match[1]) : null;
}

function merchantFromIdentity(identity: string | null): string | null {
  if (!identity) return null;
  const displayName = identity.match(/^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/)?.[1]?.trim() ?? "";
  const address = identity.match(/[\w.+-]+@([\w.-]+)/)?.[1] ?? "";
  const candidate =
    displayName ||
    (address
      ? (() => {
          const labels = address.toLowerCase().split(".");
          return labels.length >= 3 && labels.at(-2) === "co" ? labels.at(-3) ?? "" : labels.at(-2) ?? "";
        })()
      : "");
  const cleaned = cleanMerchant(candidate);
  if (
    cleaned.length < 2 ||
    /^(?:bank|alert|alerts|notification|notifications|noreply|no-reply|transaction|payment|customer|support|service)$/i.test(cleaned) ||
    /\b(bank|alert|notification|transaction|customer|support|service)\b/i.test(cleaned) ||
    /^\d+$/.test(cleaned)
  ) {
    return null;
  }
  return cleaned;
}

function extractMerchant(text: string, fallback = "Bank Alert", identity: string | null = null): string {
  const patterns = [
    /\bPayee\s*:\s*([^\n]{2,64}?)(?=(?:\n|Date\s+and\s+Time|Transaction\s+ID|Account|$))/i,
    /UPI\/(?:P2M|P2A|DR|CR)\/[^/]+\/([A-Za-z0-9 ._-]{2,40})/i,
    /\bInfo\s*:\s*([^\n.;]{2,64})/i,
    /\*([^.]+)\./i,
    /\bpayment\s+to\s+(.+?)\s+from\b/i,
    /;\s*([^;]+?)\s+credited\b/i,
    /\b(?:at|to\s+vpa|to|towards|for|merchant)\s+([A-Za-z0-9@._&*' -]{2,50})/gi,
    /\b(?:from|by)\s+([A-Za-z0-9@._&*' -]{2,50})/gi,
  ];
  const reject =
    /^(a\/c(?:\s+xx?\d+)?|acct|account|card|xx\d+|your\s+a\/c|a\s+transaction|transaction|(?:rs\.?|inr|₹)?\s*[\d,]+(?:\.\d{1,2})?|\d+(?::\d{2}){0,2}(?:\s*(?:am|pm))?)$/i;
  // Subjects like "Transaction alert for your ICICI Bank debit card" must not
  // be mistaken for the merchant — keep scanning for the real "at <merchant>".
  const junk = /icici\s+bank|debit\s+card|credit\s+card|dear\s+customer|^your\b/i;
  for (const pattern of patterns) {
    const matches = pattern.global ? text.matchAll(pattern) : [text.match(pattern)];
    for (const m of matches) {
      if (!m?.[1]) continue;
      const cleaned = cleanMerchant(m[1]);
      if (cleaned.length >= 2 && !reject.test(cleaned) && !junk.test(cleaned)) {
        return cleaned;
      }
    }
  }
  return merchantFromIdentity(identity) ?? fallback;
}

function extractTime(text: string): { hour: number; minute: number; second: number; millisecond: number } | null {
  const match = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?\s*(am|pm)?\b/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] ? Number(match[3]) : 0;
  const millisecond = match[4] ? Number(match[4].padEnd(3, "0")) : 0;
  const meridiem = match[5]?.toLowerCase();
  if (meridiem === "pm" && hour < 12) hour += 12;
  else if (meridiem === "am" && hour === 12) hour = 0;
  else if (meridiem && hour > 12) return null;
  return { hour, minute, second, millisecond };
}

function withIndiaTime(
  dateIso: string,
  time: { hour: number; minute: number; second: number; millisecond: number } | null,
): string {
  if (!time) return dateIso;
  const p = indiaParts(dateIso);
  return new Date(
    Date.UTC(p.year, p.month - 1, p.day, time.hour, time.minute, time.second, time.millisecond) -
      5.5 * 60 * 60 * 1000,
  ).toISOString();
}

function extractDate(text: string, fallbackIso: string): string {
  const time = extractTime(text);
  const dmy = text.match(/\b(\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{1,2}[- ](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[- ]\d{2,4})\b/i);
  if (dmy?.[1]) {
    const parsed = parseBankDate(dmy[1]);
    if (parsed) return withIndiaTime(parsed, time);
  }
  const dMonthY = text.match(/\b(\d{1,2})\s+((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*),?\s+(\d{4})\b/i);
  if (dMonthY) {
    const parsed = parseBankDate(`${dMonthY[1]}-${dMonthY[2]}-${dMonthY[3]}`);
    if (parsed) return withIndiaTime(parsed, time);
  }
  const mdy = text.match(/\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*)\s+(\d{1,2}),?\s+(\d{4})\b/i);
  if (mdy) {
    const parsed = parseBankDate(`${mdy[2]}-${mdy[1]}-${mdy[3]}`);
    if (parsed) return withIndiaTime(parsed, time);
  }
  return time ? withIndiaTime(fallbackIso, time) : fallbackIso;
}

export function parseIngestText(
  rawText: string,
  categories: Category[],
  referenceIso = nowIso(),
  cards: Array<{ last4: string }> = [],
  corrections: Array<{ merchantKey: string; categoryID: string }> = [],
  emailIdentity: string | null = null,
): ParsedIngestPayment | null {
  const text = rawText.replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (/ICICI BANK NEFT transaction with reference number, has been credited to the beneficiary account/i.test(text)) {
    return null;
  }
  // OTP-only messages carry no currency amount and no transaction wording.
  // Bank alert footers often mention OTP, so only bail out when the message
  // also has neither a money amount nor transaction phrasing.
  if (
    /\b(otp|one[\s-]?time[\s-]?password|verification\s+code)\b/i.test(text) &&
    !/(?:rs\.?|inr|₹)\s*[0-9]/i.test(text) &&
    !/\b(debited|credited|spent|used\s+for|carried\s+out|transaction\s+of)\b/i.test(text)
  ) {
    return null;
  }
  const knownCard = (last4: string | null) => (last4 && cards.some((card) => card.last4 === last4) ? last4 : null);
  const learnedCategoryID = (key: string) => corrections.find((item) => item.merchantKey === key)?.categoryID ?? null;

  const catalog = new CategoryCatalog(categories);
  const isDezervPaymentEmail =
    /dezerv\s+distribution\s+services\s+private\s+limited/i.test(text) &&
    /(?:paid\s+successfully|payment\s+successful)/i.test(text);
  const looksLikeBankSms =
    (isDezervPaymentEmail || /\b(debited|credited|a\/c|acct|upi|vpa|rs\.?|inr|card|spent|avl\s*bal|utr|ref\s*no)\b/i.test(text) || /₹\s*\d/i.test(text)) &&
    text.length > 24;

  if (looksLikeBankSms) {
    const amountPaise = extractAmountPaise(text);
    if (!amountPaise) return null;
    // "Payment received on your ICICI Bank Credit Card" — money arriving to
    // settle the card bill, i.e. a liability settlement, not income.
    const isCardPaymentReceived =
      /\bpayment\b[^.;]{0,140}\breceived\b[^.;]{0,140}\bcredit\s*card\b/i.test(text) ||
      /\bcredit\s*card\b[^.;]{0,140}\bpayment\b[^.;]{0,140}\breceived\b/i.test(text);
    const transactionType = isCardPaymentReceived ? "Transfer" : detectType(text);
    const isDezervInvestment = transactionType === "Investment" &&
      /\bdezerv\s+distribution\s+services\s+private\s+limited\b/i.test(text);
    const detectedMethod = detectMethod(text, transactionType);
    const mentionedLast4 = extractCardLast4(text);
    // A debit card alert is savings-account activity, never a credit card
    // spend — even if its last 4 digits happen to match a saved card.
    const matchedCard = detectCardKind(text) === "debit" ? null : knownCard(mentionedLast4);
    const paymentMethod: PaymentMethod = matchedCard ? "Credit Card" : detectedMethod;
    const merchant = isCardPaymentReceived
      ? "Credit card payment"
      : isDezervInvestment
        ? "DEZERV DISTRIBUTION SERVICES PRIVATE LIMITED"
        : extractMerchant(text, transactionType === "Income" ? "Bank Credit" : "UPI Payment", emailIdentity);
    const transactionDate = extractDate(text, referenceIso);
    const payee = extractPayee(text);
    const payeeClassification = payee ? classifyMerchant(payee, catalog, learnedCategoryID) : null;
    const byMerchant = classifyMerchant(merchant, catalog, learnedCategoryID);
    const classified = byMerchant.isCertain ? byMerchant : classifyMerchant(`${merchant} ${text}`, catalog, learnedCategoryID);
    return {
      amountPaise,
      merchant,
      payee,
      payeeCategoryID: payeeClassification?.isCertain ? payeeClassification.categoryID : null,
      referenceID: extractReferenceID(text),
      categoryID: isCardPaymentReceived
        ? CategoryID.creditCardPayment
        : transactionType === "Income"
          ? CategoryID.income
          : transactionType === "Investment" || transactionType === "Refund"
            ? null
            : classified.categoryID,
      transactionType,
      paymentMethod: isDezervInvestment ? "Bank Transfer" : paymentMethod,
      transactionDate,
      transactionTimeKnown: extractTime(text) != null,
      notes: text.slice(0, 240),
      cardLast4: paymentMethod === "Credit Card" ? matchedCard ?? mentionedLast4 : null,
    };
  }

  let typedText = text;
  let typedCard: string | null = null;
  for (const card of cards) {
    const mention = new RegExp(`\\s*(?:\\b(?:on|via|with|using)\\s+)?(?:card\\s*)?(?:xx|x{2,}|\\*+)?\\b${card.last4}\\b`, "i");
    if (!mention.test(text)) continue;
    const rest = text.replace(mention, " ").replace(/\s+/g, " ").trim();
    if (/[0-9]/.test(rest)) { typedText = rest; typedCard = card.last4; break; }
  }
  const typed = parseTypedPayment(typedText, referenceIso, catalog);
  if (!typed) return null;
  const reclassified = classifyMerchant(typed.merchant, catalog, learnedCategoryID);
  return {
    amountPaise: typed.amountPaise,
    merchant: reclassified.fromLearning ? reclassified.merchant : typed.merchant,
    payee: null,
    payeeCategoryID: null,
    referenceID: null,
    categoryID: reclassified.fromLearning ? reclassified.categoryID : typed.categoryID,
    transactionType: typed.transactionType,
    paymentMethod: typedCard ? "Credit Card" : typed.paymentMethod,
    transactionDate: typed.transactionDate,
    transactionTimeKnown: extractTime(typedText) != null,
    notes: null,
    cardLast4: typedCard,
  };
}
