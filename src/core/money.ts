import { saturatingAdd, saturatingMultiply } from "./paiseMath";

export interface Money {
  paise: number;
  currencyCode: string;
}

export function money(paise: number, currencyCode = "INR"): Money {
  if (!Number.isInteger(paise)) {
    throw new Error("Money.paise must be an integer.");
  }
  return { paise, currencyCode: currencyCode.toUpperCase() };
}

export function inr(rupees: number, extraPaise = 0): Money | null {
  if (!Number.isInteger(rupees) || extraPaise < 0 || extraPaise >= 100) return null;
  const scaled = saturatingMultiply(rupees, 100);
  if (scaled == null) return null;
  return money(scaled + extraPaise, "INR");
}

export function rupeePart(value: Money): number {
  return Math.trunc(value.paise / 100);
}

export function paisePart(value: Money): number {
  const remainder = value.paise % 100;
  return remainder < 0 ? -remainder : remainder;
}

export function adding(left: Money, right: Money): Money | null {
  if (left.currencyCode !== right.currencyCode) return null;
  return money(saturatingAdd(left.paise, right.paise), left.currencyCode);
}

export function groupIndian(value: number): string {
  const digits = String(value);
  if (digits.length <= 3) return digits;
  const tail = digits.slice(-3);
  let head = digits.slice(0, -3);
  const groups: string[] = [];
  while (head.length > 2) {
    groups.unshift(head.slice(-2));
    head = head.slice(0, -2);
  }
  if (head.length > 0) groups.unshift(head);
  return groups.join(",") + "," + tail;
}

export function displayMoney(value: Money): string {
  const negative = value.paise < 0;
  const magnitude = value.paise === MIN_SAFE ? MAX_SAFE : Math.abs(value.paise);
  const rupees = Math.trunc(magnitude / 100);
  const fraction = magnitude % 100;
  const symbol = value.currencyCode === "INR" ? "₹" : value.currencyCode + " ";
  const sign = negative ? "-" : "";
  return sign + symbol + groupIndian(rupees) + "." + String(fraction).padStart(2, "0");
}

const MIN_SAFE = Number.MIN_SAFE_INTEGER;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

export function displayPaise(paise: number, currencyCode = "INR"): string {
  return displayMoney(money(paise, currencyCode));
}

/**
 * Parses `1,25,000.50`, `Rs. 10.2`, or `499` into paise without binary floating point.
 * One fractional digit is tenths of a rupee (`10.2` → 1020 paise). More than two fractional digits is rejected.
 */
export function parsePaise(text: string): number | null {
  let cleaned = text.trim();
  if (cleaned.startsWith("\uFEFF")) cleaned = cleaned.slice(1);
  cleaned = cleaned.replace(/,/g, "").replace(/ /g, "");
  if (cleaned.endsWith("/-")) cleaned = cleaned.slice(0, -2);
  if (cleaned.startsWith("+")) cleaned = cleaned.slice(1);
  if (cleaned.startsWith("-") || cleaned.startsWith("(")) return null;

  const lower = cleaned.toLowerCase();
  for (const prefix of ["₹", "inr", "rs."]) {
    if (lower.startsWith(prefix)) {
      cleaned = cleaned.slice(prefix.length);
      break;
    }
  }
  if (cleaned.toLowerCase().startsWith("rs")) {
    const remainder = cleaned.slice(2);
    if (remainder.length > 0 && (/[0-9]/.test(remainder[0]) || remainder[0] === ".")) {
      cleaned = remainder;
    }
  }
  cleaned = cleaned.trim();
  if (cleaned.length === 0) return null;

  const pieces = cleaned.split(".");
  if (pieces.length > 2) return null;
  const rupeeText = pieces[0];
  if (rupeeText.length === 0 || /[^0-9]/.test(rupeeText)) return null;
  const rupees = Number(rupeeText);
  if (!Number.isSafeInteger(rupees)) return null;

  let fraction = 0;
  if (pieces.length === 2) {
    let digits = pieces[1];
    if (digits.length === 0) {
      fraction = 0;
    } else {
      if (digits.length > 2 || /[^0-9]/.test(digits)) return null;
      if (digits.length === 1) digits += "0";
      fraction = Number(digits);
    }
  }

  if (rupees > Math.floor((Number.MAX_SAFE_INTEGER - fraction) / 100)) return null;
  return rupees * 100 + fraction;
}
