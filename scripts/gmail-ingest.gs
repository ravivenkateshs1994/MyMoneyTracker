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

// Add more bank domains inside from:(...) if needed (e.g. icicibank.com OR hdfcbank.net)
const SEARCH_QUERY =
  'from:(icicibank.com) (subject:"Transaction alert for your ICICI Bank Credit Card" OR subject:"Transaction alert for your ICICI Bank debit card" OR subject:"NEFT transaction through ICICI Bank iMobile" OR subject:"Payment received on your ICICI Bank Credit Card" OR subject:"Transaction alert for Fund Transfer on ICICI Bank using iMobile" OR "debited" OR "credited" OR "used for a transaction" OR "spent on") -label:' +
  SYNCED_LABEL +
  " newer_than:7d";

function syncBankEmails() {
  const token = PropertiesService.getScriptProperties().getProperty("INGEST_TOKEN");
  if (!token) throw new Error("Set INGEST_TOKEN in Project Settings -> Script Properties.");

  let label = GmailApp.getUserLabelByName(SYNCED_LABEL);
  if (!label) label = GmailApp.createLabel(SYNCED_LABEL);

  const threads = GmailApp.search(SEARCH_QUERY, 0, 25);
  for (const thread of threads) {
    let allHandled = true;
    for (const msg of thread.getMessages()) {
      const subject = (msg.getSubject() || "").trim();
      const body = (msg.getPlainBody() || "").trim();
      if (!body) continue;

      const payload = { text: subject ? subject + "\n" + body : body };
      if (MAX_AMOUNT_RUPEES != null) payload.maxAmountRupees = MAX_AMOUNT_RUPEES;

      const res = UrlFetchApp.fetch(INGEST_URL, {
        method: "post",
        contentType: "application/json",
        headers: { Authorization: "Bearer " + token },
        payload: JSON.stringify(payload),
        muteHttpExceptions: true,
      });

      const code = res.getResponseCode();
      // 200 = added or duplicate; 422 = non-transaction email (OTP/promo) -> skip & label
      if (code !== 200 && code !== 422) {
        Logger.log("Failed (" + code + "): " + res.getContentText());
        allHandled = false;
      }
    }
    if (allHandled) thread.addLabel(label);
  }
}
