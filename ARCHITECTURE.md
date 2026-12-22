# Architecture

MyMoneyTracker is a personal edition of this finance app. One person. One device. No account system, no shared ledger, and no cloud backend.

## Delivery

```
Cursor + Windows     Develop the Expo React Native app
GitHub               Store source code
Codemagic            Compile the native iOS app and package an unsigned IPA
AltServer + AltStore Sign with a free Apple Account
iPhone               Install and run this personal app
```

Windows cannot compile the iOS binary. Codemagic runs `npx expo prebuild`, archives a Release build with code signing turned off, and publishes `MyMoneyTracker-unsigned.ipa`. AltStore then signs that IPA with the owner's free Apple Account. The Apple ID password stays in AltServer on the owner's computer. It is not stored in GitHub or Codemagic.

A free Apple Account signature lasts 7 days. AltStore refreshes it while AltServer is reachable. Push notifications are left off so the free-account signature does not need an APNs entitlement. Local monthly reminders can still be scheduled on the device.

`src/core` parses text, applies accounting, calculates plans, and decides how a backup merges. `src/data` reads CSV and encrypts the manual backup. The Expo screens persist one JSON ledger through AsyncStorage. Nothing in the engine opens a network connection.

## Personal device

There is no user id and no registration. Settings, budgets, goals, categories, merchant corrections, own-account hints, the review queue, and transactions live in one local ledger.

Capture accepts text you paste, a CSV you pick, receipt lines you paste, cash you type, or a bank message a Shortcut hands over through `mymoneytracker://capture?text=`. The app does not read the SMS inbox or other apps' notifications. A Message automation can forward each new matching text as it arrives. It cannot import older inbox messages.

## Money

`amountPaise` is an integer. 100 paise is one rupee. Amounts on a transaction are zero or positive. A negative number appears only on cash-flow totals (`householdCashFlowPaise`, `netCashFlowPaise`).

Ratios such as the savings rate are integer thousandths (`600` means 60.0%). Display may format rupees from those integers. The stored amount stays paise.

## Pipeline

```
text or CSV row or receipt fields or manual cash
  -> extract fields (the raw SMS is not copied onto the transaction)
  -> normalise amount, date, merchant, method
  -> merchant directory, then any local correction
  -> duplicate check
  -> accounting rules
  -> confidence
  -> confirmed transaction or review item
```

Confidence is 0...1000. Auto-confirm needs at least 800, an explicit date, a single reading of the direction and amount, and a classification the rules treat as certain. These always stay in review, or are rejected:

- One-time passwords and card security codes are rejected and not stored.
- Failed or declined messages are rejected.
- Person-to-person UPI, unknown merchants, credits that are not salary/interest/dividend, missing dates, and conflicting amounts.
- Receipts, until the user confirms them.
- Reversals with no matching expense. A reversal never counts as a new expense. A unique match can void the original.
- Refunds that cannot be tied to an earlier expense.

Manual cash is the user's own entry. It can be confirmed without a merchant dictionary hit.

## Accounting

Confirmed rows with `affectsTotals` are the only rows in the totals.

| Situation | Type | Counts as spending | Counts as income | Bank cash flow |
| --- | --- | --- | --- | --- |
| Debit-card, UPI, net-banking, or wallet purchase | Expense | Yes | No | Negative, except wallet and cash which are 0 |
| Credit-card purchase or card fee | Expense | Yes | No | 0 (the bill payment moves cash later) |
| Credit-card bill payment | Transfer | No | No | Negative |
| Own-account transfer, including UPI to your own VPA | Transfer | No | No | 0 |
| ATM withdrawal | Transfer | No | No | Negative |
| SIP or other investment debit | Investment | No | No | Negative |
| Salary, interest, dividend | Income | No | Yes | Positive |
| Linked refund | Refund | Reduces spending | No | Positive on a bank rail, 0 on a card |
| Reversal | Reversal | No | No | 0, and the matched original is voided |

Duplicates: same reference, amount, and direction first. If either reference is missing, the same amount, India civil day, merchant, method, and direction. Differing references are kept.

A currency token glued to digits, such as `USD123456`, is a reference. It is not a second amount. Monthly INR totals ignore non-INR rows.

## Backup

`addingNewRecords` adds records whose ids, bank references, and fingerprints are not already present. It does not overwrite a budget, goal, correction, or setting. `replacingAll` returns the backup as the new ledger and is a separate function.

The encrypted file uses AES-GCM. The key is PBKDF2-HMAC-SHA256, 600,000 iterations, and a 16-byte random salt. The password is not a field in the file.
