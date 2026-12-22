# Privacy

MyMoneyTracker is a single-device ledger. The engine has no network client, no analytics, no ads, and no remote database. There is no registration and no multi-user store.

## What is not stored

- The full text of a bank message. Parsers return fields. Notes are short labels such as "UPI Lite" or "Own-account transfer", not the SMS.
- One-time passwords, verification codes, and CVVs. Those messages are rejected. The rejection text does not echo the code.
- Full card numbers. A 13 to 19 digit number is not kept as a reference. Only a masked last-four (`XX1234`, `**1234`) is kept, and only when the message already masked it.
- Full account numbers. Own accounts accept four digits or a UPI id, and refuse anything else.
- Mailbox credentials. Email sync is a disabled type with no implementation behind it.

UPI ids are kept only when the message is a payment message and the handle looks like a UPI handle rather than an email inbox.

Tests use made-up amounts, `XX1234` masks, and merchant names. They do not use real people, real accounts, or real message dumps.

## What stays on the device

The working ledger is stored locally through AsyncStorage. A manual backup is a separate AES-GCM file. Creating one does not upload it.

A biometric lock, when the platform can check it, only locks the screen. The backup password is not written to storage.

Demo mode is off unless you turn it on. The sample rows are labelled and can be deleted by turning demo mode off.

## What this app does not do

- It does not read the SMS inbox.
- It does not read other apps' notifications.
- A Shortcut may hand over one new message the user chose to automate. That text is parsed on the device and is not kept as the raw SMS.
- It does not sign in to Gmail or any other mailbox.
- It does not upload statements for parsing. PDF and XLSX are refused. Export CSV locally.
- It does not cancel subscriptions. Insights only describe what the local history shows.
