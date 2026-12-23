import { parseBankDate } from "../core/dateParser";
import { parsePaise } from "../core/money";
import { redactLongNumbers } from "../core/privacy";

const DATE = /(\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4}|\d{4}[-\/]\d{1,2}[-\/]\d{1,2}|\d{1,2}[-\/\s](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*[-\/\s]\d{2,4})/i;
const AMOUNT = /(?:₹|rs\.?|inr)?\s*-?\d[\d,]*(?:\.\d{1,2})?/gi;

function amountsIn(text: string): { raw: string; paise: number; hasDecimal: boolean }[] {
  const found: { raw: string; paise: number; hasDecimal: boolean }[] = [];
  const matches = text.match(AMOUNT) ?? [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[₹]/g, "").replace(/rs\.?/i, "").replace(/inr/i, "").trim();
    const negative = cleaned.startsWith("-");
    const unsigned = negative ? cleaned.slice(1) : cleaned;
    const hasDecimal = /\.\d{1,2}$/.test(unsigned);
    if (!hasDecimal && unsigned.replace(/,/g, "").length >= 6) continue;
    const paise = parsePaise(unsigned);
    if (paise != null && paise > 0) found.push({ raw, paise, hasDecimal });
  }
  const decimals = found.filter((item) => item.hasDecimal);
  return decimals.length > 0 ? decimals : found;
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
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (/xmlns:|<rdf:/i.test(line)) continue;
    // ICICI PDFs include a garbled decoy layer where amounts are encoded as uppercase letters (e.g. KP,JQQ.QQ, NH.PP).
    if (/\b[A-Z][A-Z,]*\.[A-Z]{2}\b/.test(line)) continue;
    const dateMatch = line.match(DATE);
    if (!dateMatch || parseBankDate(dateMatch[1]) == null) continue;
    let afterDate = line.slice(line.indexOf(dateMatch[1]) + dateMatch[1].length).trim();
    let amounts = amountsIn(afterDate);
    if (amounts.length === 0) {
      let extra = "";
      let consumed = 0;
      for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
        const nextLine = lines[j];
        if (DATE.test(nextLine)) break;
        extra = extra ? `${extra} ${nextLine}` : nextLine;
        consumed = j - i;
        const combinedAmounts = amountsIn(`${afterDate} ${extra}`).filter((item) => item.hasDecimal);
        if (combinedAmounts.length > 0) {
          afterDate = `${afterDate} ${extra}`.trim();
          amounts = combinedAmounts;
          i += consumed;
          break;
        }
      }
    }
    if (amounts.length === 0) continue;
    const txn = amounts.length >= 2 ? amounts[amounts.length - 2] : amounts[0];
    let narration = afterDate;
    for (const amount of amounts) narration = narration.replace(amount.raw, " ");
    const trimmedNarration = narration.replace(/\s+/g, " ").trim();
    // Skip summary-table lines (e.g. the "EMI / PERSONAL LOAN ON CREDIT CARDS" table:
    // "08/07/2026 08/03/2027 9 65,363.88 3 23,265.17 7,755.07") whose "narration" is only
    // dates and counts — a real transaction row always has a merchant name.
    const withoutDates = trimmedNarration.replace(new RegExp(DATE.source, "gi"), " ");
    if (!/[A-Za-z]{3,}/.test(withoutDates)) continue;
    narration = redactLongNumbers(trimmedNarration) || "Statement row";
    const marker = afterDate.toLowerCase();
    const creditMarked = /\b(cr|credit)\b/.test(marker) && !/\bcredit card\b/.test(marker);
    const debitMarked = /\b(dr|debit|withdrawal)\b/.test(marker);
    const credit = creditMarked || (!debitMarked && isCreditNarration(narration));
    const rupees = (txn.paise / 100).toFixed(2);
    rows.push(credit ? [dateMatch[1], narration, "", rupees, ""] : [dateMatch[1], narration, rupees, "", ""]);
  }
  return rows;
}
