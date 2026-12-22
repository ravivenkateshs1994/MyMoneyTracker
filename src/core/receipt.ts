import { parseBankDate } from "./dateParser";
import { cleanedDisplay } from "./merchant";
import { bankMessage, parseMessage } from "./parser";
import type { ReceiptExtraction } from "./types";

/** Reads already-extracted receipt lines. It does not see an image and does not keep the lines. */
export function receiptExtraction(lines: string[]): ReceiptExtraction {
  const amounts: number[] = [];
  let date: string | null = null;
  let merchant: string | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.length === 0) continue;
    if (date == null) date = parseBankDate(line);
    const parsed = parseMessage(bankMessage(line, null, "receipt"));
    if (parsed.fields.amountPaise != null && parsed.fields.amountPaise > 0) {
      amounts.push(parsed.fields.amountPaise);
      continue;
    }
    if (merchant == null && !dateLine(line) && /[A-Za-z]{3,}/.test(line)) {
      const cleaned = cleanedDisplay(line);
      if (cleaned !== "Unknown") merchant = cleaned;
    }
  }
  return {
    merchant,
    amountPaise: amounts.length > 0 ? Math.max(...amounts) : null,
    currencyCode: "INR",
    transactionDate: date,
    paymentMethod: null,
  };
}

function dateLine(line: string): boolean {
  return parseBankDate(line) != null && !/[A-Za-z]{4,}/.test(line);
}
