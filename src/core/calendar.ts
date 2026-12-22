import type { YearMonth } from "./types";

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

export function indiaDate(year: number, month: number, day: number, hour = 12): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23) return null;
  const utcMs = Date.UTC(year, month - 1, day, hour, 0, 0) - IST_OFFSET_MS;
  const probe = new Date(utcMs + IST_OFFSET_MS);
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day ||
    probe.getUTCHours() !== hour
  ) {
    return null;
  }
  return new Date(utcMs).toISOString();
}

export function parseIso(iso: string): Date {
  return new Date(iso);
}

export function indiaParts(iso: string): { year: number; month: number; day: number } {
  const shifted = new Date(parseIso(iso).getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

export function startOfIndiaDay(iso: string): number {
  const parts = indiaParts(iso);
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

export function dayDistance(from: string, to: string): number {
  const start = startOfIndiaDay(from);
  const end = startOfIndiaDay(to);
  return Math.round((end - start) / 86_400_000);
}

export function makeYearMonth(year: number, month: number): YearMonth | null {
  if (!Number.isInteger(year) || !Number.isInteger(month)) return null;
  if (month < 1 || month > 12 || year < 1 || year > 9999) return null;
  return { year, month };
}

export function yearMonthContaining(iso: string): YearMonth {
  const parts = indiaParts(iso);
  return { year: parts.year, month: Math.min(12, Math.max(1, parts.month)) };
}

export function yearMonthLabel(month: YearMonth): string {
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  if (month.month < 1 || month.month > 12) return `${month.month}/${month.year}`;
  return `${names[month.month - 1]} ${month.year}`;
}

export function yearMonthContains(month: YearMonth, iso: string): boolean {
  const parts = indiaParts(iso);
  return parts.year === month.year && parts.month === month.month;
}

export function compareYearMonth(a: YearMonth, b: YearMonth): number {
  if (a.year !== b.year) return a.year - b.year;
  return a.month - b.month;
}

export function addMonths(month: YearMonth, offset: number): YearMonth | null {
  const absolute = month.year * 12 + (month.month - 1) + offset;
  if (absolute < 0) return null;
  return makeYearMonth(Math.floor(absolute / 12), (absolute % 12) + 1);
}

/** Offsets from the current month, newest first. Negative values are older months. */
export function monthOffsetsFromNow(now: YearMonth, backMonths: number, forwardMonths = 0): number[] {
  const offsets: number[] = [];
  for (let offset = forwardMonths; offset >= -backMonths; offset -= 1) {
    if (addMonths(now, offset)) offsets.push(offset);
  }
  return offsets;
}

export function monthsUntil(from: YearMonth, to: YearMonth): number {
  return to.year * 12 + to.month - (from.year * 12 + from.month);
}

export function addDays(iso: string, days: number): string {
  return new Date(parseIso(iso).getTime() + days * 86_400_000).toISOString();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function formatIndiaDate(iso: string): string {
  const parts = indiaParts(iso);
  return `${String(parts.day).padStart(2, "0")}-${String(parts.month).padStart(2, "0")}-${parts.year}`;
}
