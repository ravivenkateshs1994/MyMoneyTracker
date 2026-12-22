import { makeYearMonth, monthOffsetsFromNow } from "../src/core/calendar";

test("month offsets include older years", () => {
  const now = makeYearMonth(2026, 12)!;
  const offsets = monthOffsetsFromNow(now, 14, 1);
  expect(offsets[0]).toBe(1);
  expect(offsets).toContain(0);
  expect(offsets).toContain(-12);
  expect(offsets.at(-1)).toBe(-14);
});
