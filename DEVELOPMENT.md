# Development

## Windows

```powershell
npm install
npm test
npm run typecheck
npm run dev
```

The path `f:\LEARNING SPACE\Projects\MyMoneyTracker` contains a space. Quote it.

`npm run dev` starts the local API and serves the React app from the same server on `http://127.0.0.1:8787` (esbuild watches `web/` and rebuilds into `dist/`; refresh the browser after edits).

`npm test` runs Jest against the TypeScript engine. It does not publish the app.

Do not bind the server to `0.0.0.0`. Do not put `.env`, the PIN, the Supabase service role key, or the backup password in git.

## Where to change behaviour

- Categories: `src/core/category.ts`.
- What counts as spending: `src/core/accounting.ts`.
- Totals and projections: `src/core/planning.ts`.
- CSV, Excel, and PDF statements: `src/data/csv.ts`, `src/data/excel.ts`, `src/data/pdf.ts`.
- Backup merge: `src/core/ledger.ts`. Encryption: `src/data/backup.ts`.
- Local API and Supabase: `server/`. Schema: `supabase/schema.sql`.
- Screens: `web/App.tsx`. Keep calls going through `LedgerSession`.

Demo data is `src/core/demo.ts`. It loads only when Settings turns demo mode on. The default is off.
