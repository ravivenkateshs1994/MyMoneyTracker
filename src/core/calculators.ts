/** Local estimates only. Results are integer paise. Not tax advice and not a bank quote. */

export interface TaxEstimate {
  regime: "old" | "new";
  taxablePaise: number;
  taxPaise: number;
  cessPaise: number;
  totalPaise: number;
}

export interface TaxCompareInput {
  annualSalaryPaise: number;
  otherIncomePaise: number;
  deduction80CPaise: number;
  deduction80DPaise: number;
  hraExemptionPaise: number;
  homeLoanInterestPaise: number;
}

function taxFromSlabs(taxablePaise: number, slabs: Array<{ upToPaise: number | null; ratePercent: number }>): number {
  let remaining = Math.max(0, taxablePaise);
  let previous = 0;
  let tax = 0;
  for (const slab of slabs) {
    const cap = slab.upToPaise ?? Number.MAX_SAFE_INTEGER;
    const width = Math.max(0, Math.min(remaining, cap - previous));
    tax += Math.trunc((width * slab.ratePercent) / 100);
    remaining -= width;
    previous = cap;
    if (remaining <= 0) break;
  }
  return tax;
}

function withCess(taxPaise: number): { taxPaise: number; cessPaise: number; totalPaise: number } {
  const cessPaise = Math.trunc((taxPaise * 4) / 100);
  return { taxPaise, cessPaise, totalPaise: taxPaise + cessPaise };
}

export function estimateNewRegimeTax(input: TaxCompareInput): TaxEstimate {
  const gross = Math.max(0, input.annualSalaryPaise) + Math.max(0, input.otherIncomePaise);
  const standard = Math.min(75_000_00, Math.max(0, input.annualSalaryPaise));
  const taxablePaise = Math.max(0, gross - standard);
  let taxPaise = taxFromSlabs(taxablePaise, [
    { upToPaise: 4_00_000_00, ratePercent: 0 },
    { upToPaise: 8_00_000_00, ratePercent: 5 },
    { upToPaise: 12_00_000_00, ratePercent: 10 },
    { upToPaise: 16_00_000_00, ratePercent: 15 },
    { upToPaise: 20_00_000_00, ratePercent: 20 },
    { upToPaise: 24_00_000_00, ratePercent: 25 },
    { upToPaise: null, ratePercent: 30 },
  ]);
  if (taxablePaise <= 12_00_000_00) taxPaise = 0;
  else {
    const excess = taxablePaise - 12_00_000_00;
    if (taxPaise > excess) taxPaise = excess;
  }
  return { regime: "new", taxablePaise, ...withCess(taxPaise) };
}

export function estimateOldRegimeTax(input: TaxCompareInput): TaxEstimate {
  const gross = Math.max(0, input.annualSalaryPaise) + Math.max(0, input.otherIncomePaise);
  const standard = Math.min(50_000_00, Math.max(0, input.annualSalaryPaise));
  const deductions =
    Math.min(1_50_000_00, Math.max(0, input.deduction80CPaise)) +
    Math.max(0, input.deduction80DPaise) +
    Math.max(0, input.hraExemptionPaise) +
    Math.min(2_00_000_00, Math.max(0, input.homeLoanInterestPaise));
  const taxablePaise = Math.max(0, gross - standard - deductions);
  let taxPaise = taxFromSlabs(taxablePaise, [
    { upToPaise: 2_50_000_00, ratePercent: 0 },
    { upToPaise: 5_00_000_00, ratePercent: 5 },
    { upToPaise: 10_00_000_00, ratePercent: 20 },
    { upToPaise: null, ratePercent: 30 },
  ]);
  if (taxablePaise <= 5_00_000_00) taxPaise = Math.max(0, taxPaise - 12_500_00);
  return { regime: "old", taxablePaise, ...withCess(taxPaise) };
}

export function compareTaxRegimes(input: TaxCompareInput): { oldRegime: TaxEstimate; newRegime: TaxEstimate } {
  return { oldRegime: estimateOldRegimeTax(input), newRegime: estimateNewRegimeTax(input) };
}

export function estimateFixedDeposit(principalPaise: number, annualRateBps: number, months: number, compoundsPerYear = 4): number {
  if (principalPaise <= 0 || months <= 0 || annualRateBps < 0) return principalPaise;
  const rate = annualRateBps / 10_000;
  const years = months / 12;
  const maturity = principalPaise * Math.pow(1 + rate / compoundsPerYear, compoundsPerYear * years);
  return Math.round(maturity);
}

export function estimateRecurringDeposit(monthlyPaise: number, annualRateBps: number, months: number): number {
  if (monthlyPaise <= 0 || months <= 0 || annualRateBps < 0) return Math.max(0, monthlyPaise) * Math.max(0, months);
  const monthlyRate = annualRateBps / 10_000 / 12;
  let total = 0;
  for (let i = 0; i < months; i += 1) {
    total = (total + monthlyPaise) * (1 + monthlyRate);
  }
  return Math.round(total);
}
