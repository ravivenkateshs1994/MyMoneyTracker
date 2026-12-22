import { newId } from "./ids";
import { merchantKey, cleanedDisplay } from "./merchant";
import { containsToken } from "./privacy";
import type { Category, CategoryGroup } from "./types";

export const CategoryID = {
  food: "food",
  groceries: "groceries",
  shopping: "shopping",
  transport: "transport",
  fuel: "fuel",
  housing: "housing",
  rent: "rent",
  electricity: "electricity",
  utilities: "utilities",
  healthcare: "healthcare",
  education: "education",
  entertainment: "entertainment",
  travel: "travel",
  insurance: "insurance",
  subscriptions: "subscriptions",
  investments: "investments",
  sip: "sip",
  loanEMI: "loan-emi",
  creditCardPayment: "credit-card-payment",
  bankCharges: "bank-charges",
  cashWithdrawal: "cash-withdrawal",
  transfers: "transfers",
  income: "income",
  uncategorized: "uncategorized",
} as const;

const DEFAULTS: Array<{ id: string; name: string; group: CategoryGroup }> = [
  { id: CategoryID.food, name: "Food", group: "consumption" },
  { id: CategoryID.groceries, name: "Groceries", group: "consumption" },
  { id: CategoryID.shopping, name: "Shopping", group: "consumption" },
  { id: CategoryID.transport, name: "Transport", group: "consumption" },
  { id: CategoryID.fuel, name: "Fuel", group: "consumption" },
  { id: CategoryID.housing, name: "Housing", group: "consumption" },
  { id: CategoryID.rent, name: "Rent", group: "consumption" },
  { id: CategoryID.electricity, name: "Electricity", group: "consumption" },
  { id: CategoryID.utilities, name: "Utilities", group: "consumption" },
  { id: CategoryID.healthcare, name: "Healthcare", group: "consumption" },
  { id: CategoryID.education, name: "Education", group: "consumption" },
  { id: CategoryID.entertainment, name: "Entertainment", group: "consumption" },
  { id: CategoryID.travel, name: "Travel", group: "consumption" },
  { id: CategoryID.insurance, name: "Insurance", group: "consumption" },
  { id: CategoryID.subscriptions, name: "Subscriptions", group: "consumption" },
  { id: CategoryID.investments, name: "Investments", group: "investment" },
  { id: CategoryID.sip, name: "SIP", group: "investment" },
  { id: CategoryID.loanEMI, name: "Loan EMI", group: "consumption" },
  { id: CategoryID.creditCardPayment, name: "Credit Card Payment", group: "transfer" },
  { id: CategoryID.bankCharges, name: "Bank Charges", group: "consumption" },
  { id: CategoryID.cashWithdrawal, name: "Cash Withdrawal", group: "transfer" },
  { id: CategoryID.transfers, name: "Transfers", group: "transfer" },
  { id: CategoryID.income, name: "Income", group: "income" },
  { id: CategoryID.uncategorized, name: "Uncategorized", group: "system" },
];

export class CategoryCatalog {
  categories: Category[];

  constructor(categories: Category[]) {
    this.categories = categories;
  }

  static standard(): CategoryCatalog {
    return new CategoryCatalog(
      DEFAULTS.map((item) => ({
        id: item.id,
        name: item.name,
        parentID: null,
        isCustom: false,
        group: item.group,
      })),
    );
  }

  category(id: string): Category | undefined {
    return this.categories.find((item) => item.id === id);
  }

  name(forId: string): string {
    return this.category(forId)?.name ?? forId;
  }

  contains(id: string): boolean {
    return this.category(id) != null;
  }

  addCustom(name: string, group: CategoryGroup, parentID: string | null = null): Category {
    const trimmed = name.trim();
    const category: Category = {
      id: "custom-" + newId().toLowerCase(),
      name: trimmed.length === 0 ? "Custom" : trimmed,
      parentID,
      isCustom: true,
      group,
    };
    this.categories.push(category);
    return category;
  }
}

interface Rule {
  keyword: string;
  categoryID: string;
  canonicalName: string | null;
}

const RULES: Rule[] = [
  { keyword: "swiggy instamart", categoryID: CategoryID.groceries, canonicalName: "Swiggy Instamart" },
  { keyword: "swiggy", categoryID: CategoryID.food, canonicalName: "Swiggy" },
  { keyword: "zomato", categoryID: CategoryID.food, canonicalName: "Zomato" },
  { keyword: "amazon", categoryID: CategoryID.shopping, canonicalName: "Amazon" },
  { keyword: "flipkart", categoryID: CategoryID.shopping, canonicalName: "Flipkart" },
  { keyword: "myntra", categoryID: CategoryID.shopping, canonicalName: "Myntra" },
  { keyword: "uber", categoryID: CategoryID.transport, canonicalName: "Uber" },
  { keyword: "ola", categoryID: CategoryID.transport, canonicalName: "Ola" },
  { keyword: "rapido", categoryID: CategoryID.transport, canonicalName: "Rapido" },
  { keyword: "zepto", categoryID: CategoryID.groceries, canonicalName: "Zepto" },
  { keyword: "blinkit", categoryID: CategoryID.groceries, canonicalName: "Blinkit" },
  { keyword: "bigbasket", categoryID: CategoryID.groceries, canonicalName: "BigBasket" },
  { keyword: "big basket", categoryID: CategoryID.groceries, canonicalName: "BigBasket" },
  { keyword: "jiomart", categoryID: CategoryID.groceries, canonicalName: "JioMart" },
  { keyword: "jio", categoryID: CategoryID.utilities, canonicalName: "Jio" },
  { keyword: "airtel", categoryID: CategoryID.utilities, canonicalName: "Airtel" },
  { keyword: "netflix", categoryID: CategoryID.subscriptions, canonicalName: "Netflix" },
  { keyword: "spotify", categoryID: CategoryID.subscriptions, canonicalName: "Spotify" },
  { keyword: "hotstar", categoryID: CategoryID.subscriptions, canonicalName: "Hotstar" },
  { keyword: "indian oil", categoryID: CategoryID.fuel, canonicalName: "Indian Oil" },
  { keyword: "indianoil", categoryID: CategoryID.fuel, canonicalName: "Indian Oil" },
  { keyword: "hpcl", categoryID: CategoryID.fuel, canonicalName: "HPCL" },
  { keyword: "bpcl", categoryID: CategoryID.fuel, canonicalName: "BPCL" },
  { keyword: "bescom", categoryID: CategoryID.electricity, canonicalName: "BESCOM" },
  { keyword: "msedcl", categoryID: CategoryID.electricity, canonicalName: "MSEDCL" },
  { keyword: "tatapower", categoryID: CategoryID.electricity, canonicalName: "Tata Power" },
  { keyword: "electricity", categoryID: CategoryID.electricity, canonicalName: null },
  { keyword: "landlord", categoryID: CategoryID.rent, canonicalName: null },
  { keyword: "rent", categoryID: CategoryID.rent, canonicalName: null },
  { keyword: "irctc", categoryID: CategoryID.travel, canonicalName: "IRCTC" },
  { keyword: "makemytrip", categoryID: CategoryID.travel, canonicalName: "MakeMyTrip" },
  { keyword: "lic", categoryID: CategoryID.insurance, canonicalName: "LIC" },
  { keyword: "insurance", categoryID: CategoryID.insurance, canonicalName: null },
  { keyword: "groww", categoryID: CategoryID.investments, canonicalName: "Groww" },
  { keyword: "zerodha", categoryID: CategoryID.investments, canonicalName: "Zerodha" },
  { keyword: "kuvera", categoryID: CategoryID.investments, canonicalName: "Kuvera" },
  { keyword: "apollo pharmacy", categoryID: CategoryID.healthcare, canonicalName: "Apollo Pharmacy" },
  { keyword: "pharmeasy", categoryID: CategoryID.healthcare, canonicalName: "PharmEasy" },
  { keyword: "emi", categoryID: CategoryID.loanEMI, canonicalName: null },
];

export interface MerchantMatch {
  categoryID: string;
  canonicalName: string | null;
  learningKey: string;
  keyword: string;
}

export function bestMerchantMatch(text: string): MerchantMatch | null {
  let winner: Rule | null = null;
  for (const rule of RULES) {
    if (!containsToken(rule.keyword, text)) continue;
    if (winner == null || rule.keyword.length > winner.keyword.length) winner = rule;
  }
  if (!winner) return null;
  return {
    categoryID: winner.categoryID,
    canonicalName: winner.canonicalName,
    learningKey: merchantKey(winner.keyword),
    keyword: winner.keyword,
  };
}

export interface CategoryDecision {
  categoryID: string;
  merchant: string;
  fromLearning: boolean;
  isCertain: boolean;
  learningKey: string;
}

export function classifyMerchant(
  rawMerchant: string,
  catalog: CategoryCatalog,
  learnedCategoryID: (key: string) => string | null,
): CategoryDecision {
  const match = bestMerchantMatch(rawMerchant);
  const display = match?.canonicalName ?? cleanedDisplay(rawMerchant);
  const keys: string[] = [];
  if (match) keys.push(match.learningKey);
  const rawKey = merchantKey(rawMerchant);
  if (rawKey.length > 0 && !keys.includes(rawKey)) keys.push(rawKey);

  for (const key of keys) {
    const learned = learnedCategoryID(key);
    if (learned && catalog.contains(learned)) {
      return { categoryID: learned, merchant: display, fromLearning: true, isCertain: true, learningKey: key };
    }
  }

  if (match && catalog.contains(match.categoryID)) {
    return {
      categoryID: match.categoryID,
      merchant: display,
      fromLearning: false,
      isCertain: true,
      learningKey: match.learningKey,
    };
  }

  return {
    categoryID: CategoryID.uncategorized,
    merchant: display,
    fromLearning: false,
    isCertain: false,
    learningKey: rawKey,
  };
}
