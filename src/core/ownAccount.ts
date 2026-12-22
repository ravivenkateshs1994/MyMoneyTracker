import { newId } from "./ids";
import type { AccountKind, OwnAccount } from "./types";

export function isLast4(value: string): boolean {
  return value.length === 4 && /^[0-9]{4}$/.test(value);
}

export function isUPI(value: string): boolean {
  const parts = value.split("@");
  if (parts.length !== 2) return false;
  const local = parts[0];
  const handle = parts[1];
  if (local.length < 2 || handle.length < 2 || handle.length > 20) return false;
  if (!/^[A-Za-z0-9._-]+$/.test(local)) return false;
  if (!/^[A-Za-z]+$/.test(handle)) return false;
  return true;
}

export function makeOwnAccount(input: {
  id?: string;
  label: string;
  accountLast4?: string | null;
  upiID?: string | null;
  kind: AccountKind;
}): OwnAccount | null {
  let accountLast4: string | null = null;
  if (input.accountLast4) {
    if (!isLast4(input.accountLast4)) return null;
    accountLast4 = input.accountLast4;
  }
  let upiID: string | null = null;
  if (input.upiID) {
    const lowered = input.upiID.trim().toLowerCase();
    if (!isUPI(lowered)) return null;
    upiID = lowered;
  }
  if (accountLast4 == null && upiID == null) return null;
  const trimmed = input.label.trim();
  return {
    id: input.id ?? newId(),
    label: trimmed.length === 0 ? "Own account" : trimmed,
    accountLast4,
    upiID,
    kind: input.kind,
  };
}
