# Architecture

MyMoneyTracker is a one-person React single-page app. The browser and API stay on this computer. The ledger is stored in your Supabase Postgres database.

## Delivery

```
Browser on this PC     http://127.0.0.1:5173
Local Node server      Bound to 127.0.0.1:8787
Supabase Postgres      table public.mymoneytracker
```

The local server does not listen on the LAN or the public internet. A PIN unlocks the local API. The PIN itself is not stored. Only a PBKDF2 hash is kept in Supabase. The server uses the Supabase service role key from `.env`.

`src/core` applies accounting, calculates plans, and decides how a backup merges. `src/data` reads CSV, Excel, and text PDF statements and encrypts the manual backup. The React screens persist one ledger through the local API into Supabase.

## Personal device

There is no user id and no registration. Settings, budgets, goals, categories, cards, EMIs, bills, splits, and transactions live in one ledger row.

Entries are typed. Recurring rules post automatically when the app opens on or after the due India calendar day. A CSV, Excel, or text PDF statement can be imported locally. The app does not parse SMS, pasted bank messages, receipts, or notifications.

## Money

`amountPaise` is an integer. 100 paise is one rupee.

## Backup

`addingNewRecords` adds records that are not already present. It does not overwrite existing ones. `replacingAll` is a separate confirmed path.

The encrypted file uses AES-GCM. The key is PBKDF2-HMAC-SHA256, 600,000 iterations, and a 16-byte random salt. The password is not stored.
