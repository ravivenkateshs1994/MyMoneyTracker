/**
 * MyMoneyTracker — Gmail Alert Sync (Google Apps Script)
 *
 * Setup (one-time):
 * 1. Go to https://script.google.com -> New project -> paste this file into Code.gs.
 * 2. Project Settings (gear) -> Script Properties -> Add:
 *      Property: INGEST_TOKEN
 *      Value:    <same INGEST_TOKEN configured in Vercel Production>
 * 3. Click Run on `syncBankEmails` once to authorize Gmail + external requests.
 * 4. Triggers (clock) -> Add Trigger:
 *      Function:     syncBankEmails
 *      Event source: Time-driven
 *      Type:         Hour timer -> Every hour
 */

const INGEST_URL = "https://my-money-tracker-kohl.vercel.app/api/ingest";
const SYNCED_LABEL = "MyMoneySynced";

// Leave null to sync all amounts (server automatically ignores anything already in SMS or statements).
// Set to 500 if you only want email alerts for ₹500 and below (while SMS handles > ₹500).
const MAX_AMOUNT_RUPEES = null;

// Add more bank alert senders inside from:(...) if needed
const SEARCH_QUERY =
  'from:(alert@icici.bank.in OR credit_cards@icici.bank.in OR customernotification@icici.bank.in) (subject:"Transaction alert for your ICICI Bank Credit Card" OR subject:"Transaction alert for your ICICI Bank debit card" OR subject:"NEFT transaction through ICICI Bank iMobile" OR subject:"Payment received on your ICICI Bank Credit Card" OR subject:"Transaction alert for Fund Transfer on ICICI Bank using iMobile") -label:' +
  SYNCED_LABEL +
  " newer_than:7d";

function syncBankEmails() {
  const token = PropertiesService.getScriptProperties().getProperty("INGEST_TOKEN");
  if (!token) throw new Error("Set INGEST_TOKEN in Project Settings -> Script Properties.");

  let label = GmailApp.getUserLabelByName(SYNCED_LABEL);
  if (!label) label = GmailApp.createLabel(SYNCED_LABEL);

  Logger.log("Query: " + SEARCH_QUERY);
  const threads = GmailApp.search(SEARCH_QUERY, 0, 25);
  Logger.log("Matched threads: " + threads.length);
  let picked = 0, saved = 0, duplicates = 0, ignored = 0, failed = 0;

  for (const thread of threads) {
    let shouldLabel = false;
    let allOk = true;
    for (const msg of thread.getMessages()) {
      picked += 1;
      const dateStr = Utilities.formatDate(msg.getDate(), "Asia/Kolkata", "dd-MM-yyyy HH:mm");
      const subject = (msg.getSubject() || "").trim();
      const body = (msg.getPlainBody() || "").trim();
      if (!body) {
        ignored += 1;
        Logger.log("[IGNORED] " + dateStr + " | " + subject + " (empty body)");
        allOk = false;
        continue;
      }

      const payload = {
        text: subject ? subject + "\n" + body : body,
        sender: msg.getFrom() || "",
      };
      if (MAX_AMOUNT_RUPEES != null) payload.maxAmountRupees = MAX_AMOUNT_RUPEES;

      const res = UrlFetchApp.fetch(INGEST_URL, {
        method: "post",
        contentType: "application/json",
        headers: { Authorization: "Bearer " + token },
        payload: JSON.stringify(payload),
        muteHttpExceptions: true,
      });

      const code = res.getResponseCode();
      const raw = res.getContentText();
      let data = {};
      try { data = JSON.parse(raw); } catch (_) {}

      if (code === 200) {
        const txn = data.transaction;
        const detail = txn
          ? txn.merchant + " ₹" + (txn.amountPaise / 100).toFixed(2)
          : subject;
        if (data.added) {
          saved += 1;
          shouldLabel = true;
          Logger.log("[SAVED] " + dateStr + " | " + detail + " | " + subject);
        } else if (data.duplicate) {
          duplicates += 1;
          shouldLabel = true;
          Logger.log("[DUPLICATE] " + dateStr + " | " + detail + " | " + subject);
        } else {
          ignored += 1;
          allOk = false;
          Logger.log("[IGNORED] " + dateStr + " | " + subject + " (" + (data.reason || "skipped") + ")");
        }
      } else if (code === 422) {
        ignored += 1;
        allOk = false;
        Logger.log("[IGNORED] " + dateStr + " | " + subject + " (" + (data.error || "not a transaction") + ")");
        Logger.log("[IGNORED-BODY] " + body.replace(/\s+/g, " ").slice(0, 400));
      } else {
        failed += 1;
        allOk = false;
        Logger.log("[FAILED " + code + "] " + dateStr + " | " + subject + " | " + raw);
      }
    }
    if (shouldLabel && allOk) thread.addLabel(label);
  }

  Logger.log(
    "Summary — Picked: " + picked +
    " | Saved: " + saved +
    " | Duplicate: " + duplicates +
    " | Ignored: " + ignored +
    " | Failed: " + failed
  );
}
