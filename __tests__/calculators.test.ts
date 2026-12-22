import { compareTaxRegimes, estimateFixedDeposit, estimateRecurringDeposit } from "../src/core/calculators";
import { equalShares, splitBalances } from "../src/core/splits";

describe("Local calculators and splits", () => {
  test("FY 2026-27 salary of 12.75 lakh is nil under the new regime estimate", () => {
    const result = compareTaxRegimes({
      annualSalaryPaise: 12_75_000_00,
      otherIncomePaise: 0,
      deduction80CPaise: 0,
      deduction80DPaise: 0,
      hraExemptionPaise: 0,
      homeLoanInterestPaise: 0,
    });
    expect(result.newRegime.totalPaise).toBe(0);
    expect(result.oldRegime.totalPaise).toBeGreaterThan(0);
    expect(Number.isInteger(result.oldRegime.totalPaise)).toBe(true);
  });

  test("FD and RD estimates return integer paise", () => {
    expect(Number.isInteger(estimateFixedDeposit(100_000_00, 650, 12))).toBe(true);
    expect(estimateFixedDeposit(100_000_00, 650, 12)).toBeGreaterThan(100_000_00);
    expect(estimateRecurringDeposit(5_000_00, 650, 12)).toBeGreaterThan(60_000_00);
  });

  test("equal split keeps leftover paise on the first members", () => {
    expect(equalShares(100, ["a", "b", "c"])).toEqual([
      { memberID: "a", sharePaise: 34 },
      { memberID: "b", sharePaise: 33 },
      { memberID: "c", sharePaise: 33 },
    ]);
    const balances = splitBalances(
      { id: "g", name: "Trip", members: [{ id: "a", name: "A" }, { id: "b", name: "B" }] },
      [
        {
          id: "e",
          groupID: "g",
          title: "Cab",
          amountPaise: 100,
          paidByMemberID: "a",
          shares: equalShares(100, ["a", "b"]),
          date: "2026-12-22T06:30:00.000Z",
          settled: false,
        },
      ],
    );
    expect(balances.find((row) => row.memberID === "a")?.netPaise).toBe(50);
    expect(balances.find((row) => row.memberID === "b")?.netPaise).toBe(-50);
  });
});
