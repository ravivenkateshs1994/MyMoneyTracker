# Automatic bank messages

iPhone does not let MyMoneyTracker read the SMS inbox. Automation uses a Shortcuts Message trigger. When a matching text arrives, the Shortcut hands that one message to the app. The parser extracts fields on the device. The raw SMS is not stored.

This has not been installed or tried on a phone from this workspace.

## What the app accepts

The installed app registers `mymoneytracker://capture?text=`.

The `text` value must be the bank message, URL-encoded. `message` is accepted as the same field.

Example shape, with a synthetic message:

```
mymoneytracker://capture?text=INR%20250.00%20debited%20from%20A%2Fc%20XX1234%20on%2021-12-2026%20to%20VPA%20grocer%40oksbi%20(UPI%20Ref%20123456789012).
```

## iPhone Shortcut

1. Install MyMoneyTracker and open it once so the capture link is registered.
2. Open Shortcuts. On iOS 26, use the Automation tab. On iOS 27, use Library → Automation.
3. Create a Message automation.
4. Set Message Contains to a word your bank alerts share, such as `debited`, `credited`, or `UPI`. iOS needs a rule. A single space matches most texts, including ones that are not bank alerts.
5. Choose Run Immediately. Turn off Confirm Before Run. Allow the automation to run when the iPhone is locked.
6. Add **URL Encode**. Set its input to the message content from Shortcut Input.
7. Add **Text** with `mymoneytracker://capture?text=` and append the encoded result.
8. Add **Open URLs** and use that text.

Create one automation per keyword if a single word does not cover every bank alert.

## Limits

- Only new messages can trigger the automation. Older inbox messages are not imported.
- The iPhone must be on.
- If Confirm Before Run stays on, the automation waits for a tap.
- OTP, declined, and unreadable messages follow the same review and rejection rules as pasted text.
- Duplicate detection still uses the bank reference first, then amount, day, merchant, and method.
