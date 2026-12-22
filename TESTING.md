# Testing

`npm test` covers the TypeScript engine, typed entries, CSV import, encrypted backup, tax estimates, and splits. It does not publish the web app.

## Run

```powershell
npm install
npm test
npm run typecheck
```

The repo path contains a space (`f:\LEARNING SPACE\Projects\MyMoneyTracker`). Quote it.

## What the suite asserts

Synthetic fixtures only. No real accounts, card numbers, or message dumps.

- Paise parsing, Indian grouping display, and JSON that stores `amountPaise` as an integer.
- Typed UPI expenses, refund linking, and reversal voiding.
- Credit-card purchases are expenses with no household cash-flow hit. Card-bill payments are settlements, not a second expense.
- Own-account transfers are neither income nor expense.
- Salary and interest as income.
- SIP as an investment, not everyday spending.
- ATM withdrawals excluded from spending. Manual cash included. Wallet spending excluded from bank cash flow.
- Duplicates by amount, day, merchant, and method.
- Learned merchant categories and custom categories.
- Monthly income, consumption, investments, net cash flow, savings rate, budgets, goal progress, emergency-fund estimate, cash-flow projection, subscriptions, and insights.
- CSV preview (no write), commit of ready rows only, unsigned amount columns requiring confirmation, and PDF/Excel statement parsing on synthetic fixtures.
- PBKDF2-HMAC-SHA256 known answers, an encrypted round trip that does not contain the password, rejection of a short password, a wrong password, a tampered ciphertext, and an excessive iteration count.
- Backup merge that skips the same id, the same bank reference, and the same amount/day/merchant/method, without overwriting budgets, goals, or settings.
- Replace, which drops current rows only through `replacingAll`, and a preview that reports a refund whose original expense is missing.
- A legacy `personal-iphone` ledger is accepted and rewritten to `personal-local`.

## CI

`.github/workflows/test.yml` runs `npm test` and `npm run typecheck`. That workflow has not been observed from this machine unless a run is shown.
