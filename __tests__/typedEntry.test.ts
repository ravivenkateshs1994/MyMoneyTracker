import { CategoryID } from "../src/core/category";
import { indiaParts } from "../src/core/calendar";
import { parseTypedPayment } from "../src/core/typedEntry";
import { testDate } from "./support";

describe("Typed payment phrases", () => {
  test("Dinner at Toit 1450 yesterday becomes a food expense", () => {
    const parsed = parseTypedPayment("Dinner at Toit 1450 yesterday", testDate(2026, 12, 22));
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(145_000);
    expect(parsed?.merchant.toLowerCase()).toContain("toit");
    expect(indiaParts(parsed!.transactionDate).day).toBe(21);
    expect(parsed?.transactionType).toBe("Expense");
    expect(parsed?.categoryID).toBe(CategoryID.food);
  });

  test("uber 340 today uses the transport category", () => {
    const parsed = parseTypedPayment("uber 340", testDate(2026, 12, 22));
    expect(parsed?.merchant).toBe("Uber");
    expect(parsed?.amountPaise).toBe(34_000);
    expect(parsed?.categoryID).toBe(CategoryID.transport);
  });
});
