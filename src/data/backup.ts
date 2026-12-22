import { validatePersonalEdition } from "../core/ledger";
import type { PersonalLedgerState } from "../core/types";
import {
  base64ToBytes,
  bytesToBase64,
  concatBytes,
  cryptoBytes,
  randomBytes,
  toHex,
  utf8Bytes,
  utf8Text,
  zeroBytes,
} from "./bytes";

export class PersonalBackupError extends Error {
  code:
    | "passwordTooShort"
    | "passwordTooLong"
    | "integrityCheckFailed"
    | "unsupportedFormat"
    | "unsupportedKDF"
    | "iterationCountRejected"
    | "payloadUnreadable";

  constructor(code: PersonalBackupError["code"], message: string) {
    super(message);
    this.code = code;
    this.name = "PersonalBackupError";
  }
}

export const BACKUP_MAGIC = "LLB1";
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_KDF = "PBKDF2-HMAC-SHA256";
export const PRODUCTION_ITERATIONS = 600_000;
export const MAXIMUM_ITERATIONS = 1_000_000;
export const SALT_LENGTH = 16;
export const MINIMUM_PASSWORD_CHARACTERS = 12;

export interface EncryptedBackupHeader {
  magic: string;
  formatVersion: number;
  kdf: string;
  iterations: number;
  createdAt: string;
}

interface BackupEnvelope {
  magic: string;
  formatVersion: number;
  kdf: string;
  iterations: number;
  salt: string;
  ciphertext: string;
  createdAt: string;
}

function subtle(): SubtleCrypto {
  const value = globalThis.crypto?.subtle;
  if (!value) {
    throw new Error("Web Crypto is required for backup encryption.");
  }
  return value;
}

export async function pbkdf2HmacSha256(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  outputLength: number,
): Promise<Uint8Array> {
  const key = await subtle().importKey("raw", cryptoBytes(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await subtle().deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: cryptoBytes(salt), iterations },
    key,
    outputLength * 8,
  );
  return new Uint8Array(bits);
}

function validatePassword(password: string): Uint8Array {
  const bytes = utf8Bytes(password);
  if (password.length < MINIMUM_PASSWORD_CHARACTERS) {
    throw new PersonalBackupError("passwordTooShort", "Use at least 12 characters. The password is not saved on this device.");
  }
  if (bytes.length > 1024) {
    throw new PersonalBackupError("passwordTooLong", "Use a password of at most 1024 bytes.");
  }
  return bytes;
}

function authenticatedData(iterations: number, salt: Uint8Array): Uint8Array {
  const prefix = utf8Bytes("LLB1.v1.");
  const count = new Uint8Array(4);
  count[0] = (iterations >>> 24) & 0xff;
  count[1] = (iterations >>> 16) & 0xff;
  count[2] = (iterations >>> 8) & 0xff;
  count[3] = iterations & 0xff;
  return concatBytes([prefix, count, salt]);
}

async function importAesKey(raw: Uint8Array): Promise<CryptoKey> {
  return subtle().importKey("raw", cryptoBytes(raw), "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function exportBackup(
  state: PersonalLedgerState,
  password: string,
  options: { iterations?: number; createdAt?: string; salt?: Uint8Array; nonce?: Uint8Array } = {},
): Promise<Uint8Array> {
  const validated = validatePersonalEdition(state);
  const passwordBytes = validatePassword(password);
  const iterations = options.iterations ?? PRODUCTION_ITERATIONS;
  if (iterations < 1 || iterations > MAXIMUM_ITERATIONS) {
    zeroBytes(passwordBytes);
    throw new PersonalBackupError("iterationCountRejected", "This backup's key-derivation count is outside the accepted range.");
  }
  const salt = options.salt ?? randomBytes(SALT_LENGTH);
  const nonce = options.nonce ?? randomBytes(12);
  try {
    const plaintext = utf8Bytes(JSON.stringify(validated));
    const derived = await pbkdf2HmacSha256(passwordBytes, salt, iterations, 32);
    try {
      const key = await importAesKey(derived);
      const sealed = new Uint8Array(
        await subtle().encrypt(
          {
            name: "AES-GCM",
            iv: cryptoBytes(nonce),
            additionalData: cryptoBytes(authenticatedData(iterations, salt)),
            tagLength: 128,
          },
          key,
          cryptoBytes(plaintext),
        ),
      );
      const combined = concatBytes([nonce, sealed]);
      const envelope: BackupEnvelope = {
        magic: BACKUP_MAGIC,
        formatVersion: BACKUP_FORMAT_VERSION,
        kdf: BACKUP_KDF,
        iterations,
        salt: bytesToBase64(salt),
        ciphertext: bytesToBase64(combined),
        createdAt: options.createdAt ?? new Date().toISOString(),
      };
      return utf8Bytes(JSON.stringify(envelope));
    } finally {
      zeroBytes(derived);
    }
  } finally {
    zeroBytes(passwordBytes);
  }
}

export async function restoreBackup(archive: Uint8Array, password: string): Promise<PersonalLedgerState> {
  const passwordBytes = validatePassword(password);
  try {
    const envelope = readEnvelope(archive);
    if (envelope.iterations < 1 || envelope.iterations > MAXIMUM_ITERATIONS) {
      throw new PersonalBackupError("iterationCountRejected", "This backup's key-derivation count is outside the accepted range.");
    }
    const salt = base64ToBytes(envelope.salt);
    if (salt.length !== SALT_LENGTH) {
      throw new PersonalBackupError("unsupportedFormat", "This file is not a MyMoneyTracker backup.");
    }
    const combined = base64ToBytes(envelope.ciphertext);
    if (combined.length < 12 + 16) {
      throw new PersonalBackupError("integrityCheckFailed", "The backup could not be authenticated. The password may be wrong, or the file was changed.");
    }
    const nonce = combined.slice(0, 12);
    const sealed = combined.slice(12);
    const derived = await pbkdf2HmacSha256(passwordBytes, salt, envelope.iterations, 32);
    try {
      const key = await importAesKey(derived);
      let plaintext: ArrayBuffer;
      try {
        plaintext = await subtle().decrypt(
          {
            name: "AES-GCM",
            iv: cryptoBytes(nonce),
            additionalData: cryptoBytes(authenticatedData(envelope.iterations, salt)),
            tagLength: 128,
          },
          key,
          cryptoBytes(sealed),
        );
      } catch {
        throw new PersonalBackupError(
          "integrityCheckFailed",
          "The backup could not be authenticated. The password may be wrong, or the file was changed.",
        );
      }
      let state: PersonalLedgerState;
      try {
        state = JSON.parse(utf8Text(new Uint8Array(plaintext))) as PersonalLedgerState;
      } catch {
        throw new PersonalBackupError("payloadUnreadable", "The decrypted backup could not be read.");
      }
      return validatePersonalEdition(state);
    } finally {
      zeroBytes(derived);
    }
  } finally {
    zeroBytes(passwordBytes);
  }
}

export function backupHeader(archive: Uint8Array): EncryptedBackupHeader {
  const envelope = readEnvelope(archive);
  return {
    magic: envelope.magic,
    formatVersion: envelope.formatVersion,
    kdf: envelope.kdf,
    iterations: envelope.iterations,
    createdAt: envelope.createdAt,
  };
}

function readEnvelope(archive: Uint8Array): BackupEnvelope {
  let envelope: BackupEnvelope;
  try {
    envelope = JSON.parse(utf8Text(archive)) as BackupEnvelope;
  } catch {
    throw new PersonalBackupError("unsupportedFormat", "This file is not a MyMoneyTracker backup.");
  }
  if (envelope.magic !== BACKUP_MAGIC || envelope.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw new PersonalBackupError("unsupportedFormat", "This file is not a MyMoneyTracker backup.");
  }
  if (envelope.kdf !== BACKUP_KDF) {
    throw new PersonalBackupError("unsupportedKDF", "This backup uses a key derivation this edition does not accept.");
  }
  if (!envelope.salt || !envelope.ciphertext) {
    throw new PersonalBackupError("unsupportedFormat", "This file is not a MyMoneyTracker backup.");
  }
  return envelope;
}

export { toHex };
