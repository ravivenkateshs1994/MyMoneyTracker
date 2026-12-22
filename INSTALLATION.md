# Local use

MyMoneyTracker is a web app that stays on this computer. It is not published to the internet.

1. Install Node.js 24.
2. In this folder run `npm install`.
3. Create a Supabase project, run `supabase/schema.sql`, and copy `.env.example` to `.env`.
4. Run `npm run dev`.
5. Open `http://127.0.0.1:5173` in a browser on this same computer.
6. Set a PIN. That PIN unlocks the ledger stored in Supabase.

Keep `.env` on this machine. Do not commit it.

`npm start` builds the web app and serves it from the same local server at `http://127.0.0.1:8787`.

Do not port-forward these ports. Do not host this app on a public URL.

Encrypted backup and restore are in Tools → Settings. A restore that adds records does not overwrite existing ones. Replace requires confirmation.
