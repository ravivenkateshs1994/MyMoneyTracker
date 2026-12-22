import * as XLSX from "xlsx";
import { CategoryID } from "../src/core/category";
import { parseStatementLines } from "../src/data/statementLines";
import { commitStatementFile, detectStatementKind, previewStatementFile } from "../src/data/statements";
import { readyRowNumbers } from "../src/data/csv";
import { decemberFigures, TestWorld } from "./support";

function bytesOf(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index) & 0xff;
  return bytes;
}

function makeTextPdf(lines: string[]): Uint8Array {
  const shown = lines.map((line) => `(${line.replace(/[()\\]/g, "\\$&")}) Tj T*`).join("\n");
  const content = `BT /F1 10 Tf 36 760 Td\n${shown}\nET\n`;
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n",
    "4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
    `5 0 obj << /Length ${content.length} >> stream\n${content}endstream\nendobj\n`,
  ];
  let body = "%PDF-1.1\n";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(body.length);
    body += object;
  }
  const xrefStart = body.length;
  let xref = "xref\n0 6\n0000000000 65535 f \n";
  for (let index = 1; index <= 5; index += 1) {
    xref += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  body += `${xref}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return bytesOf(body);
}

function makeExcel(rows: string[][]): Uint8Array {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), "Statement");
  return new Uint8Array(XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

describe("PDF and Excel statement reading", () => {
  test("typed statement lines become debit and credit rows", () => {
    const table = parseStatementLines(`
Account statement for XX1234
21/12/2026 UPI-SWIGGY-MUMBAI 250.00 45,320.10
01/12/2026 NEFT CR ACME SALARY 80,000.00 1,25,320.10
Ignored header
`);
    expect(table[0]).toEqual(["Date", "Narration", "Debit", "Credit", "Ref"]);
    expect(table[1][0]).toBe("21/12/2026");
    expect(table[1][1]).toMatch(/SWIGGY/i);
    expect(table[1][2]).toBe("250.00");
    expect(table[2][3]).toBe("80000.00");
  });

  test("Excel with a title row maps and commits", () => {
    const world = new TestWorld();
    const bytes = makeExcel([
      ["Bank statement"],
      ["Account", "XX1234"],
      ["Date", "Narration", "Debit", "Credit", "Ref"],
      ["2026-12-21", "SWIGGY", "250.00", "", "REFEXCEL1"],
      ["2026-12-01", "SALARY ACME", "", "80000.00", "SALEXCEL1"],
    ]);
    expect(detectStatementKind("hdfc.xlsx", bytes)).toBe("xlsx");
    const preview = previewStatementFile("hdfc.xlsx", bytes, world.pipeline);
    expect(preview.fileIssues).toEqual([]);
    expect(preview.rows.length).toBe(2);
    const outcomes = commitStatementFile("hdfc.xlsx", bytes, preview.mapping!, new Set(readyRowNumbers(preview)), world.pipeline);
    expect(outcomes.length).toBe(2);
    const figures = decemberFigures(world.repository.all());
    expect(figures.incomePaise).toBe(8_000_000);
    expect(figures.consumptionExpensePaise).toBe(25_000);
  });

  test("HTML Excel export is read as a table", () => {
    const world = new TestWorld();
    const html = `<html><body><table>
<tr><td>Date</td><td>Narration</td><td>Debit</td><td>Credit</td></tr>
<tr><td>21-12-2026</td><td>ZOMATO</td><td>499.00</td><td></td></tr>
</table></body></html>`;
    const bytes = new TextEncoder().encode(html);
    expect(detectStatementKind("statement.xls", bytes)).toBe("xlsx");
    const preview = previewStatementFile("statement.xls", bytes, world.pipeline);
    expect(preview.rows[0].suggestedCategoryID).toBe(CategoryID.food);
    expect(preview.rows[0].amountPaise).toBe(49_900);
  });

  test("PDF statement text is extracted and committed", () => {
    const world = new TestWorld();
    const bytes = makeTextPdf([
      "Date Narration Debit Credit",
      "21-12-2026 UPI SWIGGY 250.00",
      "01-12-2026 SALARY ACME CR 80000.00",
    ]);
    expect(detectStatementKind("sbi.pdf", bytes)).toBe("pdf");
    const preview = previewStatementFile("sbi.pdf", bytes, world.pipeline);
    expect(preview.rows.length).toBeGreaterThanOrEqual(2);
    const outcomes = commitStatementFile("sbi.pdf", bytes, preview.mapping!, new Set(readyRowNumbers(preview)), world.pipeline);
    expect(outcomes.length).toBeGreaterThanOrEqual(2);
    const figures = decemberFigures(world.repository.all());
    expect(figures.incomePaise).toBe(8_000_000);
    expect(figures.consumptionExpensePaise).toBe(25_000);
    expect(world.repository.all().some((txn) => txn.source === "statement")).toBe(true);
  });

  test("an unknown file is refused without writing", () => {
    const world = new TestWorld();
    expect(() => previewStatementFile("notes.bin", new Uint8Array([1, 2, 3, 4]), world.pipeline)).toThrow(/CSV, Excel, or PDF/);
    expect(world.repository.all()).toEqual([]);
  });
});
