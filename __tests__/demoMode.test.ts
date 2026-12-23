import { LedgerSession } from "../src/client/session";
import { demoLedger, demoTransactions } from "../src/core/demo";
import { emptyLedger } from "../src/core/ledger";
import type { PersonalLedgerState } from "../src/core/types";

const TODAY = "2026-12-23T10:00:00.000Z";

function captureSaves(): PersonalLedgerState[] {
  const saved: PersonalLedgerState[] = [];
  (globalThis as { fetch?: unknown }).fetch = async (_path: string, init?: { body?: string }) => {
    if (init?.body) saved.push(JSON.parse(init.body) as PersonalLedgerState);
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  return saved;
}

describe("demo mode", () => {
  test("demo ledger covers three months up to today and never dates rows in the future", () => {
    const rows = demoTransactions(TODAY);
    expect(rows.length).toBeGreaterThan(100);
    expect(rows.every((txn) => Date.parse(txn.transactionDate) <= Date.parse(TODAY))).toBe(true);
    expect(rows.some((txn) => txn.transactionDate.startsWith("2026-09"))).toBe(true);
    expect(new Set(rows.map((txn) => txn.id)).size).toBe(rows.length);
  });

  test("demo card statements match the card spends billed in each cycle", () => {
    const ledger = demoLedger(emptyLedger(TODAY), TODAY);
    expect(ledger.creditCards).toHaveLength(2);
    for (const card of ledger.creditCards) {
      expect(card.statements?.length).toBeGreaterThan(0);
      expect(card.statementDuePaise).toBe(card.statements?.[0].totalDuePaise);
    }
    expect(ledger.savingsAccount).toEqual({ bankName: "HDFC Bank", last4: "2049" });
    expect(ledger.savingsStartingBalance?.asOfDate).toBe("2026-09-01");
  });

  test("demo data is never persisted and the real ledger comes back intact", async () => {
    const saved = captureSaves();
    const real = emptyLedger(TODAY);
    const session = new LedgerSession(real);
    session.setSavingsAccount("ICICI Bank", "4821");
    session.setSavingsStartingBalance("2026-12-01", 5_000_000);

    session.setDemoMode(true);
    expect(session.isDemo).toBe(true);
    expect(session.visibleTransactions().length).toBeGreaterThan(100);
    expect(session.state.savingsAccount?.bankName).toBe("HDFC Bank");

    session.setSavingsAccount("Changed in demo", "1111");
    await session.persist();
    const persisted = saved[saved.length - 1];
    expect(persisted.transactions).toHaveLength(0);
    expect(persisted.savingsAccount).toEqual({ bankName: "ICICI Bank", last4: "4821" });
    expect(persisted.settings.demoModeEnabled).toBe(true);

    session.setDemoMode(false);
    await session.persist();
    expect(session.isDemo).toBe(false);
    expect(session.visibleTransactions()).toHaveLength(0);
    expect(session.state.savingsAccount).toEqual({ bankName: "ICICI Bank", last4: "4821" });
    expect(saved[saved.length - 1].settings.demoModeEnabled).toBe(false);
  });

  test("savings account details reject anything but four digits", () => {
    const session = new LedgerSession(emptyLedger(TODAY));
    expect(session.setSavingsAccount("HDFC", "12a4")).not.toBeNull();
    expect(session.setSavingsAccount("HDFC", "")).toBeNull();
    expect(session.state.savingsAccount).toEqual({ bankName: "HDFC", last4: null });
    expect(session.setSavingsAccount("", "")).toBeNull();
    expect(session.state.savingsAccount).toBeNull();
  });
});
