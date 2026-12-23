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

export const DEFAULT_SALARY_DAY = 28;

/** A salary cycle, e.g. 28 Nov 2026 – 27 Dec 2026 inclusive. Dates are India dates. */
export interface SalaryCycle {
  /** YYYY-MM-DD, always on the salary day. */
  startDate: string;
  /** YYYY-MM-DD inclusive, the day before the next cycle starts. */
  endDate: string;
  startIso: string;
  endIso: string;
  /** Calendar month the cycle starts in; budgets are keyed by this. */
  startYearMonth: YearMonth;
  days: number;
}

export function normalizeSalaryDay(day: unknown): number {
  const value = typeof day === "number" ? day : Number(day);
  if (!Number.isInteger(value) || value < 1 || value > 28) return DEFAULT_SALARY_DAY;
  return value;
}

function ymdString(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function indiaDateString(iso: string): string {
  const parts = indiaParts(iso);
  return ymdString(parts.year, parts.month, parts.day);
}

function parseYmdString(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (indiaDate(year, month, day) == null) return null;
  return { year, month, day };
}

function shiftYmd(year: number, month: number, day: number, monthOffset: number, dayOffset: number): { year: number; month: number; day: number } {
  const base = new Date(Date.UTC(year, month - 1 + monthOffset, day + dayOffset));
  return { year: base.getUTCFullYear(), month: base.getUTCMonth() + 1, day: base.getUTCDate() };
}

export function salaryCycleFromStart(startDate: string, salaryDay: number = DEFAULT_SALARY_DAY): SalaryCycle | null {
  const day = normalizeSalaryDay(salaryDay);
  const start = parseYmdString(startDate);
  if (!start || start.day !== day) return null;
  const nextStart = shiftYmd(start.year, start.month, day, 1, 0);
  const end = shiftYmd(nextStart.year, nextStart.month, nextStart.day, 0, -1);
  const startIso = indiaDate(start.year, start.month, start.day);
  const endIso = indiaDate(end.year, end.month, end.day);
  if (!startIso || !endIso) return null;
  const days = Math.round(
    (Date.UTC(end.year, end.month - 1, end.day) - Date.UTC(start.year, start.month - 1, start.day)) / 86_400_000,
  ) + 1;
  return {
    startDate: ymdString(start.year, start.month, start.day),
    endDate: ymdString(end.year, end.month, end.day),
    startIso,
    endIso,
    startYearMonth: { year: start.year, month: start.month },
    days,
  };
}

export function salaryCycleContaining(iso: string, salaryDay: number = DEFAULT_SALARY_DAY): SalaryCycle {
  const day = normalizeSalaryDay(salaryDay);
  const parts = indiaParts(iso);
  const start = parts.day >= day
    ? { year: parts.year, month: parts.month, day }
    : shiftYmd(parts.year, parts.month, day, -1, 0);
  // shiftYmd with day=salaryDay is safe (<=28 exists in every month).
  const cycle = salaryCycleFromStart(ymdString(start.year, start.month, day), day);
  // salaryCycleFromStart only fails for an invalid date, which cannot happen for day<=28.
  return cycle ?? salaryCycleFromStart(ymdString(parts.year, parts.month, day), day)!;
}

export function addSalaryCycles(cycle: SalaryCycle, offset: number, salaryDay: number = DEFAULT_SALARY_DAY): SalaryCycle | null {
  const day = normalizeSalaryDay(salaryDay);
  const start = parseYmdString(cycle.startDate);
  if (!start || start.day !== day) return null;
  const shifted = shiftYmd(start.year, start.month, start.day, offset, 0);
  return salaryCycleFromStart(ymdString(shifted.year, shifted.month, shifted.day), day);
}

export function salaryCycleContains(cycle: SalaryCycle, iso: string): boolean {
  const date = indiaDateString(iso);
  return date >= cycle.startDate && date <= cycle.endDate;
}

const CYCLE_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "28 Nov – 27 Dec 2026", or "28 Dec 2026 – 27 Jan 2027" across years. */
export function salaryCycleLabel(cycle: SalaryCycle): string {
  const start = parseYmdString(cycle.startDate);
  const end = parseYmdString(cycle.endDate);
  if (!start || !end) return `${cycle.startDate} – ${cycle.endDate}`;
  const startPart = `${start.day} ${CYCLE_MONTHS[start.month - 1]}`;
  const endPart = `${end.day} ${CYCLE_MONTHS[end.month - 1]}`;
  return start.year === end.year ? `${startPart} – ${endPart} ${end.year}` : `${startPart} ${start.year} – ${endPart} ${end.year}`;
}

/** "28 Nov 2026" for a YYYY-MM-DD India date. */
export function formatYmdLabel(date: string): string {
  const parts = parseYmdString(date);
  if (!parts) return date;
  return `${parts.day} ${CYCLE_MONTHS[parts.month - 1]} ${parts.year}`;
}

/** Budgets stay calendar-month keyed; a cycle uses the budget of the month it ends in. */
export function salaryCycleBudgetMonth(cycle: SalaryCycle): YearMonth {
  return yearMonthContaining(cycle.endIso);
}
