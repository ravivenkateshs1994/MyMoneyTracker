import { addDays, addMonths, indiaDate, indiaParts, startOfIndiaDay, yearMonthContaining } from "./calendar";
import type { RecurrenceFrequency, RecurringRule } from "./types";

export function advanceRecurringDate(iso: string, frequency: RecurrenceFrequency): string {
  if (frequency === "weekly") return addDays(iso, 7);
  const parts = indiaParts(iso);
  const monthOffset = frequency === "monthly" ? 1 : frequency === "quarterly" ? 3 : 12;
  const nextMonth = addMonths(yearMonthContaining(iso), monthOffset);
  if (!nextMonth) return addDays(iso, 30 * monthOffset);
  const lastDay = new Date(Date.UTC(nextMonth.year, nextMonth.month, 0)).getUTCDate();
  const day = Math.min(parts.day, lastDay);
  return indiaDate(nextMonth.year, nextMonth.month, day) ?? addDays(iso, 30 * monthOffset);
}

export function dueRecurringDates(rule: RecurringRule, todayIso: string, limit = 24): string[] {
  if (!rule.active) return [];
  const dates: string[] = [];
  let cursor = rule.nextDate;
  for (let i = 0; i < limit; i += 1) {
    if (startOfIndiaDay(cursor) > startOfIndiaDay(todayIso)) break;
    dates.push(cursor);
    cursor = advanceRecurringDate(cursor, rule.frequency);
  }
  return dates;
}
