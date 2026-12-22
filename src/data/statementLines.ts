import { parseBankDate } from "../core/dateParser";
import { parsePaise } from "../core/money";
import { redactLongNumbers } from "../core/privacy";

const DATE = /(\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4}|\d{4}[-\/]\d{1,2}[-\/]\d{1,2}|\d{1,2}[-\/\s](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*[-\/\s]\d{2,4})/i;
const AMOUNT = /(?:₹|rs\.?|inr)?\s*-?\d[\d,]*(?:\.\d{1,2})?/gi;

function amountsIn(text: string): { raw: string; paise: number }[] {
  const found: { raw: string; paise: number }[] = [];
  const matches = text.match(AMOUNT) ?? [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[₹]/g, "").replace(/rs\.?/i, "").replace(/inr/i, "").trim();
    const negative = cleaned.startsWith("-");
    const paise = parsePaise(negative ? cleaned.slice(1) : cleaned);
    if (paise != null && paise > 0) found.push({ raw, paise });
  }
  return found;
}

function isCreditNarration(text: string): boolean {
  const lowered = text.toLowerCase();
  if (/\b(salary|payroll|interest credited|dividend|refund|cashback|reversal)\b/.test(lowered)) return true;
  if (/\bneft\s*cr\b|\bimps\s*cr\b|\bupi\/cr\b|\bcr\/\b/.test(lowered)) return true;
  if (/\b(credit|deposit|received)\b/.test(lowered) && !/\bcredit card\b/.test(lowered)) return true;
  return false;
}

export function parseStatementLines(text: string): string[][] {
  const rows: string[][] = [["Date", "Narration", "Debit", "Credit", "Ref"]];
  const lines = text
    .replace(/\u0000/g, " ")
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);
  for (const line of lines) {
    const dateMatch = line.match(DATE);
    if (!dateMatch || parseBankDate(dateMatch[1]) == null) continue;
    const afterDate = line.slice(line.indexOf(dateMatch[1]) + dateMatch[1].length).trim();
    const amounts = amountsIn(afterDate);
    if (amounts.length === 0) continue;
    const txn = amounts.length >= 2 ? amounts[amounts.length - 2] : amounts[0];
    let narration = afterDate;
    for (const amount of amounts) narration = narration.replace(amount.raw, " ");
    narration = redactLongNumbers(narration.replace(/\s+/g, " ").trim()) || "Statement row";
    const marker = afterDate.toLowerCase();
    const creditMarked = /\b(cr|credit)\b/.test(marker) && !/\bcredit card\b/.test(marker);
    const debitMarked = /\b(dr|debit|withdrawal)\b/.test(marker);
    const credit = creditMarked || (!debitMarked && isCreditNarration(narration));
    const rupees = (txn.paise / 100).toFixed(2);
    rows.push(credit ? [dateMatch[1], narration, "", rupees, ""] : [dateMatch[1], narration, rupees, "", ""]);
  }
  return rows;
}
