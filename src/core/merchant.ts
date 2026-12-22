import { redactLongNumbers } from "./privacy";

export function merchantKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function cleanedDisplay(raw: string): string {
  const redacted = redactLongNumbers(raw);
  const joined = redacted.split(/\s+/).filter(Boolean).join(" ").trim();
  if (joined.length === 0) return "Unknown";
  if (joined.length <= 60) return joined;
  return joined.slice(0, 60);
}
