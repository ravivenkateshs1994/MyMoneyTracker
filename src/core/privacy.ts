export function containsToken(token: string, text: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, "i");
  return pattern.test(text);
}

export function isCredentialMessage(text: string): boolean {
  const lowered = text.toLowerCase();
  const phrases = ["one-time password", "one time password", "verification code", "otp", "cvv", "cvc"];
  for (const phrase of phrases) {
    if (containsToken(phrase, lowered) || (phrase.includes(" ") && lowered.includes(phrase))) {
      return true;
    }
  }
  return false;
}

export function redactLongNumbers(text: string): string {
  return text.replace(/[0-9]{12,}/g, "");
}

/** Keeps a 12-digit UPI reference. Drops 13–19 digit runs, which are long enough to be a card number. */
export function acceptableReference(raw: string): string | null {
  const trimmed = raw.trim().toUpperCase();
  if (trimmed.length < 4 || trimmed.length > 22) return null;
  if (!/^[A-Z0-9]+$/.test(trimmed)) return null;
  if (/^[0-9]+$/.test(trimmed) && trimmed.length >= 13 && trimmed.length <= 19) return null;
  return trimmed;
}
