import * as XLSX from "xlsx";
import { parseBankDate } from "../core/dateParser";
import { parsePaise } from "../core/money";

function cellText(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) {
    const day = String(value.getUTCDate()).padStart(2, "0");
    const month = String(value.getUTCMonth() + 1).padStart(2, "0");
    return `${value.getUTCFullYear()}-${month}-${day}`;
  }
  return String(value).trim();
}

function rowsFromSheet(sheet: XLSX.WorkSheet): string[][] {
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "", blankrows: false }) as unknown[][];
  return matrix.map((row) => row.map(cellText)).filter((row) => row.some((cell) => cell.length > 0));
}

function looksLikeHtmlSpreadsheet(bytes: Uint8Array): boolean {
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.slice(0, 800)).toLowerCase();
  return head.includes("<table") || head.includes("<html") || head.includes("spreadsheetml");
}

function decodeText(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function parseHtmlTables(html: string): string[][] {
  const tables = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)];
  let best: string[][] = [];
  for (const table of tables) {
    const rows: string[][] = [];
    for (const rowMatch of table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = [...rowMatch[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((cell) =>
        cell[1].replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim(),
      );
      if (cells.some((cell) => cell.length > 0)) rows.push(cells);
    }
    if (rows.length > best.length) best = rows;
  }
  return best;
}

function looksUseful(table: string[][]): boolean {
  const sample = table.slice(0, 20);
  return sample.some((row) => row.some((cell) => parseBankDate(cell) != null)) && sample.some((row) => row.some((cell) => parsePaise(cell) != null));
}

/** Reads .xlsx, .xls, and HTML-as-Excel bank exports locally. The file is not uploaded. */
export function excelToTable(bytes: Uint8Array): string[][] {
  if (looksLikeHtmlSpreadsheet(bytes)) {
    const htmlTable = parseHtmlTables(decodeText(bytes));
    if (htmlTable.length > 1) return htmlTable;
  }
  const workbook = XLSX.read(bytes, { type: "array", cellDates: true, raw: false });
  let best: string[][] = [];
  for (const name of workbook.SheetNames) {
    const table = rowsFromSheet(workbook.Sheets[name]);
    if (looksUseful(table) || table.length > best.length) best = table;
    if (looksUseful(table)) break;
  }
  if (best.length === 0) {
    throw new Error("The Excel sheet has no rows.");
  }
  return best;
}
