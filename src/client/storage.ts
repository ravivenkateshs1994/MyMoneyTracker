import { emptyLedger, normalizeLedger } from "../core/ledger";
import type { PersonalLedgerState } from "../core/types";

const LEGACY_KEY = "mmt.personal.ledger.v1";

// Keep one in-memory ledger snapshot for the lifetime of the app session.
// Explicit reloads bypass this cache; successful saves refresh it.
let cachedLedger: PersonalLedgerState | null = null;

/** Local mirror of the liquid-glass preference, so it can apply before the ledger loads. */
export const LIQUID_GLASS_PREF_KEY = "mmt.liquidGlassEnabled";

async function api(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, { credentials: "include", ...init });
}

export async function loadLedger(forceRefresh = false): Promise<PersonalLedgerState> {
  if (!forceRefresh && cachedLedger) return cachedLedger;
  const response = await api(forceRefresh ? "/api/moneytracker?refresh=1" : "/api/moneytracker");
  if (response.status === 401) throw new Error("Sign in to MoneyTracker first.");
  if (!response.ok) throw new Error("MoneyTracker could not be opened.");
  const parsed = normalizeLedger((await response.json()) as PersonalLedgerState);
  if (parsed.transactions.length === 0 && typeof localStorage !== "undefined") {
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      try {
        const migrated = normalizeLedger(JSON.parse(legacy) as PersonalLedgerState);
        await saveLedger(migrated);
        localStorage.removeItem(LEGACY_KEY);
        return migrated;
      } catch {
        return parsed.categories.length > 0 ? parsed : emptyLedger(new Date().toISOString());
      }
    }
  }
  cachedLedger = parsed.categories.length > 0 ? parsed : emptyLedger(new Date().toISOString());
  return cachedLedger;
}

export async function saveLedger(state: PersonalLedgerState): Promise<void> {
  const response = await api("/api/moneytracker", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(normalizeLedger(state)),
  });
  if (!response.ok) throw new Error("MoneyTracker could not be saved.");
  cachedLedger = normalizeLedger(state);
}
