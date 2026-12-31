# MyMoneyTracker

MyMoneyTracker is a personal finance React web app. The local Node server serves the built UI and API on this computer at `http://127.0.0.1:8787`. The ledger is stored in your Supabase Postgres database. A PIN hash gates the local API.

```powershell
npm install
npm test
```

## Supabase

1. Create a project at [supabase.com](https://supabase.com).
2. In **SQL Editor**, run `supabase/schema.sql`.
3. Copy `.env.example` to `.env`.
4. Paste **Project URL** into `SUPABASE_URL`.
5. Paste the **service_role** key into `SUPABASE_SERVICE_ROLE_KEY`. Use the service role only on this computer. Do not put it in the browser or in git.

```powershell
copy .env.example .env
npm run dev
```

Open `http://127.0.0.1:8787`. Set a PIN, then use Home, Payments, Insights, Split, and Plan.

If `data/mymoneytracker.sqlite` still exists and Supabase is empty, the server copies that ledger once and leaves the sqlite file in place.

## Install on iPhone

Open the app over HTTPS in Safari, tap **Share → Add to Home Screen**, then launch it from its Home Screen icon. Pull down from the top of the screen to refresh. The service worker caches only the app shell and static assets; ledger data and `/api` requests are never cached and still require a network connection.

Home, Payments, and Insights can move back through older weeks and months (about 15 years). Typed add and statement import already accept past dates.

## Statement import format

Plan → **Import statement**, or **Add** → choose a file. CSV, Excel (`.xlsx` only), and text PDFs are parsed on this computer, then saved to Supabase. Legacy `.xls` and `.ods` files are not supported. Scanned image PDFs have no text to extract.

Use a header row. The importer maps these column names (any mix of the aliases is fine):

| Role | Accepted headers |
| --- | --- |
| Date | `Date`, `Txn Date`, `Transaction Date`, `Value Date`, `Posted Date` |
| Narration | `Narration`, `Description`, `Particulars`, `Remarks`, `Details` |
| Debit | `Debit`, `Withdrawal`, `Dr Amount`, `Withdrawal Amount` |
| Credit | `Credit`, `Deposit`, `Cr Amount`, `Deposit Amount` |
| Amount (optional) | `Amount`, `Txn Amount`, `Transaction Amount` |
| Direction (optional) | `Dr/Cr`, `Cr/Dr`, `Type`, `Direction` |
| Reference (optional) | `Ref`, `Reference`, `UTR`, `RRN`, `Cheque No`, `Chq No` |
| Balance (optional) | `Balance`, `Closing Balance`, `Available Balance` |

Dates may be `YYYY-MM-DD`, `DD-MM-YYYY`, `DD/MM/YYYY`, or `21 Dec 2026`. Amounts are rupees, for example `250.00` or `80,000.00`. Debit is money out. Credit is money in. Extra title rows above the header are ignored.

Sample CSV:

```csv
Date,Narration,Debit,Credit,Ref
21-12-2026,UPI SWIGGY,250.00,,REF123456
18-12-2026,UPI ZOMATO,499.00,,
01-12-2026,SALARY ACME,,80000.00,SAL123456
05-11-2026,NETFLIX,649.00,,
15-10-2025,RENT LANDLORD,25000.00,,
```

Excel should use the same columns on the first sheet. A text PDF should have one payment per line, with a date and an amount, for example `21-12-2026 UPI SWIGGY 250.00`.

The screens follow Home with today and older weeks; typed add such as `uber 340 yesterday`; Payments; Insights with budget pace; Split groups; and Plan for budgets, bills, cards, EMIs, goals, tax and deposits.

Amounts are integer paise. Demo data stays off until Settings turns it on.
