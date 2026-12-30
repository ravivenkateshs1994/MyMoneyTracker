import { accountingFlags } from "./accounting";
import { CategoryID } from "./category";
import { indiaDate, indiaParts } from "./calendar";
import type {
  CreditCardAccount,
  CreditCardStatementRecord,
  PaymentMethod,
  PersonalLedgerState,
  Transaction,
  TransactionType,
} from "./types";

export const DEMO_ENABLED_BY_DEFAULT = false;

/** Rows written by the old demo mode, which stored samples inside the real ledger. */
export const DEMO_IDS = [
  "00000000-0000-0000-0000-000000000101",
  "00000000-0000-0000-0000-000000000102",
  "00000000-0000-0000-0000-000000000103",
];

const DEMO_NOTE = "Demo data. Nothing here is saved to MoneyTracker.";

interface DemoCard {
  id: string;
  name: string;
  last4: string;
  limitPaise: number;
  billingDay: number;
}

const DEMO_CARDS: DemoCard[] = [
  { id: "demo-card-hdfc", name: "HDFC Regalia", last4: "1123", limitPaise: 50_000_000, billingDay: 12 },
  { id: "demo-card-icici", name: "ICICI Amazon Pay", last4: "9001", limitPaise: 25_000_000, billingDay: 20 },
];

function row(
  id: string,
  paise: number,
  type: TransactionType,
  category: string,
  method: PaymentMethod,
  merchant: string,
  date: string,
  cardLast4: string | null = null,
): Transaction {
  const credit = type === "Income" || type === "Refund";
  return {
    id,
    amountPaise: paise,
    currencyCode: "INR",
    merchant,
    categoryID: type === "Expense" ? category : null,
    transferSubtype: type === "Transfer" ? (category === CategoryID.creditCardPayment ? "creditCardPayment" : category === CategoryID.cashWithdrawal ? "cashWithdrawal" : "ownAccount") : null,
    subcategory: null,
    paymentMethod: method,
    transactionType: type,
    transactionDate: date,
    createdAt: date,
    bankReferenceID: null,
    source: "manual",
    confidenceMilli: 1000,
    reviewStatus: "confirmed",
    linkedTransactionID: null,
    notes: DEMO_NOTE,
    recurringTransactionIdentifier: null,
    transferGroupingIdentifier: null,
    bankIdentifier: null,
    upiID: null,
    sourceAccountLast4: null,
    destinationAccountLast4: null,
    cardLast4,
    direction: credit ? "credit" : "debit",
    isUPILite: false,
    voidedByTransactionID: null,
    flags: accountingFlags(type, method, paise, type === "Transfer" ? (category === CategoryID.creditCardPayment ? "creditCardPayment" : category === CategoryID.cashWithdrawal ? "cashWithdrawal" : "ownAccount") : null),
  };
}

/** Deterministic 0..1 noise so the demo looks the same on every load. */
function noise(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function rupees(base: number, spread: number, seed: number): number {
  return Math.round(base + noise(seed) * spread) * 100;
}

function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** Sample transactions covering the last three months up to `todayIso`. */
export function demoTransactions(todayIso: string = new Date().toISOString()): Transaction[] {
  return buildDemo(todayIso).transactions;
}

function buildDemo(todayIso: string): { transactions: Transaction[]; cards: CreditCardAccount[]; firstMonth: { year: number; month: number } } {
  const today = indiaParts(todayIso);
  const todayMs = Date.parse(todayIso);
  const firstMonth = shiftMonth(today.year, today.month, -3);
  const rows: Transaction[] = [];
  let counter = 0;
  const add = (
    year: number,
    month: number,
    day: number,
    hour: number,
    paise: number,
    type: TransactionType,
    category: string,
    method: PaymentMethod,
    merchant: string,
    cardLast4: string | null = null,
  ) => {
    const date = indiaDate(year, month, day, hour);
    if (!date || Date.parse(date) > todayMs) return;
    counter += 1;
    rows.push(row(`demo-${year}${String(month).padStart(2, "0")}${String(day).padStart(2, "0")}-${counter}`, paise, type, category, method, merchant, date, cardLast4));
  };

  for (let offset = 0; offset <= 3; offset += 1) {
    const { year, month } = shiftMonth(firstMonth.year, firstMonth.month, offset);
    const seed = year * 100 + month;
    const hdfc = DEMO_CARDS[0].last4;
    const icici = DEMO_CARDS[1].last4;

    add(year, month, 1, 10, 13_000_000, "Income", CategoryID.income, "Bank Transfer", "Acme Corp · Salary");
    add(year, month, 3, 9, 2_800_000, "Expense", CategoryID.rent, "Bank Transfer", "Rent · Indiranagar flat");
    add(year, month, 5, 8, 1_000_000, "Investment", CategoryID.sip, "Bank Transfer", "Groww · Nifty 50 SIP");
    add(year, month, 7, 19, rupees(1_150, 700, seed + 7), "Expense", CategoryID.electricity, "UPI", "BESCOM electricity");
    add(year, month, 9, 20, 64_900, "Expense", CategoryID.subscriptions, "Credit Card", "Netflix", hdfc);
    add(year, month, 11, 21, 11_900, "Expense", CategoryID.subscriptions, "Credit Card", "Spotify", icici);
    add(year, month, 15, 18, 300_000, "Transfer", CategoryID.cashWithdrawal, "Debit Card", "ATM cash withdrawal");
    if (month % 2 === 0) add(year, month, 20, 16, 1_500_000, "Income", CategoryID.income, "Bank Transfer", "Freelance · Design project");

    for (const [i, day] of [2, 9, 16, 23, 29].entries()) {
      add(year, month, day, 11, rupees(1_600, 1_600, seed + day), "Expense", CategoryID.groceries, "UPI", i % 2 === 0 ? "BigBasket" : "Zepto");
    }
    for (const [i, day] of [4, 6, 8, 11, 13, 15, 18, 20, 22, 25, 27, 30].entries()) {
      add(year, month, day, 20, rupees(240, 420, seed * 3 + day), "Expense", CategoryID.food, "UPI", i % 3 === 0 ? "Zomato" : "Swiggy");
    }
    for (const day of [6, 12, 19, 26]) {
      add(year, month, day, 9, rupees(170, 260, seed * 5 + day), "Expense", CategoryID.transport, "UPI", day % 2 === 0 ? "Uber" : "Ola");
    }
    add(year, month, 14, 18, rupees(2_200, 900, seed + 14), "Expense", CategoryID.fuel, "Credit Card", "Indian Oil · Fuel", hdfc);
    add(year, month, 12, 15, rupees(1_800, 4_500, seed + 12), "Expense", CategoryID.shopping, "Credit Card", "Amazon", icici);
    add(year, month, 21, 17, rupees(1_400, 2_800, seed + 21), "Expense", CategoryID.shopping, "Credit Card", "Myntra", hdfc);
    add(year, month, 17, 21, rupees(520, 600, seed + 17), "Expense", CategoryID.entertainment, "Credit Card", "BookMyShow", hdfc);
    add(year, month, 24, 13, rupees(320, 900, seed + 24), "Expense", CategoryID.healthcare, "UPI", "Apollo Pharmacy");
    add(year, month, 26, 14, rupees(2_600, 3_000, seed + 26), "Expense", CategoryID.food, "Credit Card", "Dinner · Toit Brewpub", hdfc);
    if (offset === 2) add(year, month, 23, 12, 129_900, "Refund", CategoryID.shopping, "Credit Card", "Amazon refund", icici);
  }

  const cards: CreditCardAccount[] = DEMO_CARDS.map((card) => {
    const statements: CreditCardStatementRecord[] = [];
    for (let offset = 0; offset <= 3; offset += 1) {
      const { year, month } = shiftMonth(firstMonth.year, firstMonth.month, offset);
      const statementDate = indiaDate(year, month, card.billingDay, 23);
      const prev = shiftMonth(year, month, -1);
      const prevDate = indiaDate(prev.year, prev.month, card.billingDay, 23);
      if (!statementDate || !prevDate || Date.parse(statementDate) > todayMs) continue;
      const fromMs = Date.parse(prevDate);
      const toMs = Date.parse(statementDate);
      const due = rows
        .filter((txn) => txn.cardLast4 === card.last4 && Date.parse(txn.transactionDate) > fromMs && Date.parse(txn.transactionDate) <= toMs)
        .reduce((sum, txn) => sum + (txn.transactionType === "Refund" ? -txn.amountPaise : txn.amountPaise), 0);
      if (due <= 0) continue;
      const dueMs = toMs + 18 * 86_400_000;
      statements.push({ statementDate, dueDate: new Date(dueMs).toISOString(), totalDuePaise: due, estimated: false });
      const payDate = new Date(toMs + 15 * 86_400_000).toISOString();
      const payDay = indiaParts(payDate);
      add(payDay.year, payDay.month, payDay.day, 10, due, "Transfer", CategoryID.creditCardPayment, "Net Banking", `${card.name} bill payment`, card.last4);
    }
    statements.sort((a, b) => Date.parse(b.statementDate) - Date.parse(a.statementDate));
    const latest = statements[0] ?? null;
    return {
      id: card.id,
      name: card.name,
      last4: card.last4,
      limitPaise: card.limitPaise,
      billingDay: card.billingDay,
      statementDate: latest?.statementDate ?? null,
      statementDuePaise: latest?.totalDuePaise ?? null,
      statementDueEstimated: false,
      dueDate: latest?.dueDate ?? null,
      statements,
    };
  });

  rows.sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));
  return { transactions: rows, cards, firstMonth };
}

/**
 * A complete, self-contained demo ledger. It borrows only categories and settings
 * from `base`; none of the user's real records are copied in.
 */
export function demoLedger(base: PersonalLedgerState, todayIso: string = new Date().toISOString()): PersonalLedgerState {
  const { transactions, cards, firstMonth } = buildDemo(todayIso);
  const budgets = [0, 1, 2, 3].map((offset) => {
    const month = shiftMonth(firstMonth.year, firstMonth.month, offset);
    return {
      month,
      currencyCode: "INR",
      overallLimitPaise: 6_000_000,
      categories: [
        { categoryID: CategoryID.food, limitPaise: 800_000 },
        { categoryID: CategoryID.groceries, limitPaise: 1_200_000 },
        { categoryID: CategoryID.shopping, limitPaise: 600_000 },
      ],
    };
  });
  return {
    ...base,
    exportedAt: todayIso,
    transactions,
    reviewItems: [],
    merchantCorrections: [],
    budgets,
    goals: [],
    settings: { ...base.settings, demoModeEnabled: true },
    ownAccounts: [],
    recurringRules: [],
    creditCards: cards,
    incomeSources: [
      { id: "demo-income-salary", name: "Acme Corp salary", monthlyPaise: 13_000_000 },
      { id: "demo-income-freelance", name: "Freelance design", monthlyPaise: 750_000 },
    ],
    savingsStartingBalance: {
      asOfDate: `${firstMonth.year}-${String(firstMonth.month).padStart(2, "0")}-01`,
      amountPaise: 8_500_000,
    },
    savingsAccount: { bankName: "HDFC Bank", last4: "2049" },
  };
}
