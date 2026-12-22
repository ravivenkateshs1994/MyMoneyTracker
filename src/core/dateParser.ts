import { indiaDate } from "./calendar";

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function expandYear(yearText: string): number | null {
  const year = Number(yearText);
  if (!Number.isInteger(year)) return null;
  if (yearText.length <= 2) return 2000 + year;
  return year;
}

/** Two-digit years are read as 2000+yy. The result is noon in Asia/Kolkata so the civil day is stable. */
export function parseBankDate(text: string): string | null {
  const named = text.match(
    /(\d{1,2})[-\/\s](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*[-\/\s](\d{2,4})/i,
  );
  if (named) {
    const day = Number(named[1]);
    const month = MONTHS[named[2].toLowerCase()];
    const year = expandYear(named[3]);
    if (month && year != null) {
      const date = indiaDate(year, month, day);
      if (date) return date;
    }
  }
  const iso = text.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (iso) {
    const date = indiaDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (date) return date;
  }
  const dmy = text.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\b/);
  if (dmy) {
    const year = expandYear(dmy[3]);
    if (year != null) {
      const date = indiaDate(year, Number(dmy[2]), Number(dmy[1]));
      if (date) return date;
    }
  }
  return null;
}
