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

function decodeHexString(hex: string): string {
  const digits = hex.replace(/\s/g, "");
  if (digits.length < 2 || digits.length % 2 !== 0) return "";
  let decoded = "";
  for (let index = 0; index < digits.length; index += 2) {
    decoded += String.fromCharCode(parseInt(digits.slice(index, index + 2), 16));
  }
  return decoded;
}

const ICICI_DIGITS: Record<string, string> = {
  H: "1",
  I: "2",
  J: "3",
  K: "4",
  L: "5",
  M: "6",
  N: "7",
  O: "8",
  P: "9",
  Q: "0",
  Á: "₹",
};

/** Decodes ICICI's custom digit font (H–Q = 1–9,0; Á = ₹) when a token is an encoded amount. */
function decodeEncodedAmount(text: string): string {
  if (/^Á?[H-Q][H-Q,]*\.[H-Q]{2}$/.test(text)) {
    return text.replace(/[H-QÁ]/g, (ch) => ICICI_DIGITS[ch] ?? ch);
  }
  return text;
}

function stringsFromContent(content: string): string {
  const tokenPattern =
    /([-+]?\d*\.?\d+)\s+([-+]?\d*\.?\d+)\s+([-+]?\d*\.?\d+)\s+([-+]?\d*\.?\d+)\s+([-+]?\d*\.?\d+)\s+([-+]?\d*\.?\d+)\s+Tm\b|([-+]?\d*\.?\d+)\s+([-+]?\d*\.?\d+)\s+T[dD]\b|(\d+)\s+Tr\b|\b([qQ])\b|T\*|'|\((?:\\.|[^\\)])*\)|<[\s0-9A-Fa-f]+>/g;
  const parts: string[] = [];
  let lastY: number | null = null;
  let renderMode = 0;
  const renderStack: number[] = [];
  let match = tokenPattern.exec(content);
  while (match) {
    const token = match[0];
    if (match[9] !== undefined) {
      renderMode = Number(match[9]);
    } else if (match[10] === "q") {
      renderStack.push(renderMode);
    } else if (match[10] === "Q") {
      renderMode = renderStack.pop() ?? 0;
    } else if (renderMode === 3) {
      // PDF text rendering mode 3 is invisible (neither fill nor stroke); banks use it for decoy layers.
    } else if (match[6] !== undefined) {
      const y = Number(match[6]);
      if (lastY !== null && Math.abs(y - lastY) > 2) parts.push("\n");
      else if (parts.length > 0) parts.push(" ");
      lastY = y;
    } else if (match[8] !== undefined) {
      const dx = Number(match[7]);
      const dy = Number(match[8]);
      if (Math.abs(dy) > 2) {
        parts.push("\n");
        if (lastY !== null) lastY += dy;
      } else if (Math.abs(dx) > 0 && parts.length > 0) {
        parts.push(" ");
      }
    } else if (token === "T*" || token === "'") {
      parts.push("\n");
    } else if (token.startsWith("(") && token.endsWith(")")) {
      parts.push(decodeEncodedAmount(unescapePdf(token.slice(1, -1))));
    } else if (token.startsWith("<") && token.endsWith(">")) {
      parts.push(decodeEncodedAmount(decodeHexString(token.slice(1, -1))));
    }
    match = tokenPattern.exec(content);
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
      if (!/<x:xmpmeta|<rdf:RDF|xmlns:/.test(content) && (/Tj|TJ|T\*|Td|Tm|'/.test(content) || /\(.*\)/.test(content))) {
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
