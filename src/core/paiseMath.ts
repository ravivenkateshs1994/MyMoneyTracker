const MAX = Number.MAX_SAFE_INTEGER;
const MIN = Number.MIN_SAFE_INTEGER;

export function saturatingAdd(lhs: number, rhs: number): number {
  const value = lhs + rhs;
  if (!Number.isSafeInteger(value)) return rhs < 0 ? MIN : MAX;
  return value;
}

export function saturatingMultiply(lhs: number, rhs: number): number | null {
  const value = lhs * rhs;
  if (!Number.isSafeInteger(value)) return null;
  return value;
}

/** Thousandths of a ratio. Null when the denominator is not positive. */
export function milliRatio(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  if (numerator > Math.floor(MAX / 1000) || numerator < Math.ceil(MIN / 1000)) return null;
  return Math.trunc((numerator * 1000) / denominator);
}

export function assertPaise(value: number, label = "amountPaise"): void {
  if (!Number.isInteger(value)) {
    throw new Error(`${label} must be an integer number of paise.`);
  }
}
