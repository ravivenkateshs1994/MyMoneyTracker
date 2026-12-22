# Development

## Windows

```powershell
npm install
npm test
npm run typecheck
npm run web
```

The path `f:\LEARNING SPACE\Projects\MyMoneyTracker` contains a space. Quote it.

`npm test` runs Jest against the TypeScript engine. It does not launch a phone or an emulator.

Do not describe the app as installed on a device unless that install actually happened.

iOS packaging is Codemagic's job. `codemagic.yaml` produces an unsigned IPA. Signing stays on this PC with AltStore. See `INSTALLATION.md`.

## Where to change behaviour

- Message shapes: `src/core/parser.ts`.
- Categories: `src/core/category.ts`.
- What counts as spending: `src/core/accounting.ts`.
- Totals and projections: `src/core/planning.ts`.
- CSV columns: `src/data/csv.ts`.
- Backup merge: `src/core/ledger.ts`. Encryption: `src/data/backup.ts`.
- Screens: `App.tsx`. Keep calls going through `LedgerSession`.

Demo data is `src/core/demo.ts`. It loads only when Settings turns demo mode on. The default is off.
