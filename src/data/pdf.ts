import { inflateSync } from "fflate";
import { parseStatementLines } from "./statementLines";

function latin1(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

function inflatePdf(bytes: Uint8Array): Uint8Array | null {
  try {
    return inflateSync(bytes);
  } catch {
    try {
      return inflateSync(bytes.slice(2));
    } catch {
      return null;
    }
  }
}

function unescapePdf(literal: string): string {
  return literal
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\")
    .replace(/\\([0-7]{1,3})/g, (_, octal: string) => String.fromCharCode(parseInt(octal, 8)));
}

function stringsFromContent(content: string): string {
  const tokens = content.split(/(T\*|'|\((?:\\.|[^\\)])*\)|<[\s0-9A-Fa-f]+>)/);
  const parts: string[] = [];
  for (const token of tokens) {
    if (!token) continue;
    if (token === "T*" || token === "'") {
      parts.push("\n");
      continue;
    }
    if (token.startsWith("(") && token.endsWith(")")) {
      parts.push(unescapePdf(token.slice(1, -1)));
      continue;
    }
    if (token.startsWith("<") && token.endsWith(">")) {
      const digits = token.slice(1, -1).replace(/\s/g, "");
      if (digits.length >= 2 && digits.length % 2 === 0) {
        let decoded = "";
        for (let index = 0; index < digits.length; index += 2) {
          decoded += String.fromCharCode(parseInt(digits.slice(index, index + 2), 16));
        }
        parts.push(decoded);
      }
    }
  }
  return parts.join("");
}

/** Pulls visible text from a typical bank PDF. Scanned image PDFs have no text to extract. */
export function extractPdfText(bytes: Uint8Array): string {
  const source = latin1(bytes);
  if (!source.startsWith("%PDF")) {
    throw new Error("This file is not a PDF.");
  }
  const chunks: string[] = [];
  const streamAt = /stream\r?\n/g;
  let found = streamAt.exec(source);
  while (found) {
    const headerStart = source.lastIndexOf("<<", found.index);
    const header = headerStart >= 0 ? source.slice(headerStart, found.index) : "";
    const start = found.index + found[0].length;
    const lengthMatch = header.match(/\/Length\s+(\d+)/);
    let end = source.indexOf("endstream", start);
    if (lengthMatch) {
      const declared = start + Number(lengthMatch[1]);
      if (declared <= source.length) end = declared;
    }
    if (end < 0) break;
    let payload = bytes.slice(start, end);
    if (payload[payload.length - 1] === 0x0a) payload = payload.slice(0, -1);
    if (payload[payload.length - 1] === 0x0d) payload = payload.slice(0, -1);
    const filtered = /\/Filter\s*\/FlateDecode/.test(header) || /\/Filter\s*\[\s*\/FlateDecode/.test(header);
    const decoded = filtered ? inflatePdf(payload) : payload;
    if (decoded) {
      const content = latin1(decoded);
      if (/Tj|TJ|T\*|Td|Tm|'/.test(content) || /\(.*\)/.test(content)) {
        chunks.push(stringsFromContent(content));
      }
    }
    streamAt.lastIndex = end + 9;
    found = streamAt.exec(source);
  }
  const text = chunks.join("\n").replace(/[ \t]+/g, " ").trim();
  if (text.length < 8) {
    throw new Error("This PDF has no extractable text. Use a CSV or Excel export from the bank, not a scanned image.");
  }
  return text;
}

export { parseStatementLines };

export function pdfToTable(bytes: Uint8Array): string[][] {
  return parseStatementLines(extractPdfText(bytes));
}
