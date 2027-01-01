import { LedgerSession } from "../src/client/session";
import { emptyLedger } from "../src/core/ledger";
import { CategoryID } from "../src/core/category";
import { commitStatementFile, previewStatementFile } from "../src/data/statements";

function importCard(session: LedgerSession, csv: string) {
  const bytes = new TextEncoder().encode(`Date,Narration,Debit,Credit\n${csv}`);
  const context = { cardLast4: "3002" };
  const preview = previewStatementFile("cc.csv", bytes, session.pipeline, context);
  commitStatementFile("cc.csv", bytes, preview.mapping!, new Set(preview.rows.map((row) => row.rowNumber)), session.pipeline, context);
}

describe("credit card balance from statements", () => {
  test("outstanding and current balance follow the latest statement", () => {
    const session = new LedgerSession(emptyLedger("2026-12-01T00:00:00.000Z"));
    session.state.creditCards.push({ id: "c1", name: "Amazon Pay", last4: "3002", limitPaise: 64_000_000, billingDay: 12 });
    importCard(session, "2026-12-02,AMAZON,5000.00,\n2026-12-05,BBPS Payment received,,3000.00");
    const card = session.state.creditCards[0];

    expect(session.cardStatus(card).hasStatement).toBe(false);
    expect(session.cardStatus(card).currentBalancePaise).toBe(200_000);
    expect(session.cardSpendPaise("3002", 0, Number.MAX_SAFE_INTEGER)).toBe(500_000);

    session.recordCardStatement("c1", { periodEnd: "2026-12-12T06:30:00.000Z", duePaise: 589_791, estimated: false, dueDate: null });
    importCard(session, "2026-12-14,SWIGGY,400.00,\n2026-12-20,BBPS Payment received,,2000.00");
    const status = session.cardStatus(session.state.creditCards[0]);
    expect(status.outstandingPaise).toBe(389_791);
    expect(status.currentBalancePaise).toBe(589_791 + 40_000 - 200_000);
    expect(status.availablePaise).toBe(64_000_000 - status.currentBalancePaise);

    session.recordCardStatement("c1", { periodEnd: "2026-11-12T06:30:00.000Z", duePaise: 1, estimated: false, dueDate: null });
    expect(session.state.creditCards[0].statementDuePaise).toBe(589_791);
  });

  test("manual credit card expenses increase current bill due", () => {
    const session = new LedgerSession(emptyLedger("2026-12-01T00:00:00.000Z"));
    session.state.creditCards.push({
      id: "c1",
      name: "Amazon Pay",
      last4: "3002",
      limitPaise: 64_000_000,
      billingDay: 12,
      statementDate: "2026-12-12T06:30:00.000Z",
      statementDuePaise: 589_791,
      statementDueEstimated: false,
    });

    const result = session.addManual({
      amountPaise: 125_050,
      currencyCode: "INR",
      merchant: "Swiggy",
      categoryID: CategoryID.food,
      transactionType: "Expense",
      paymentMethod: "Credit Card",
      cardLast4: null,
      transactionDate: "2026-12-20T04:30:00.000Z",
      notes: null,
    });

    expect(result.kind).toBe("confirmed");
    if (result.kind !== "confirmed") throw new Error("Expected a confirmed manual card expense");
    expect(result.transaction.cardLast4).toBe("3002");
    expect(result.transaction.flags.countsAsConsumptionExpense).toBe(true);
    expect(session.cardStatus(session.state.creditCards[0]).spentSincePaise).toBe(125_050);
    expect(session.cardStatus(session.state.creditCards[0]).currentBalancePaise).toBe(714_841);
    expect(session.cardStatus(session.state.creditCards[0]).outstandingPaise).toBe(589_791);
  });

  test("manual credit card bill payments reduce statement outstanding and current balance", () => {
    const session = new LedgerSession(emptyLedger("2026-12-01T00:00:00.000Z"));
    session.state.creditCards.push({
      id: "c1",
      name: "Amazon Pay",
      last4: "3002",
      limitPaise: 64_000_000,
      billingDay: 12,
      statementDate: "2026-12-12T06:30:00.000Z",
      statementDuePaise: 589_791,
      statementDueEstimated: false,
    });

    const result = session.addManual({
      amountPaise: 200_000,
      currencyCode: "INR",
      merchant: "Amazon Pay bill payment",
      categoryID: null,
      transferSubtype: "creditCardPayment",
      transactionType: "Transfer",
      paymentMethod: "Credit Card",
      cardLast4: "3002",
      transactionDate: "2026-12-20T04:30:00.000Z",
      notes: null,
    });

    expect(result.kind).toBe("confirmed");
    if (result.kind !== "confirmed") throw new Error("Expected a confirmed manual card payment");
    expect(result.transaction.flags.isLiabilitySettlement).toBe(true);
    expect(result.transaction.direction).toBe("credit");
    expect(session.cardStatus(session.state.creditCards[0]).outstandingPaise).toBe(389_791);
    expect(session.cardStatus(session.state.creditCards[0]).currentBalancePaise).toBe(389_791);
    expect(session.cardStatus(session.state.creditCards[0]).paidSincePaise).toBe(200_000);
  });

  test("clearing payments keeps cards but drops statements", () => {
    const session = new LedgerSession(emptyLedger("2026-12-01T00:00:00.000Z"));
    session.state.creditCards.push({ id: "c1", name: "Amazon Pay", last4: "3002", limitPaise: 100, billingDay: 12, statementDuePaise: 50, statementDate: "2026-12-12T06:30:00.000Z" });
    importCard(session, "2026-12-02,AMAZON,50.00,");
    expect(session.clearAllTransactions()).toBe(1);
    expect(session.repository.all()).toHaveLength(0);
    expect(session.state.creditCards).toHaveLength(1);
    expect(session.state.creditCards[0].statementDuePaise).toBeNull();
  });
});
