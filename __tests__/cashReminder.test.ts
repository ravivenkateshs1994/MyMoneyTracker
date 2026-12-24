import { istClock, REMINDER_GRACE_MINUTES, reminderDue } from "../server/cashReminder";

describe("cash reminder schedule", () => {
  test("istClock converts UTC to the IST date and minute", () => {
    expect(istClock(new Date("2026-12-24T15:37:00Z"))).toEqual({ ymd: "2026-12-24", minutes: 21 * 60 + 7, hhmm: "21:07" });
    expect(istClock(new Date("2026-12-24T19:00:00Z"))).toEqual({ ymd: "2026-12-25", minutes: 30, hhmm: "00:30" });
  });

  test("is due from the exact chosen minute through the grace window", () => {
    const target = 21 * 60 + 37;
    expect(reminderDue(target - 1, "21:37")).toBe(false);
    expect(reminderDue(target, "21:37")).toBe(true);
    expect(reminderDue(target + REMINDER_GRACE_MINUTES, "21:37")).toBe(true);
    expect(reminderDue(target + REMINDER_GRACE_MINUTES + 1, "21:37")).toBe(false);
  });

  test("does not wrap a late-night reminder into the next morning", () => {
    expect(reminderDue(23 * 60 + 59, "23:59")).toBe(true);
    expect(reminderDue(10, "23:59")).toBe(false);
  });

  test("rejects malformed times", () => {
    expect(reminderDue(600, "25:00")).toBe(false);
    expect(reminderDue(600, "10:5")).toBe(false);
  });
});
