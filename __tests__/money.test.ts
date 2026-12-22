import { CategoryCatalog, CategoryID, classifyMerchant } from "../src/core/category";
import { parseBankDate } from "../src/core/dateParser";
import { displayPaise, parsePaise } from "../src/core/money";
import { makeTransaction, testDate } from "./support";

describe("Money and merchants", () => {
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
});
