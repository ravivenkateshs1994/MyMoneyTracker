import { CategoryCatalog } from "../src/core/category";
import { parseIngestText } from "../server/smsParser";

describe("parseIngestText (iOS Shortcuts & Indian bank SMS)", () => {
  const categories = CategoryCatalog.standard().categories;

  test("parses HDFC UPI debit SMS", () => {
    const sms = "Rs. 450.00 debited from A/c XX1234 on 22-12-26 to VPA swiggy@icici (UPI Ref No 435612345678).";
    const parsed = parseIngestText(sms, categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(45000);
    expect(parsed?.transactionType).toBe("Expense");
    expect(parsed?.paymentMethod).toBe("UPI");
    expect(parsed?.merchant.toLowerCase()).toContain("swiggy");
  });

  test("parses ICICI Credit Card spend SMS", () => {
    const sms = "INR 1,450.50 spent on ICICI Bank Credit Card XX9012 on 22-Dec-26 at TOIT BREWPUB. Avl Lmt INR 98,549.50.";
    const parsed = parseIngestText(sms, categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(145050);
    expect(parsed?.transactionType).toBe("Expense");
    expect(parsed?.paymentMethod).toBe("Credit Card");
    expect(parsed?.merchant).toBe("TOIT BREWPUB");
  });

  test("parses bank credit SMS as Income", () => {
    const sms = "Your A/c XX4321 is credited with Rs 85,000.00 on 01-12-2026 by ACME CORP SALARY.";
    const parsed = parseIngestText(sms, categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(8500000);
    expect(parsed?.transactionType).toBe("Income");
  });

  test("parses 1-tap quick text from iOS Shortcut", () => {
    const parsed = parseIngestText("Tea 40", categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(4000);
    expect(parsed?.merchant).toBe("Tea");
  });
});
