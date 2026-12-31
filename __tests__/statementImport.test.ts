import * as XLSX from "xlsx";
import { CategoryID } from "../src/core/category";
import { parseStatementLines } from "../src/data/statementLines";
import { cardStatementInfoFromText, commitStatementFile, detectStatementKind, previewStatementFile } from "../src/data/statements";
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

describe("PDF and XLSX statement reading", () => {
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

  test("skips ICICI garbled decoy lines and EMI date-range summary lines", () => {
    const table = parseStatementLines(`
28/11/2026 M S Suman Jewellery COIMBATORE IN 986 41,083.33
28/11/2026 M S Suman Jewellery COIMBATORE IN 986 KP,JQQ.QQ
08/12/2026 IGST-CI@18% 0 59.99
08/12/2026 IGST-CI@18% 0 NH.PP
08/07/2026 08/03/2027 23,265.17
08/07/2026 08/03/2027 9 65,363.88 3 23,265.17 7,755.07
`);
    expect(table).toHaveLength(3);
    expect(table[1][2]).toBe("41083.33");
    expect(table[2][2]).toBe("59.99");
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

  test("legacy XLS and ODS files are not accepted", () => {\n    expect(detectStatementKind("legacy.xls", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toBe("unknown");\n    expect(detectStatementKind("legacy.ods", new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe("unknown");\n  });\n\n  test("HTML table export is read as a table", () => {
    const world = new TestWorld();
    const html = `<html><body><table>
<tr><td>Date</td><td>Narration</td><td>Debit</td><td>Credit</td></tr>
<tr><td>21-12-2026</td><td>ZOMATO</td><td>499.00</td><td></td></tr>
</table></body></html>`;
    const bytes = new TextEncoder().encode(html);
    expect(detectStatementKind("statement.html", bytes)).toBe("xlsx");
    const preview = previewStatementFile("statement.html", bytes, world.pipeline);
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

  test("PDF using Tm cell positioning extracts every credit card row", () => {
    const world = new TestWorld();
    const content = [
      "BT 1 0 0 1 40 700 Tm (21/12/2026) Tj ET",
      "BT 1 0 0 1 120 700 Tm (9876543210) Tj ET",
      "BT 1 0 0 1 220 700 Tm (AMAZON PAY INDIA) Tj ET",
      "BT 1 0 0 1 420 700 Tm (14) Tj ET",
      "BT 1 0 0 1 500 700 Tm (1,450.50) Tj ET",
      "BT 1 0 0 1 40 684 Tm (22/12/2026) Tj ET",
      "BT 1 0 0 1 120 684 Tm (9876543211) Tj ET",
      "BT 1 0 0 1 220 684 Tm (SWIGGY BANGALORE) Tj ET",
      "BT 1 0 0 1 420 684 Tm (4) Tj ET",
      "BT 1 0 0 1 500 684 Tm (450.00) Tj ET",
    ].join("\n");
    const pdf = `%PDF-1.4\n1 0 obj << /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n%%EOF\n`;
    const bytes = new TextEncoder().encode(pdf);
    const preview = previewStatementFile("icici-cc.pdf", bytes, world.pipeline);
    expect(preview.rows.length).toBe(2);
    expect(preview.rows[0].amountPaise).toBe(145050);
    expect(preview.rows[1].amountPaise).toBe(45000);
  });

  test("PDF skips invisible 3 Tr decoy layer and decodes ICICI custom digit font", () => {
    const world = new TestWorld();
    const content = [
      "q 3 Tr BT 1 0 0 1 40 700 Tm (12/11/2026) Tj 200 0 Td (AMAZON) Tj 100 0 Td (370.83) Tj ET Q",
      "BT 1 0 0 1 40 700 Tm (12/11/2026) Tj 200 0 Td (AMAZON) Tj 100 0 Td (KKL.QQ) Tj ET",
    ].join("\n");
    const pdf = `%PDF-1.4\n1 0 obj << /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n%%EOF\n`;
    const preview = previewStatementFile("icici-decoy.pdf", new TextEncoder().encode(pdf), world.pipeline, { cardLast4: "3002" });
    expect(preview.rows).toHaveLength(1);
    expect(preview.rows[0].amountPaise).toBe(44500);
  });

  test("credit card statement rows go on the card as spends, bill payment, and refund", () => {
    const world = new TestWorld();
    const csv = [
      "Date,Narration,Debit,Credit",
      "2026-12-02,14581281700 AMAZON PAY INDIA IN 0,1450.50,",
      "2026-12-05,BBPS Payment received,,16241.68",
      "2026-12-06,14582479088 Fuel Surcharges 0 CR,,20.85",
    ].join("\n");
    const bytes = new TextEncoder().encode(csv);
    const context = { cardLast4: "3002" };
    const preview = previewStatementFile("cc.csv", bytes, world.pipeline, context);
    commitStatementFile("cc.csv", bytes, preview.mapping!, new Set(preview.rows.map((row) => row.rowNumber)), world.pipeline, context);
    const saved = world.repository.all();
    expect(saved).toHaveLength(3);
    expect(saved.every((txn) => txn.cardLast4 === "3002" && txn.paymentMethod === "Credit Card")).toBe(true);
    const spend = saved.find((txn) => txn.amountPaise === 145050)!;
    expect(spend.transactionType).toBe("Expense");
    expect(spend.merchant).not.toMatch(/\d{8}/);
    const payment = saved.find((txn) => txn.amountPaise === 1624168)!;
    expect(payment.flags.isLiabilitySettlement).toBe(true);
    expect(payment.flags.countsAsIncome).toBe(false);
    expect(saved.find((txn) => txn.amountPaise === 2085)!.transactionType).toBe("Refund");
    expect(decemberFigures(saved).incomePaise).toBe(0);
  });

  test("bank-side card bill payment links to the card instead of duplicating", () => {
    const world = new TestWorld();
    const bank = new TextEncoder().encode("Date,Narration,Debit,Credit\n2026-12-05,BIL/ONL/ICICI Credit Card payment,16241.68,");
    const bankPreview = previewStatementFile("bank.csv", bank, world.pipeline);
    commitStatementFile("bank.csv", bank, bankPreview.mapping!, new Set(readyRowNumbers(bankPreview)), world.pipeline);
    const card = new TextEncoder().encode("Date,Narration,Debit,Credit\n2026-12-05,BBPS Payment received,,16241.68");
    const cardPreview = previewStatementFile("cc.csv", card, world.pipeline, { cardLast4: "3002" });
    expect(cardPreview.rows[0].duplicateOf).not.toBeNull();
    commitStatementFile("cc.csv", card, cardPreview.mapping!, new Set([cardPreview.rows[0].rowNumber]), world.pipeline, { cardLast4: "3002" });
    const saved = world.repository.all();
    expect(saved).toHaveLength(1);
    expect(saved[0].flags.isLiabilitySettlement).toBe(true);
    expect(saved[0].cardLast4).toBe("3002");
    expect(saved[0].paymentMethod).not.toBe("Credit Card");
  });

  test("card statement summary is read from plain text", () => {
    const info = cardStatementInfoFromText(
      "Card 4315XXXXXXXX3002 Statement period : November 13, 2026 to December 12, 2026 Total Amount Due ₹5,897.91 Minimum Amount Due ₹300.00 Payment Due Date December 30, 2026 Example: Payment due date: Oct 26, 2025",
    );
    expect(info.last4).toBe("3002");
    expect(info.periodEnd?.slice(0, 10)).toBe("2026-12-12");
    expect(info.totalDuePaise).toBe(589_791);
    expect(info.minimumDuePaise).toBe(30_000);
    expect(info.dueDate?.slice(0, 10)).toBe("2026-12-30");

    const pair = cardStatementInfoFromText(
      "Card 4315XXXXXXXX2004 ₹10,300.00 ₹57,127.06 December 20, 2026 January 7, 2027 Statement period : November 21, 2026 to December 20, 2026",
    );
    expect(pair.periodEnd?.slice(0, 10)).toBe("2026-12-20");
    expect(pair.dueDate?.slice(0, 10)).toBe("2027-01-07");
  });

  test("an unknown file is refused without writing", () => {
    const world = new TestWorld();
    expect(() => previewStatementFile("notes.bin", new Uint8Array([1, 2, 3, 4]), world.pipeline)).toThrow(/CSV, XLSX, or PDF/);
    expect(world.repository.all()).toEqual([]);
  });
});
