# Backup and restore

MyMoneyTracker keeps the working ledger on the device. A backup is a separate file you create with a password. The app does not upload that file.

## What is inside

The encrypted payload is one personal ledger:

- Transactions, including refund links, reversal links, and transfer group ids
- Review-queue items
- Categories, including custom ones
- Merchant category corrections
- Monthly budgets
- Goals
- Device settings (INR, biometric lock toggle, reminders, onboarding, demo mode)
- Own-account hints (last four digits or a UPI id, never a full account number)

There is no user account and no second device in the file. The edition marker remains `personal-iphone` so the ledger shape stays the personal edition. A file with another edition is refused.

## How it is encrypted

1. Rejects a password shorter than 12 characters or longer than 1024 UTF-8 bytes.
2. Generates a 16-byte salt from the system random source.
3. Derives a 32-byte key with PBKDF2-HMAC-SHA256 and 600,000 iterations.
4. Seals the JSON with AES-GCM. The header magic, version, iteration count, and salt are authenticated as associated data.
5. Writes a JSON envelope: magic `LLB1`, KDF name, iterations, salt, ciphertext, and creation time.

The password is not a field in the envelope and is not written to local storage.

Opening the file checks the magic, KDF name, salt length, and iteration count before deriving a key. Iteration counts above 1,000,000 are rejected. AES-GCM authentication failure, including a wrong password or a changed ciphertext, stops the restore before a preview is applied.

Tests may derive a key with fewer iterations. The export used by the app writes 600,000.

## Restore rules

Decryption produces a preview only. Nothing on the device changes until you choose one of these:

- **Add records that are not already here.** Existing transactions, budgets, goals, corrections, accounts, and settings stay.
- **Replace data on this device.** This is a separate call and the screen asks you to confirm it. There is no cloud copy to undo it.

## What this workspace can test

`npm test` covers key derivation, a round trip, a wrong password, a tampered ciphertext, a hostile iteration count, merge, and replace. The Expo web smoke check can open the backup screen. It is not a phone install.
