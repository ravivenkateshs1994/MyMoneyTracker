# Privacy

MyMoneyTracker has no analytics, no ads, and no registration. The UI and API listen on 127.0.0.1 only. The working ledger is stored in your Supabase project.

## What is not stored

- Bank message text. Entries are typed. Recurring rules post from the details you saved.
- One-time passwords, verification codes, and CVVs.
- Full card numbers. Only a last-four is kept.
- Full account numbers. Own accounts accept four digits or a UPI id.
- The unlock PIN or the backup password. The PIN is stored as a hash. The backup password is never saved.

Tests use made-up amounts, `XX1234` masks, and merchant names.

## What is stored where

The working ledger and PIN hash live in Supabase table `mymoneytracker`. A manual backup is a separate AES-GCM file you download. Statement files are parsed on this computer, then the resulting rows are saved to Supabase.

Demo mode is off unless you turn it on.

## What this app does not do

- It does not read the SMS inbox.
- It does not read other apps' notifications.
- It does not parse pasted bank messages or receipts.
- It does not sign in to a bank or mailbox.
- It does not upload statements. CSV, Excel, and text PDF files are parsed on this computer.
- It is not published to the internet.
