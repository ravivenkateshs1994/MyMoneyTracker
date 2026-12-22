import { addDays, indiaDate, indiaParts } from "./calendar";
import { bestMerchantMatch, CategoryCatalog, CategoryID, classifyMerchant } from "./category";
import { parsePaise } from "./money";
import type { PaymentMethod, TransactionType } from "./types";

export interface TypedPayment {
  merchant: string;
  amountPaise: number;
  transactionDate: string;
  categoryID: string;
  transactionType: TransactionType;
  paymentMethod: PaymentMethod;
  dateLabel: string;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export function parseTypedPayment(text: string, todayIso: string, catalog: CategoryCatalog = CategoryCatalog.standard()): TypedPayment | null {
  const raw = text.trim();
  if (!raw) return null;
  const amountMatch = raw.match(/(?:₹|rs\.?\s*)?([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
  if (!amountMatch) return null;
  const amountPaise = parsePaise(amountMatch[1]);
  if (amountPaise == null || amountPaise <= 0) return null;

  const lowered = raw.toLowerCase();
  let transactionDate = todayIso;
  let dateLabel = "Today";
  if (/\byesterday\b/.test(lowered)) {
    transactionDate = addDays(todayIso, -1);
    dateLabel = "Yesterday";
  } else {
    for (let index = 0; index < WEEKDAYS.length; index += 1) {
      if (!new RegExp(`\\b${WEEKDAYS[index]}\\b`).test(lowered)) continue;
      const today = weekdayIndex(todayIso);
      const delta = (today - index + 7) % 7 || 7;
      transactionDate = addDays(todayIso, -delta);
      dateLabel = WEEKDAYS[index][0].toUpperCase() + WEEKDAYS[index].slice(1);
      break;
    }
  }

  let merchantText = raw
    .replace(amountMatch[0], " ")
    .replace(/\b(yesterday|today|rs\.?|inr|rupees?)\b/gi, " ")
    .replace(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi, " ")
    .replace(/\b(at|for|on|to|from)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!merchantText) merchantText = "Payment";

  const received = /\b(received|got|credited|salary|income)\b/.test(lowered);
  const match = bestMerchantMatch(merchantText);
  const classified = classifyMerchant(merchantText, catalog, () => null);
  const merchant = match?.canonicalName ?? titleCase(merchantText);
  const meal = /\b(dinner|lunch|breakfast|brunch|coffee|cafe|restaurant)\b/.test(lowered);
  const categoryID = received ? CategoryID.income : classified.isCertain ? classified.categoryID : meal ? CategoryID.food : classified.categoryID;
  return {
    merchant,
    amountPaise,
    transactionDate: noonOn(transactionDate) ?? transactionDate,
    categoryID,
    transactionType: received ? "Income" : classified.categoryID === CategoryID.sip ? "Investment" : "Expense",
    paymentMethod: "UPI",
    dateLabel,
  };
}

function weekdayIndex(iso: string): number {
  const parts = indiaParts(iso);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

function noonOn(iso: string): string | null {
  const parts = indiaParts(iso);
  return indiaDate(parts.year, parts.month, parts.day);
}

function titleCase(value: string): string {
  return value
    .split(" ")
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}
