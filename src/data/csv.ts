import { parseBankDate } from "../core/dateParser";
import { indiaParts } from "../core/calendar";
import { parsePaise } from "../core/money";
import type { IngestionPipeline } from "../core/pipeline";
import { parseStatementLines } from "./statementLines";
import type {
  ColumnMapping,
  StatementContext,
  StatementPreview,
  StatementPreviewRow,
  StatementRow,
  Transaction,
} from "../core/types";
import { outcomeTransaction } from "../core/types";

export function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const characters = Array.from(text);
  let index = 0;
  if (characters[0] === "\uFEFF") index = 1;
  while (index < characters.length) {
    const character = characters[index];
    if (inQuotes) {
      if (character === '"') {
        if (index + 1 < characters.length && characters[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += character;
      index += 1;
      continue;
    }
    if (character === '"' && field.length === 0) {
      inQuotes = true;
      index += 1;
      continue;
    }
    if (character === ",") {
      row.push(field);
      field = "";
      index += 1;
      continue;
    }
    if (character === "\n") {
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
      row = [];
      index += 1;
      continue;
    }
    if (character === "\r") {
      index += 1;
      continue;
    }
    field += character;
    index += 1;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
  }
  return rows;
}

function normalizeHeader(header: string): string {
  return header.trim().toLowerCase();
}

export function suggestMapping(headers: string[]): ColumnMapping | null {
  const find = (names: string[]) => headers.find((header) => names.includes(normalizeHeader(header))) ?? null;
  const date = find(["date", "txn date", "transaction date", "value date", "posted date"]);
  const narration = find(["narration", "description", "particulars", "remarks", "details"]);
  if (!date || !narration) return null;
  const debit = find(["debit", "withdrawal", "dr amount", "withdrawal amount"]);
  const credit = find(["credit", "deposit", "cr amount", "deposit amount"]);
  const amount = find(["amount", "txn amount", "transaction amount"]);
  if (debit == null && credit == null && amount == null) return null;
  return {
    date,
    narration,
    debit,
    credit,
    amount,
    direction: find(["dr/cr", "cr/dr", "type", "direction"]),
    reference: find(["ref", "reference", "utr", "rrn", "cheque no", "chq no"]),
    balance: find(["balance", "closing balance", "available balance"]),
  };
}

function amountOf(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed === "-") return null;
  return parsePaise(trimmed);
}

export function tableToCSV(table: string[][]): string {
  return table.map((row) => row.map(csvEscape).join(",")).join("\n");
}

export function alignedStatementCSV(table: string[][]): string {
  if (table.length === 0) return "";
  for (let index = 0; index < Math.min(table.length, 30); index += 1) {
    if (suggestMapping(table[index])) return tableToCSV(table.slice(index));
  }
  const synthesized = parseStatementLines(table.map((row) => row.join(" ")).join("\n"));
  if (synthesized.length > 1) return tableToCSV(synthesized);
  return tableToCSV(table);
}

export function previewTable(
  table: string[][],
  mapping: ColumnMapping | null,
  pipeline: IngestionPipeline,
  context: StatementContext | null = null,
): StatementPreview {
  if (table.length === 0) {
    return { mapping: null, rows: [], fileIssues: ["The file has no header row."] };
  }
  return previewCSV(alignedStatementCSV(table), mapping, pipeline, context);
}

export function previewCSV(
  csv: string,
  mapping: ColumnMapping | null,
  pipeline: IngestionPipeline,
  context: StatementContext | null = null,
): StatementPreview {
  const table = parseCSV(csv);
  if (table.length === 0) {
    return { mapping, rows: [], fileIssues: ["The file has no header row."] };
  }
  const header = table[0];
  const resolved = mapping ?? suggestMapping(header);
  if (!resolved) {
    return {
      mapping: null,
      rows: [],
      fileIssues: ["Could not map date, narration, and an amount column. Set the mapping explicitly."],
    };
  }
  const headerIndex = new Map(header.map((cell, offset) => [cell.trim().toLowerCase(), offset]));
  const column = (name: string | null) => (name == null ? null : headerIndex.get(name.trim().toLowerCase()) ?? null);
  if (column(resolved.date) == null || column(resolved.narration) == null) {
    return { mapping: resolved, rows: [], fileIssues: ["The mapping names a column that is not in the header."] };
  }

  let existing = pipeline.currentTransactions();
  const rows: StatementPreviewRow[] = [];
  table.slice(1).forEach((cells, offset) => {
    const rowNumber = offset + 2;
    const parsed = parseRow(rowNumber, cells, resolved, headerIndex);
    if (parsed.issue) {
      rows.push({
        rowNumber,
        statementRow: parsed.row,
        issues: [parsed.issue],
        needsConfirmation: true,
        duplicateOf: null,
        suggestedMerchant: null,
        suggestedCategoryID: null,
        amountPaise: parsed.row?.debitPaise ?? parsed.row?.creditPaise ?? null,
      });
      return;
    }
    if (!parsed.row) return;
    const statementRow = parsed.row;
    const outcome = pipeline.planStatement(statementRow, existing, context);
    let duplicateOf: string | null = null;
    let needsConfirmation = false;
    if (outcome.kind === "confirmed") existing = [...existing, outcome.transaction];
    else if (outcome.kind === "needsReview") {
      needsConfirmation = true;
      existing = [...existing, outcome.item.transaction];
    } else if (outcome.kind === "duplicate") duplicateOf = outcome.existingID;
    else needsConfirmation = true;
    if (statementRow.date == null || statementRow.narration.trim().length === 0) needsConfirmation = true;
    const unsignedAmount =
      resolved.debit == null && resolved.credit == null && resolved.direction == null && resolved.amount != null;
    if (unsignedAmount) needsConfirmation = true;
    const txn = outcomeTransaction(outcome);
    rows.push({
      rowNumber,
      statementRow,
      issues: needsConfirmation ? ["Confirm this row before it is saved."] : [],
      needsConfirmation,
      duplicateOf,
      suggestedMerchant: txn?.merchant ?? null,
      suggestedCategoryID: txn?.categoryID ?? null,
      amountPaise: txn?.amountPaise ?? statementRow.debitPaise ?? statementRow.creditPaise ?? null,
    });
  });
  return { mapping: resolved, rows, fileIssues: [] };
}

export function readyRowNumbers(preview: StatementPreview): number[] {
  return preview.rows
    .filter((row) => !row.needsConfirmation && row.duplicateOf == null && row.statementRow != null)
    .map((row) => row.rowNumber);
}

export function commitCSV(
  csv: string,
  mapping: ColumnMapping,
  includedRowNumbers: Set<number>,
  pipeline: IngestionPipeline,
  context: StatementContext | null = null,
) {
  const preview = previewCSV(csv, mapping, pipeline, context);
  const outcomes = [];
  for (const row of preview.rows) {
    if (!includedRowNumbers.has(row.rowNumber)) continue;
    if (!row.statementRow) continue;
    if (row.duplicateOf != null) continue;
    outcomes.push(pipeline.ingestStatement(row.statementRow, context));
  }
  if (context) {
    // Re-running a duplicate stores nothing new but links an existing bill payment to this card.
    for (const row of preview.rows) {
      if (row.duplicateOf != null && row.statementRow) pipeline.ingestStatement(row.statementRow, context);
    }
  }
  return outcomes;
}

function parseRow(
  number: number,
  cells: string[],
  mapping: ColumnMapping,
  headerIndex: Map<string, number>,
): { row: StatementRow | null; issue: string | null } {
  const value = (name: string | null) => {
    if (!name) return "";
    const index = headerIndex.get(name.trim().toLowerCase());
    if (index == null || index >= cells.length) return "";
    return cells[index].trim();
  };
  const narration = value(mapping.narration);
  const date = parseBankDate(value(mapping.date));
  let debit = amountOf(value(mapping.debit));
  let credit = amountOf(value(mapping.credit));
  if (debit == null && credit == null) {
    const raw = value(mapping.amount);
    const direction = value(mapping.direction).toLowerCase();
    if (raw.startsWith("-")) debit = parsePaise(raw.slice(1));
    else if (direction === "dr" || direction === "debit") debit = parsePaise(raw);
    else if (direction === "cr" || direction === "credit") credit = parsePaise(raw);
    else if (raw.length > 0) debit = parsePaise(raw);
  }
  if (date == null && (debit != null || credit != null)) {
    return {
      row: {
        rowNumber: number,
        date: null,
        narration,
        debitPaise: debit,
        creditPaise: credit,
        referenceID: null,
        balancePaise: null,
      },
      issue: "Missing date",
    };
  }
  if (debit == null && credit == null) return { row: null, issue: "No amount" };
  const reference = value(mapping.reference);
  return {
    row: {
      rowNumber: number,
      date,
      narration,
      debitPaise: debit,
      creditPaise: credit,
      referenceID: reference.length === 0 ? null : reference,
      balancePaise: amountOf(value(mapping.balance)),
    },
    issue: null,
  };
}

export function exportTransactionsCSV(transactions: Transaction[]): string {
  const lines = ["id,date,amount_paise,currency,merchant,category,method,type,source,reference,review_status"];
  const sorted = [...transactions].sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));
  for (const txn of sorted) {
    const parts = indiaParts(txn.transactionDate);
    const date = `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
    const columns = [
      txn.id,
      date,
      String(txn.amountPaise),
      txn.currencyCode,
      csvEscape(txn.merchant),
      txn.categoryID,
      txn.paymentMethod,
      txn.transactionType,
      txn.source,
      txn.bankReferenceID ?? "",
      txn.reviewStatus,
    ];
    lines.push(columns.join(","));
  }
  return lines.join("\n");
}

function csvEscape(value: string): string {
  if (value.includes(",") || value.includes('"') || value.includes("\n")) return `"${value.replace(/"/g, '""')}"`;
  return value;
}
