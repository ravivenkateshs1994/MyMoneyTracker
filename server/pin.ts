import { pbkdf2HmacSha256 } from "../src/data/backup";
import { randomBytes, toHex, utf8Bytes } from "../src/data/bytes";

export interface PinRecord {
  saltHex: string;
  hashHex: string;
  iterations: number;
}

const PIN_ITERATIONS = 210_000;

export function validPin(pin: string): boolean {
  return /^[0-9]{4,12}$/.test(pin);
}

export async function hashPin(pin: string, salt = randomBytes(16), iterations = PIN_ITERATIONS): Promise<PinRecord> {
  const hash = await pbkdf2HmacSha256(utf8Bytes(pin), salt, iterations, 32);
  return { saltHex: toHex(salt), hashHex: toHex(hash), iterations };
}

export async function pinMatches(pin: string, record: PinRecord): Promise<boolean> {
  const salt = Uint8Array.from(record.saltHex.match(/.{2}/g)?.map((part) => Number.parseInt(part, 16)) ?? []);
  const hash = await pbkdf2HmacSha256(utf8Bytes(pin), salt, record.iterations, 32);
  const actual = toHex(hash);
  if (actual.length !== record.hashHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) diff |= actual.charCodeAt(i) ^ record.hashHex.charCodeAt(i);
  return diff === 0;
}
