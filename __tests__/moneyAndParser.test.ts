import { CategoryCatalog, CategoryID, classifyMerchant } from "../src/core/category";
import { parseBankDate } from "../src/core/dateParser";
import { displayPaise, parsePaise } from "../src/core/money";
import { bankMessage, IndianBankProfiles, parseMessage } from "../src/core/parser";
import { receiptExtraction } from "../src/core/receipt";
import { confirmedOutcome, decemberFigures, makeTransaction, TestWorld, testDate } from "./support";

describe("Money and parser", () => {
  test("paise parsing rejects binary fractions and extra decimals", () => {
    expect(parsePaise("1,25,000.50")).toBe(12_500_050);
    expect(parsePaise("1,234.10")).toBe(123_410);
    expect(parsePaise("0.10")).toBe(10);
    expect(parsePaise("0.01")).toBe(1);
    expect(parsePaise("10.2")).toBe(1_020);
    expect(parsePaise("499")).toBe(49_900);
    expect(parsePaise("Rs. 250/-")).toBe(25_000);
    expect(parsePaise("10.999")).toBeNull();
    expect(parsePaise("")).toBeNull();
    expect(parsePaise("-10")).toBeNull();
  });

  test("money display and JSON stay on integer paise", () => {
    expect(displayPaise(123_456)).toBe("₹1,234.56");
    expect(displayPaise(12_500_050)).toBe("₹1,25,000.50");
    expect(displayPaise(-500)).toBe("-₹5.00");
    const transaction = makeTransaction({
      paise: 25_000,
      type: "Expense",
      category: CategoryID.food,
      merchant: "Swiggy",
      date: testDate(2026, 12, 21),
    });
    const json = JSON.stringify(transaction);
    expect(json).toContain('"amountPaise":25000');
    expect(json).not.toContain('"amountPaise":25000.');
    expect(json).not.toContain('"amount":');
  });

  test("invalid calendar date is not read", () => {
    expect(parseBankDate("31-02-2026")).toBeNull();
    expect(parseBankDate("21-Dec-2026")).toBe(testDate(2026, 12, 21));
    expect(parseBankDate("2026-12-01")).toBe(testDate(2026, 12, 1));
  });

  test("known merchants and learning override", () => {
    const brands: Array<[string, string]> = [
      ["Swiggy", CategoryID.food],
      ["Zomato", CategoryID.food],
      ["Amazon", CategoryID.shopping],
      ["Flipkart", CategoryID.shopping],
      ["Myntra", CategoryID.shopping],
      ["Uber", CategoryID.transport],
      ["Ola", CategoryID.transport],
      ["Rapido", CategoryID.transport],
      ["Zepto", CategoryID.groceries],
      ["Blinkit", CategoryID.groceries],
      ["BigBasket", CategoryID.groceries],
      ["Jio", CategoryID.utilities],
      ["Airtel", CategoryID.utilities],
      ["Netflix", CategoryID.subscriptions],
      ["Spotify", CategoryID.subscriptions],
    ];
    const catalog = CategoryCatalog.standard();
    for (const [name, category] of brands) {
      const decision = classifyMerchant(name, catalog, () => null);
      expect(decision.categoryID).toBe(category);
      expect(decision.isCertain).toBe(true);
    }
    const instamart = classifyMerchant("Swiggy Instamart", catalog, () => null);
    expect(instamart.categoryID).toBe(CategoryID.groceries);
    const learned = classifyMerchant("Swiggy", catalog, (key) => (key === "swiggy" ? CategoryID.entertainment : null));
    expect(learned.categoryID).toBe(CategoryID.entertainment);
    expect(learned.fromLearning).toBe(true);
    const custom = CategoryCatalog.standard();
    const pets = custom.addCustom("Pets", "consumption");
    expect(pets.isCustom).toBe(true);
    expect(custom.contains(pets.id)).toBe(true);
  });

  test("balance is not the transaction amount and PAN is not kept", () => {
    const text =
      "INR 250.00 debited from A/c XX1234 on 21-12-2026 to VPA swiggy@ybl (UPI Ref 123456789012). Avl Bal INR 10,000.00 SYNTHETIC-BODY-MARKER 9999888877776666";
    const parsed = parseMessage(bankMessage(text));
    expect(parsed.fields.amountPaise).toBe(25_000);
    expect(parsed.fields.reportedBalancePaise).toBe(1_000_000);
    expect(parsed.fields.merchant?.toLowerCase()).toBe("swiggy");
    expect(parsed.fields.upiID).toBe("swiggy@ybl");
    expect(parsed.fields.referenceID).toBe("123456789012");
    expect(parsed.fields.sensitiveCredentialMessage).toBe(false);
    const world = new TestWorld();
    const transaction = confirmedOutcome(world.ingest(text));
    const encoded = JSON.stringify(transaction);
    expect(encoded).not.toContain("SYNTHETIC-BODY-MARKER");
    expect(encoded).not.toContain("9999888877776666");
    expect(transaction.amountPaise).toBe(25_000);
    expect(transaction.categoryID).toBe(CategoryID.food);
    expect(transaction.paymentMethod).toBe("UPI");
    expect(decemberFigures(world.repository.all()).availableBalancePaise).toBeNull();
  });

  test("receipt lines become fields without keeping the lines", () => {
    const extraction = receiptExtraction(["CAFE DAY", "21/12/2026", "Subtotal INR 100.00", "Total INR 150.00"]);
    expect(extraction.amountPaise).toBe(15_000);
    expect(extraction.merchant).toBe("CAFE DAY");
    expect(extraction.transactionDate).toBe(testDate(2026, 12, 21));
    expect(JSON.stringify(extraction)).not.toContain("Subtotal");
  });

  test("bank profiles do not treat UPI handles as the bank", () => {
    const hdfc = parseMessage(bankMessage("INR 20.00 spent on HDFC Bank Credit Card XX4321 at AMAZON on 21-12-2026."));
    expect(hdfc.fields.bankIdentifier).toBe("HDFC");
    const sbi = parseMessage(bankMessage("INR 20.00 spent on SBI Debit Card XX1234 at ZOMATO on 21-12-2026."));
    expect(sbi.fields.bankIdentifier).toBe("SBI");
    const handleOnly = parseMessage(
      bankMessage("INR 20.00 credited from VPA friend@okicici on 21-12-2026. UPI Ref 555666777888."),
    );
    expect(handleOnly.fields.bankIdentifier).toBeNull();
    expect(IndianBankProfiles.length).toBe(8);
  });

  test("credit card last four is kept from a masked card token", () => {
    const parsed = parseMessage(
      bankMessage("INR 2,000.00 spent on HDFC Bank Credit Card XX4321 at SWIGGY on 01-12-2026. Ref CCFOOD12345."),
    );
    expect(parsed.fields.cardLast4).toBe("4321");
  });

  test("reference tokens such as USD123456 are not a second amount", () => {
    const parsed = parseMessage(bankMessage("USD 10.00 debited towards AMAZON on 21-12-2026. Ref USD123456."));
    expect(parsed.fields.amountPaise).toBe(1000);
    expect(parsed.fields.candidateAmountsPaise).toEqual([1000]);
    expect(parsed.fields.ambiguousAmount).toBe(false);
    expect(parsed.fields.currencyCode).toBe("USD");
    expect(parsed.fields.referenceID).toBe("USD123456");
  });
});
