import { LedgerSession } from "../src/client/session";
import { emptyLedger } from "../src/core/ledger";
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

    session.recordCardStatement("c1", { periodEnd: "2026-12-12T06:30:00.000Z", duePaise: 589_791, estimated: false, dueDate: null });
    importCard(session, "2026-12-14,SWIGGY,400.00,\n2026-12-20,BBPS Payment received,,2000.00");
    const status = session.cardStatus(session.state.creditCards[0]);
    expect(status.outstandingPaise).toBe(389_791);
    expect(status.currentBalancePaise).toBe(589_791 + 40_000 - 200_000);
    expect(status.availablePaise).toBe(64_000_000 - status.currentBalancePaise);

    session.recordCardStatement("c1", { periodEnd: "2026-11-12T06:30:00.000Z", duePaise: 1, estimated: false, dueDate: null });
    expect(session.state.creditCards[0].statementDuePaise).toBe(589_791);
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
