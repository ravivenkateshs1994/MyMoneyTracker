import type { IngestionPipeline } from "../core/pipeline";
import type { ColumnMapping, StatementPreview } from "../core/types";
import { alignedStatementCSV, commitCSV, parseCSV, previewCSV, previewTable } from "./csv";
import { excelToTable } from "./excel";
import { pdfToTable } from "./pdf";

export type StatementKind = "csv" | "pdf" | "xlsx";

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((value, index) => bytes[index] === value);
}

export function detectStatementKind(name: string, bytes: Uint8Array): StatementKind | "unknown" {
  const lower = name.toLowerCase();
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return "pdf";
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])) return "xlsx";
  if (lower.endsWith(".pdf")) return "pdf";
  if (/\.(xlsx|xls|ods)$/.test(lower)) return "xlsx";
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
  throw new Error("Choose a CSV, Excel, or PDF statement. The file is read on this computer and is not uploaded.");
}

export function previewStatementFile(name: string, bytes: Uint8Array, pipeline: IngestionPipeline): StatementPreview {
  const { table } = statementTableFromFile(name, bytes);
  return previewTable(table, null, pipeline);
}

export function commitStatementFile(
  name: string,
  bytes: Uint8Array,
  mapping: ColumnMapping,
  includedRowNumbers: Set<number>,
  pipeline: IngestionPipeline,
) {
  const { table } = statementTableFromFile(name, bytes);
  return commitCSV(alignedStatementCSV(table), mapping, includedRowNumbers, pipeline);
}

export function previewStatementText(csv: string, pipeline: IngestionPipeline): StatementPreview {
  return previewCSV(csv, null, pipeline);
}
