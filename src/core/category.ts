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
  recharge: "recharge",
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
  { id: CategoryID.recharge, name: "Recharge", group: "consumption" },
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
  // Food & dining
  { keyword: "swiggy instamart", categoryID: CategoryID.groceries, canonicalName: "Swiggy Instamart" },
  { keyword: "swiggy", categoryID: CategoryID.food, canonicalName: "Swiggy" },
  { keyword: "zomato", categoryID: CategoryID.food, canonicalName: "Zomato" },
  { keyword: "dominos", categoryID: CategoryID.food, canonicalName: "Domino's" },
  { keyword: "mcdonalds", categoryID: CategoryID.food, canonicalName: "McDonald's" },
  { keyword: "starbucks", categoryID: CategoryID.food, canonicalName: "Starbucks" },
  { keyword: "chaayos", categoryID: CategoryID.food, canonicalName: "Chaayos" },
  { keyword: "kfc", categoryID: CategoryID.food, canonicalName: "KFC" },
  { keyword: "haldiram", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "barbeque", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "restaurants", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "restaurant", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "hotels", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "hotel", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "biryani", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "bakery", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "bakes", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "tiffin", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "bhavan", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "sweets", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "kitchen", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "canteen", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "coffee", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "diner", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "resto", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "cafe", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "pizza", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "burger", categoryID: CategoryID.food, canonicalName: null },
  { keyword: "mess", categoryID: CategoryID.food, canonicalName: null },

  // Mobile recharge (broadband & DTH stay in Utilities below)
  { keyword: "mobile recharge", categoryID: CategoryID.recharge, canonicalName: null },
  { keyword: "recharge", categoryID: CategoryID.recharge, canonicalName: null },
  { keyword: "prepaid", categoryID: CategoryID.recharge, canonicalName: null },
  { keyword: "postpaid", categoryID: CategoryID.recharge, canonicalName: null },
  { keyword: "vodafone", categoryID: CategoryID.recharge, canonicalName: "Vi" },
  { keyword: "airtel", categoryID: CategoryID.recharge, canonicalName: "Airtel" },
  { keyword: "bsnl", categoryID: CategoryID.recharge, canonicalName: "BSNL" },
  { keyword: "mtnl", categoryID: CategoryID.recharge, canonicalName: "MTNL" },
  { keyword: "jio", categoryID: CategoryID.recharge, canonicalName: "Jio" },
  { keyword: "vi", categoryID: CategoryID.recharge, canonicalName: "Vi" },

  // Broadband, DTH & utilities
  { keyword: "airtel xstream", categoryID: CategoryID.utilities, canonicalName: "Airtel Xstream" },
  { keyword: "airtel fiber", categoryID: CategoryID.utilities, canonicalName: "Airtel Fiber" },
  { keyword: "act fibernet", categoryID: CategoryID.utilities, canonicalName: "ACT Fibernet" },
  { keyword: "jiofiber", categoryID: CategoryID.utilities, canonicalName: "JioFiber" },
  { keyword: "jio fiber", categoryID: CategoryID.utilities, canonicalName: "JioFiber" },
  { keyword: "fibernet", categoryID: CategoryID.utilities, canonicalName: null },
  { keyword: "broadband", categoryID: CategoryID.utilities, canonicalName: null },
  { keyword: "hathway", categoryID: CategoryID.utilities, canonicalName: "Hathway" },
  { keyword: "excitel", categoryID: CategoryID.utilities, canonicalName: "Excitel" },
  { keyword: "tata play", categoryID: CategoryID.utilities, canonicalName: "Tata Play" },
  { keyword: "tatasky", categoryID: CategoryID.utilities, canonicalName: "Tata Play" },
  { keyword: "sun direct", categoryID: CategoryID.utilities, canonicalName: "Sun Direct" },
  { keyword: "dish tv", categoryID: CategoryID.utilities, canonicalName: "Dish TV" },
  { keyword: "d2h", categoryID: CategoryID.utilities, canonicalName: "d2h" },
  { keyword: "dth", categoryID: CategoryID.utilities, canonicalName: null },
  { keyword: "indane", categoryID: CategoryID.utilities, canonicalName: "Indane Gas" },
  { keyword: "bharatgas", categoryID: CategoryID.utilities, canonicalName: "BharatGas" },
  { keyword: "hp gas", categoryID: CategoryID.utilities, canonicalName: "HP Gas" },
  { keyword: "water bill", categoryID: CategoryID.utilities, canonicalName: null },

  // Subscriptions & OTT
  { keyword: "amazon prime", categoryID: CategoryID.subscriptions, canonicalName: "Amazon Prime" },
  { keyword: "prime video", categoryID: CategoryID.subscriptions, canonicalName: "Prime Video" },
  { keyword: "jiohotstar", categoryID: CategoryID.subscriptions, canonicalName: "JioHotstar" },
  { keyword: "google one", categoryID: CategoryID.subscriptions, canonicalName: "Google One" },
  { keyword: "google play", categoryID: CategoryID.subscriptions, canonicalName: "Google Play" },
  { keyword: "netflix", categoryID: CategoryID.subscriptions, canonicalName: "Netflix" },
  { keyword: "spotify", categoryID: CategoryID.subscriptions, canonicalName: "Spotify" },
  { keyword: "hotstar", categoryID: CategoryID.subscriptions, canonicalName: "Hotstar" },
  { keyword: "youtube", categoryID: CategoryID.subscriptions, canonicalName: "YouTube" },
  { keyword: "apple.com", categoryID: CategoryID.subscriptions, canonicalName: "Apple" },
  { keyword: "icloud", categoryID: CategoryID.subscriptions, canonicalName: "iCloud" },
  { keyword: "chatgpt", categoryID: CategoryID.subscriptions, canonicalName: "ChatGPT" },
  { keyword: "openai", categoryID: CategoryID.subscriptions, canonicalName: "OpenAI" },
  { keyword: "anthropic", categoryID: CategoryID.subscriptions, canonicalName: "Claude" },
  { keyword: "claude", categoryID: CategoryID.subscriptions, canonicalName: "Claude" },
  { keyword: "cursor", categoryID: CategoryID.subscriptions, canonicalName: "Cursor" },
  { keyword: "github", categoryID: CategoryID.subscriptions, canonicalName: "GitHub" },
  { keyword: "notion", categoryID: CategoryID.subscriptions, canonicalName: "Notion" },
  { keyword: "audible", categoryID: CategoryID.subscriptions, canonicalName: "Audible" },
  { keyword: "sony liv", categoryID: CategoryID.subscriptions, canonicalName: "SonyLIV" },
  { keyword: "sonyliv", categoryID: CategoryID.subscriptions, canonicalName: "SonyLIV" },
  { keyword: "jiocinema", categoryID: CategoryID.subscriptions, canonicalName: "JioCinema" },
  { keyword: "zee5", categoryID: CategoryID.subscriptions, canonicalName: "ZEE5" },
  { keyword: "linkedin", categoryID: CategoryID.subscriptions, canonicalName: "LinkedIn" },

  // Travel & Entertainment
  { keyword: "irctc", categoryID: CategoryID.travel, canonicalName: "IRCTC" },
  { keyword: "indigo", categoryID: CategoryID.travel, canonicalName: "IndiGo" },
  { keyword: "air india", categoryID: CategoryID.travel, canonicalName: "Air India" },
  { keyword: "spicejet", categoryID: CategoryID.travel, canonicalName: "SpiceJet" },
  { keyword: "vistara", categoryID: CategoryID.travel, canonicalName: "Vistara" },
  { keyword: "akasa", categoryID: CategoryID.travel, canonicalName: "Akasa Air" },
  { keyword: "makemytrip", categoryID: CategoryID.travel, canonicalName: "MakeMyTrip" },
  { keyword: "goibibo", categoryID: CategoryID.travel, canonicalName: "Goibibo" },
  { keyword: "cleartrip", categoryID: CategoryID.travel, canonicalName: "Cleartrip" },
  { keyword: "easemytrip", categoryID: CategoryID.travel, canonicalName: "EaseMyTrip" },
  { keyword: "redbus", categoryID: CategoryID.travel, canonicalName: "redBus" },
  { keyword: "abhibus", categoryID: CategoryID.travel, canonicalName: "AbhiBus" },
  { keyword: "airbnb", categoryID: CategoryID.travel, canonicalName: "Airbnb" },
  { keyword: "booking.com", categoryID: CategoryID.travel, canonicalName: "Booking.com" },
  { keyword: "agoda", categoryID: CategoryID.travel, canonicalName: "Agoda" },
  { keyword: "yatra", categoryID: CategoryID.travel, canonicalName: "Yatra" },
  { keyword: "oyo", categoryID: CategoryID.travel, canonicalName: "OYO" },
  { keyword: "bookmyshow", categoryID: CategoryID.entertainment, canonicalName: "BookMyShow" },
  { keyword: "cinepolis", categoryID: CategoryID.entertainment, canonicalName: "Cinepolis" },
  { keyword: "multiplex", categoryID: CategoryID.entertainment, canonicalName: null },
  { keyword: "cinema", categoryID: CategoryID.entertainment, canonicalName: null },
  { keyword: "pvr", categoryID: CategoryID.entertainment, canonicalName: "PVR" },
  { keyword: "inox", categoryID: CategoryID.entertainment, canonicalName: "INOX" },
  { keyword: "playstation", categoryID: CategoryID.entertainment, canonicalName: "PlayStation" },
  { keyword: "steam", categoryID: CategoryID.entertainment, canonicalName: "Steam" },
  { keyword: "xbox", categoryID: CategoryID.entertainment, canonicalName: "Xbox" },

  // Bank charges & fees
  { keyword: "currency markup", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "minimum balance", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "finance charge", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "interest charge", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "service charge", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "forex markup", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "bank charges", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "sms charges", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "annual fee", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "renewal fee", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "joining fee", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "late fee", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "igst", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "cgst", categoryID: CategoryID.bankCharges, canonicalName: null },
  { keyword: "sgst", categoryID: CategoryID.bankCharges, canonicalName: null },

  // Shopping, transport, groceries, fuel, bills, healthcare, finance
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
  { keyword: "lic", categoryID: CategoryID.insurance, canonicalName: "LIC" },
  { keyword: "insurance", categoryID: CategoryID.insurance, canonicalName: null },
  // Investments & SIP
  { keyword: "systematic investment", categoryID: CategoryID.sip, canonicalName: null },
  { keyword: "sip", categoryID: CategoryID.sip, canonicalName: null },
  { keyword: "recurring deposit", categoryID: CategoryID.investments, canonicalName: null },
  { keyword: "fixed deposit", categoryID: CategoryID.investments, canonicalName: null },
  { keyword: "indian clearing", categoryID: CategoryID.investments, canonicalName: null },
  { keyword: "sovereign gold", categoryID: CategoryID.investments, canonicalName: null },
  { keyword: "mutual fund", categoryID: CategoryID.investments, canonicalName: null },
  { keyword: "paytm money", categoryID: CategoryID.investments, canonicalName: "Paytm Money" },
  { keyword: "tickertape", categoryID: CategoryID.investments, canonicalName: "Tickertape" },
  { keyword: "smallcase", categoryID: CategoryID.investments, canonicalName: "smallcase" },
  { keyword: "angel one", categoryID: CategoryID.investments, canonicalName: "Angel One" },
  { keyword: "angelone", categoryID: CategoryID.investments, canonicalName: "Angel One" },
  { keyword: "safegold", categoryID: CategoryID.investments, canonicalName: "SafeGold" },
  { keyword: "mmtc pamp", categoryID: CategoryID.investments, canonicalName: "MMTC-PAMP" },
  { keyword: "indmoney", categoryID: CategoryID.investments, canonicalName: "INDmoney" },
  { keyword: "mfcentral", categoryID: CategoryID.investments, canonicalName: "MFCentral" },
  { keyword: "kfintech", categoryID: CategoryID.investments, canonicalName: "KFintech" },
  { keyword: "bse star", categoryID: CategoryID.investments, canonicalName: "BSE StAR MF" },
  { keyword: "et money", categoryID: CategoryID.investments, canonicalName: "ET Money" },
  { keyword: "etmoney", categoryID: CategoryID.investments, canonicalName: "ET Money" },
  { keyword: "zerodha", categoryID: CategoryID.investments, canonicalName: "Zerodha" },
  { keyword: "upstox", categoryID: CategoryID.investments, canonicalName: "Upstox" },
  { keyword: "kuvera", categoryID: CategoryID.investments, canonicalName: "Kuvera" },
  { keyword: "gullak", categoryID: CategoryID.investments, canonicalName: "Gullak" },
  { keyword: "groww", categoryID: CategoryID.investments, canonicalName: "Groww" },
  { keyword: "dezerv", categoryID: CategoryID.investments, canonicalName: "Dezerv" },
  { keyword: "iwish", categoryID: CategoryID.investments, canonicalName: "iWish" },
  { keyword: "demat", categoryID: CategoryID.investments, canonicalName: null },
  { keyword: "iccl", categoryID: CategoryID.investments, canonicalName: null },
  { keyword: "cams", categoryID: CategoryID.investments, canonicalName: "CAMS" },
  { keyword: "dhan", categoryID: CategoryID.investments, canonicalName: "Dhan" },
  { keyword: "ppf", categoryID: CategoryID.investments, canonicalName: "PPF" },
  { keyword: "epf", categoryID: CategoryID.investments, canonicalName: "EPF" },
  { keyword: "nps", categoryID: CategoryID.investments, canonicalName: "NPS" },
  { keyword: "sgb", categoryID: CategoryID.investments, canonicalName: "SGB" },
  { keyword: "fd", categoryID: CategoryID.investments, canonicalName: null },
  { keyword: "rd", categoryID: CategoryID.investments, canonicalName: null },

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
