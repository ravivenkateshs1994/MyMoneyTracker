# Testing

`npm test` covers the TypeScript engine, CSV import, and encrypted backup. It does not install the app on a phone.

## Run

```powershell
npm install
npm test
npm run typecheck
```

The repo path contains a space (`f:\LEARNING SPACE\Projects\MyMoneyTracker`). Quote it.

## What the suite asserts

Synthetic text only. No real accounts, card numbers, or message dumps.

- Paise parsing, Indian grouping display, and JSON that stores `amountPaise` as an integer.
- UPI debit, UPI Lite, person-to-person review, refund linking, and reversal voiding.
- Credit-card purchases keep `cardLast4`. Card-bill payments are not a second expense. The next-day bank debit for the same bill collapses to one settlement.
- Own-account IMPS legs and UPI to a registered own VPA such as `me@oksbi`.
- Salary and interest as income. A credit with no salary, interest, dividend, or stipend cue stays in review.
- SIP versus an ordinary debit and a NACH debit that is not an investment.
- ATM withdrawals excluded from spending. Manual cash included. Wallet spending excluded from bank cash flow.
- Duplicates by reference and by amount, day, merchant, and method. Differing references are kept. The same reference with a different amount goes to review.
- Learned merchant categories, custom categories, receipt confirmation, OTP rejection, and declined transactions.
- `USD 10.00` with reference `USD123456` is one amount of 1000 paise, currency USD, and is left out of INR monthly spending.
- Monthly income, consumption, investments, net cash flow, savings rate, budgets, goal progress, emergency-fund estimate, cash-flow projection, subscriptions, and insights.
- CSV preview (no write), commit of ready rows only, unsigned amount columns requiring confirmation, and PDF/XLSX refusing to parse.
- PBKDF2-HMAC-SHA256 known answers, an encrypted round trip that does not contain the password, rejection of a short password, a wrong password, a tampered ciphertext, and an excessive iteration count.
- Backup merge that skips the same id, the same bank reference, and the same amount/day/merchant/method, without overwriting budgets, goals, or settings.
- Replace, which drops current rows only through `replacingAll`, and a preview that reports a refund whose original expense is missing.
- Shortcut capture links that carry a URL-encoded synthetic bank message, and links that are not a capture handoff.

## CI

`.github/workflows/test.yml` runs `npm test` and `npm run typecheck`. That workflow has not been observed from this machine unless a run is shown.

`codemagic.yaml` runs the same tests before it archives the unsigned iOS app. A successful Codemagic IPA is still not a phone install. AltStore signs and installs that IPA later.
