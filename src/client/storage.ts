import AsyncStorage from "@react-native-async-storage/async-storage";
import { emptyLedger } from "../core/ledger";
import type { PersonalLedgerState } from "../core/types";

const LEDGER_KEY = "mmt.personal.ledger.v1";

export async function loadLedger(): Promise<PersonalLedgerState> {
  const raw = await AsyncStorage.getItem(LEDGER_KEY);
  if (!raw) return emptyLedger(new Date().toISOString());
  const parsed = JSON.parse(raw) as PersonalLedgerState;
  if (!parsed || !Array.isArray(parsed.transactions)) {
    throw new Error("The on-device ledger file could not be read. Nothing was sent to a server.");
  }
  return parsed;
}

export async function saveLedger(state: PersonalLedgerState): Promise<void> {
  await AsyncStorage.setItem(LEDGER_KEY, JSON.stringify(state));
}
