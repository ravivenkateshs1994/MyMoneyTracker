import { parseBankDate } from "../core/dateParser";
import { parsePaise } from "../core/money";
import type { IngestionPipeline } from "../core/pipeline";
import type { ColumnMapping, StatementContext, StatementPreview } from "../core/types";
import { alignedStatementCSV, commitCSV, parseCSV, previewCSV, previewTable } from "./csv";
import { excelToTable } from "./excel";
import { extractPdfText, pdfToTable } from "./pdf";

export type StatementKind = "csv" | "pdf" | "xlsx";

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((value, index) => bytes[index] === value);
}

export function detectStatementKind(name: string, bytes: Uint8Array): StatementKind | "unknown" {
  const lower = name.toLowerCase();
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return "pdf";
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) && lower.endsWith(".xlsx")) return "xlsx";
  if (lower.endsWith(".pdf")) return "pdf";
  if (lower.endsWith(".xlsx")) return "xlsx";
  if (/\.(csv|txt)$/.test(lower)) return "csv";
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.slice(0, 400)).toLowerCase();
  if (head.includes("<table") || head.includes("<html")) return "xlsx";
  if (head.includes("date") && (head.includes("debit") || head.includes("narration") || head.includes("amount"))) return "csv";
  return "unknown";
}

export function statementTableFromFile(name: string, bytes: Uint8Array): { kind: StatementKind; table: string[][] } {
  const kind = detectStatementKind(name, bytes);
  if (kind === "pdf") {
    const table = pdfToTable(bytes);
    if (table.length < 2) throw new Error("No payment rows were found in this PDF.");
    return { kind, table };
  }
  if (kind === "xlsx") {
    const table = excelToTable(bytes);
    if (table.length < 2) throw new Error("No payment rows were found in this Excel sheet.");
    return { kind, table };
  }
  if (kind === "csv") {
    return { kind: "csv", table: parseCSV(new TextDecoder("utf-8", { fatal: false }).decode(bytes)) };
  }
  throw new Error("Choose a CSV, XLSX, or PDF statement. Legacy XLS and ODS files are not supported. The file is read on this computer and is not uploaded.");
}

export function previewStatementFile(
  name: string,
  bytes: Uint8Array,
  pipeline: IngestionPipeline,
  context: StatementContext | null = null,
): StatementPreview {
  const { table } = statementTableFromFile(name, bytes);
  return previewTable(table, null, pipeline, context);
}

export function commitStatementFile(
  name: string,
  bytes: Uint8Array,
  mapping: ColumnMapping,
  includedRowNumbers: Set<number>,
  pipeline: IngestionPipeline,
  context: StatementContext | null = null,
) {
  const { table } = statementTableFromFile(name, bytes);
  return commitCSV(alignedStatementCSV(table), mapping, includedRowNumbers, pipeline, context);
}

export interface CardStatementInfo {
  last4: string | null;
  periodEnd: string | null;
  dueDate: string | null;
  totalDuePaise: number | null;
  minimumDuePaise: number | null;
}

/** Reads the card number and summary from a card statement where the bank prints them as plain text. */
export function detectCardStatementInfo(name: string, bytes: Uint8Array): CardStatementInfo {
  let text = "";
  try {
    const kind = detectStatementKind(name, bytes);
    if (kind === "pdf") text = extractPdfText(bytes);
    else if (kind === "xlsx") text = excelToTable(bytes).map((row) => row.join(" ")).join("\n");
    else text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    text = "";
  }
  return cardStatementInfoFromText(text);
}

export function cardStatementInfoFromText(text: string): CardStatementInfo {
  const flat = text.replace(/\s+/g, " ");
  const masked = flat.match(/\b\d{4,6}[X*x•]{4,10}(\d{4})\b/) ?? flat.match(/(?:XXXX|xxxx|\*{4})[\s-]?(\d{4})\b/);
  const period = flat.match(/statement period\s*:?\s*.+?\s+to\s+([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}[-\/\s][A-Za-z]{3,9}[-\/\s]\d{2,4}|\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})/i);
  const statementDate = flat.match(new RegExp(`statement date\\s*(?:\\([^)]*\\))?\\s*[:\\-]?\\s*(${DATE})`, "i"));
  const periodEnd = summaryDate(period?.[1] ?? statementDate?.[1] ?? null);
  let dueDate: string | null = null;
  // Statements also print sample calculations, so only a date shortly after the period end counts.
  if (periodEnd) {
    const periodMs = Date.parse(periodEnd);
    for (const match of flat.matchAll(new RegExp(`(?:payment\\s+)?due\\s*(?:date|by|on)(?:\\s*\\([^)]*\\))?\\s*[:\\-]?\\s*(${DATE})`, "gi"))) {
      const candidate = summaryDate(match[1]);
      const days = candidate ? (Date.parse(candidate) - periodMs) / 86_400_000 : -1;
      if (candidate && days >= 1 && days <= 40) {
        dueDate = candidate;
        break;
      }
    }
    // Some PDFs (e.g. ICICI) print the statement date and payment due date as two consecutive dates
    // without inline labels (e.g. "December 12, 2026" followed by "December 30, 2026").
    if (!dueDate) {
      const dateTokens = [...flat.matchAll(new RegExp(DATE, "gi"))].map((m) => summaryDate(m[0]));
      for (let i = 0; i + 1 < dateTokens.length; i++) {
        const first = dateTokens[i];
        const second = dateTokens[i + 1];
        if (!first || !second || Math.abs(Date.parse(first) - periodMs) > 86_400_000) continue;
        const days = (Date.parse(second) - periodMs) / 86_400_000;
        if (days >= 1 && days <= 40) {
          dueDate = second;
          break;
        }
      }
    }
    // Multi-column PDF headers can place other tokens between the statement date and payment due date.
    // Transactions are always <= periodEnd, so a date 10–40 days after periodEnd in the top summary is the due date.
    if (!dueDate) {
      const headerDates = [...flat.slice(0, 2000).matchAll(new RegExp(DATE, "gi"))].map((m) => summaryDate(m[0]));
      for (const candidate of headerDates) {
        if (!candidate) continue;
        const days = (Date.parse(candidate) - periodMs) / 86_400_000;
        if (days >= 10 && days <= 40) {
          dueDate = candidate;
          break;
        }
      }
    }
  }
  return {
    last4: masked?.[1] ?? null,
    periodEnd,
    dueDate,
    totalDuePaise: summaryAmount(flat, /total amount due/i),
    minimumDuePaise: summaryAmount(flat, /minimum amount due/i),
  };
}

const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*";
const DATE = `\\b${MONTH}\\s+\\d{1,2},?\\s+\\d{4}\\b|(?<![.,])\\b\\d{1,2}[-\\/\\s]${MONTH}[-\\/\\s]\\d{2,4}\\b|\\b\\d{1,2}[\\/-]\\d{1,2}[\\/-]\\d{2,4}\\b`;

function summaryDate(text: string | null): string | null {
  if (!text) return null;
  const mdy = text.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/);
  return parseBankDate(mdy ? `${mdy[2]} ${mdy[1].slice(0, 3)} ${mdy[3]}` : text);
}

function summaryAmount(flat: string, label: RegExp): number | null {
  const at = flat.search(label);
  if (at < 0) return null;
  const rest = flat.slice(at).replace(label, "");
  const after = rest.match(/^\s*[:=]?\s*(?:₹|rs\.?|inr|`)?\s*([\d,]+\.\d{2})/i);
  return after ? parsePaise(after[1]) : null;
}

export function previewStatementText(csv: string, pipeline: IngestionPipeline): StatementPreview {
  return previewCSV(csv, null, pipeline);
}
