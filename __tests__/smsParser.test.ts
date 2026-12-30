import { CategoryCatalog, CategoryID } from "../src/core/category";
import { merchantKey } from "../src/core/merchant";
import { parseIngestText } from "../server/smsParser";

describe("parseIngestText (iOS Shortcuts & Indian bank SMS)", () => {
  const categories = CategoryCatalog.standard().categories;

  test("parses HDFC UPI debit SMS", () => {
    const sms = "Rs. 450.00 debited from A/c XX1234 on 22-12-26 to VPA swiggy@icici (UPI Ref No 435612345678).";
    const parsed = parseIngestText(sms, categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(45000);
    expect(parsed?.transactionType).toBe("Expense");
    expect(parsed?.paymentMethod).toBe("UPI");
    expect(parsed?.referenceID).toBe("435612345678");
    expect(parsed?.merchant.toLowerCase()).toContain("swiggy");
  });

  test("uses the text between the merchant marker and period in card-style bank SMS", () => {
    const sms = "Rs. 198.00 debited from ICICI Bank Acc XX440 on 23-Dec-26 VPS*SMS HOTEL. Bal Rs. 32,248.94. If not you call 18002662 or SMS BLOCK 440 to 9215676766";
    const parsed = parseIngestText(sms, categories);
    expect(parsed?.merchant).toBe("SMS HOTEL");
  });

  test("extracts a merchant from a VIN marker", () => {
    const sms = "Rs. 634.40 debited from ICICI Bank Acc XX440 on 02-Dec-26 VIN*BOOK MY S. Bal Rs. 45,989.92. If not you call 18002662 or SMS BLOCK 440 to 9215676766";
    const parsed = parseIngestText(sms, categories);
    expect(parsed?.merchant).toBe("BOOK MY S");
  });

  test("extracts the merchant and UPI reference from ICICI credited format", () => {
    const sms = "ICICI Bank Acct XX440 debited for Rs 162.00 on 03-Dec-26; THIRUNAVUKKARAS credited. UPI:633767443941. Call 18002662 for dispute. SMS BLOCK 440 to 9215676766";
    const parsed = parseIngestText(sms, categories, "2026-12-03T12:00:00.000Z");
    expect(parsed?.merchant).toBe("THIRUNAVUKKARAS");
    expect(parsed?.referenceID).toBe("633767443941");
  });

  test("ignores ICICI NEFT beneficiary-credit notices", () => {
    const sms = "ICICI BANK NEFT Transaction with reference number, has been credited to the beneficiary account. Rs 1,000 debited on 03-Dec-26. NEFT Ref No 123456789012.";
    expect(parseIngestText(sms, categories)).toBeNull();
  });

  test("parses ICICI Credit Card spend SMS", () => {
    const sms = "INR 1,450.50 spent on ICICI Bank Credit Card XX9012 on 22-Dec-26 at TOIT BREWPUB. Avl Lmt INR 98,549.50.";
    const parsed = parseIngestText(sms, categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(145050);
    expect(parsed?.transactionType).toBe("Expense");
    expect(parsed?.paymentMethod).toBe("Credit Card");
    expect(parsed?.merchant).toBe("TOIT BREWPUB");
  });

  test("parses salary credit as bank-transfer income, not a UPI expense", () => {
    const sms = "Your A/c XX4321 is credited with Rs 85,000.00 on 01-12-2026 by ACME CORP SALARY.";
    const parsed = parseIngestText(sms, categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(8500000);
    expect(parsed?.transactionType).toBe("Income");
    expect(parsed?.paymentMethod).toBe("Bank Transfer");
    expect(parsed?.categoryID).toBe(CategoryID.income);
  });

  test("ignores generic UPI help text when identifying an incoming salary's method", () => {
    const sms = "Your A/c XX4321 is credited with Rs 85,000.00 on 01-12-2026 by ACME CORP SALARY. UPI is available in our app for payments.";
    const parsed = parseIngestText(sms, categories);
    expect(parsed?.transactionType).toBe("Income");
    expect(parsed?.paymentMethod).toBe("Bank Transfer");
    expect(parsed?.categoryID).toBe(CategoryID.income);
  });

  test("preserves UPI when the incoming credit explicitly used UPI", () => {
    const sms = "Your A/c XX4321 is credited with Rs 5,000.00 on 01-12-2026 by RAHUL SHARMA via UPI (UPI Ref No 435612345678).";
    const parsed = parseIngestText(sms, categories);
    expect(parsed?.transactionType).toBe("Income");
    expect(parsed?.paymentMethod).toBe("UPI");
    expect(parsed?.categoryID).toBe(CategoryID.income);
  });

  test("parses 1-tap quick text from iOS Shortcut", () => {
    const parsed = parseIngestText("Tea 40", categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(4000);
    expect(parsed?.merchant).toBe("Tea");
    expect(parsed?.cardLast4).toBeNull();
  });

  test("links credit card SMS to a saved card by last 4 digits", () => {
    const sms = "INR 1,450.50 spent on ICICI Bank Credit Card XX3002 on 22-Dec-26 at AMAZON. Avl Lmt INR 98,549.50.";
    const parsed = parseIngestText(sms, categories, undefined, [{ last4: "2004" }, { last4: "3002" }]);
    expect(parsed?.paymentMethod).toBe("Credit Card");
    expect(parsed?.cardLast4).toBe("3002");
  });

  test("does not treat a bank account number as a card", () => {
    const sms = "Rs. 450.00 debited from A/c XX3002 on 22-12-26 to VPA swiggy@icici (UPI Ref No 435612345678).";
    const parsed = parseIngestText(sms, categories, undefined, [{ last4: "3002" }]);
    expect(parsed?.paymentMethod).toBe("UPI");
    expect(parsed?.cardLast4).toBeNull();
  });

  test("quick text can name a card by its last 4 digits", () => {
    const parsed = parseIngestText("Dinner 1450 on 2004", categories, undefined, [{ last4: "2004" }]);
    expect(parsed?.amountPaise).toBe(145000);
    expect(parsed?.paymentMethod).toBe("Credit Card");
    expect(parsed?.cardLast4).toBe("2004");
    expect(parsed?.merchant).toBe("Dinner");
  });

  test("uses a learned merchant category from statement corrections", () => {
    const corrections = [{ merchantKey: merchantKey("Corner Kirana"), categoryID: CategoryID.groceries }];
    const sms = "Rs. 500.00 debited from A/c XX1234 on 22-12-26 at Corner Kirana (UPI Ref No 435612345678).";
    const parsed = parseIngestText(sms, categories, undefined, [], corrections);
    expect(parsed?.categoryID).toBe(CategoryID.groceries);
    expect(parsed?.merchant).toContain("Corner Kirana");
  });

  test("uses a learned merchant category for quick text", () => {
    const corrections = [{ merchantKey: merchantKey("Corner Kirana"), categoryID: CategoryID.groceries }];
    const parsed = parseIngestText("Corner Kirana 500", categories, undefined, [], corrections);
    expect(parsed?.amountPaise).toBe(50000);
    expect(parsed?.categoryID).toBe(CategoryID.groceries);
  });

  test("parses ICICI account UPI alert email", () => {
    const email = `Dear Customer,\n\nYour ICICI Bank Account XX1234 has been debited with INR 250.00 on 23-Dec-26. Info: UPI/P2M/435612345678/SWIGGY. The Available Balance is INR 12,345.67.`;
    const parsed = parseIngestText(email, categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(25000);
    expect(parsed?.paymentMethod).toBe("UPI");
    expect(parsed?.merchant).toBe("SWIGGY");
    expect(parsed?.referenceID).toBe("435612345678");
    expect(parsed?.categoryID).toBe(CategoryID.food);
  });

  test("uses ICICI UPI Payee text as the merchant description", () => {
    const email = `Dear Customer,
You have successfully made a UPI payment of ₹645 using biometric authentication on the iMobile app.
Details are given below:
Amount: ₹645
Account: ICICI Bank Savings Account XXXXXXXX0440
Payee: SREE ANNAPOORNA SREE GOWRI SHANKAR HOTELS PRIVATE LIMITED
Date and Time: Dec 27, 2026, 08:40 PM
Transaction ID: 111592816650`;
    const parsed = parseIngestText(email, categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(64500);
    expect(parsed?.paymentMethod).toBe("UPI");
    expect(parsed?.merchant).toBe("SREE ANNAPOORNA SREE GOWRI SHANKAR HOTELS PRIVATE LIMITED");
    expect(parsed?.payee).toBe("SREE ANNAPOORNA SREE GOWRI SHANKAR HOTELS PRIVATE LIMITED");
    expect(parsed?.referenceID).toBe("111592816650");
    expect(parsed?.transactionDate).toBe("2026-12-27T15:10:00.000Z");
  });

  test("does not use an amount as the merchant when the message lacks a store name", () => {
    const parsed = parseIngestText(
      "Rs. 450.00 debited from A/c XX1234 on 22-12-26 to 500 via UPI.",
      categories,
    );
    expect(parsed?.merchant).toBe("UPI Payment");
    expect(parsed?.merchant).not.toMatch(/^\d+(?:\.\d+)?$/);
  });

  test("uses a meaningful email sender identity when the alert omits the merchant", () => {
    const parsed = parseIngestText(
      "INR 250.00 debited on 25-Dec-2026",
      categories,
      undefined,
      [],
      [],
      "Sweetgreen <no-reply@sweetgreen.com>",
    );
    expect(parsed?.merchant).toBe("Sweetgreen");
  });

  test("parses ICICI debit card alert email as savings account (Debit Card, no card link)", () => {
    // Subject is prepended by gmail-ingest.gs; the saved-card list even
    // contains the same last-4 digits — the debit card subject must still win.
    const email = `Transaction alert for your ICICI Bank debit card
Dear Customer,
Your ICICI Bank Debit Card XX4321 has been used for a transaction of INR 850.00 on Dec 23, 2026 via UPI. Info: AMAZON. The Available Balance is INR 52,150.00.`;
    const parsed = parseIngestText(email, categories, undefined, [{ last4: "4321" }]);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(85000);
    expect(parsed?.paymentMethod).toBe("Debit Card");
    expect(parsed?.cardLast4).toBeNull();
    expect(parsed?.merchant).toContain("AMAZON");
  });

  test("parses ICICI credit card alert email with Info and Month Day, Year date", () => {
    const email = `Dear Customer,\nYour ICICI Bank Credit Card XX3002 has been used for a transaction of INR 1,450.50 on Dec 23, 2026 at 10:15:00. Info: AMAZON PAY INDIA. The Available Credit Limit is INR 6,38,549.50.`;
    const parsed = parseIngestText(email, categories, undefined, [{ last4: "3002" }]);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(145050);
    expect(parsed?.paymentMethod).toBe("Credit Card");
    expect(parsed?.cardLast4).toBe("3002");
    expect(parsed?.merchant).toBe("AMAZON PAY INDIA");
  });

  test("parses ICICI credit card payment received email as a liability settlement, not income", () => {
    const email = `Payment received on your ICICI Bank Credit Card.
Dear Customer, Your payment of INR 25,000.00 has been received on your ICICI Bank Credit Card XX3002 on Dec 23, 2026. Thank you.`;
    const parsed = parseIngestText(email, categories, undefined, [{ last4: "3002" }]);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(2500000);
    expect(parsed?.transactionType).toBe("Transfer");
    expect(parsed?.categoryID).toBe(CategoryID.creditCardPayment);
    expect(parsed?.paymentMethod).toBe("Credit Card");
    expect(parsed?.cardLast4).toBe("3002");
    expect(parsed?.merchant).toBe("Credit card payment");
  });

  test("parses ICICI fund transfer (iMobile) email as a savings account Bank Transfer", () => {
    const email = `Transaction alert for Fund Transfer on ICICI Bank using iMobile
Dear Customer, Your ICICI Bank Account XX1234 has been debited with INR 5,000.00 on 23-Dec-2026. Info: IMPS fund transfer to RAHUL SHARMA.`;
    const parsed = parseIngestText(email, categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(500000);
    expect(parsed?.transactionType).toBe("Expense");
    expect(parsed?.paymentMethod).toBe("Bank Transfer");
    expect(parsed?.cardLast4).toBeNull();
  });

  test("parses NEFT (iMobile) email as a savings account Bank Transfer", () => {
    const email = `NEFT transaction through ICICI Bank iMobile
Dear Customer, Your ICICI Bank Account XX1234 has been debited with INR 10,000.00 on 23-Dec-2026 towards RAHUL SHARMA (NEFT). UPI and other payment options are also available in iMobile.`;
    const parsed = parseIngestText(email, categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(1000000);
    expect(parsed?.transactionType).toBe("Expense");
    expect(parsed?.paymentMethod).toBe("Bank Transfer");
    expect(parsed?.cardLast4).toBeNull();
  });

  test("parses ICICI debit card email with carried-out wording and OTP footer", () => {
    const email = `Transaction alert for your ICICI Bank debit card
Dear Customer, a transaction of Rs. 486.00 was carried out using your ICICI Bank Debit Card ending with XX1234 at SWIGGY on 23-Dec-2026. Please never share your password or OTP with anyone.`;
    const parsed = parseIngestText(email, categories);
    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(48600);
    expect(parsed?.paymentMethod).toBe("Debit Card");
    expect(parsed?.cardLast4).toBeNull();
    expect(parsed?.merchant.toLowerCase()).toContain("swiggy");
  });

  test("parses amount written after the number and Amount-labelled amounts", () => {
    const suffix = `Transaction alert for your ICICI Bank debit card
Dear Customer, 486.00 INR has been debited from your ICICI Bank Debit Card ending with XX1234 towards SWIGGY on 23-Dec-2026.`;
    const parsedSuffix = parseIngestText(suffix, categories);
    expect(parsedSuffix?.amountPaise).toBe(48600);
    expect(parsedSuffix?.paymentMethod).toBe("Debit Card");

    const labelled = `Transaction alert for your ICICI Bank debit card
Dear Customer, your ICICI Bank Debit Card ending with XX1234 was used at SWIGGY on 23-Dec-2026. Amount debited: 486.00.`;
    const parsedLabelled = parseIngestText(labelled, categories);
    expect(parsedLabelled?.amountPaise).toBe(48600);
  });

  test("preserves full Info merchant name containing special chars and SMS", () => {
    const email = `Transaction alert for your ICICI Bank Credit Card
Dear Customer, Your ICICI Bank Credit Card XX3002 has been used for a transaction of INR 1,250.00 on Dec 23, 2026 at 13:39:00. Info: VPS*SMS HOTELS. The Available Credit Limit is INR 6,00,000.00.`;
    const parsed = parseIngestText(email, categories, undefined, [{ last4: "3002" }]);
    expect(parsed?.merchant).toBe("VPS*SMS HOTELS");
    expect(parsed?.categoryID).toBe(CategoryID.food);
  });

  test("smart categorisation: Recharge vs Utilities, Travel, Entertainment, Subscriptions, Bank Charges", () => {
    const cases: Array<[string, string]> = [
      ["Rs. 299.00 debited from A/c XX1234 to AIRTEL PREPAID on 23-Dec-2026 via UPI", CategoryID.recharge],
      ["Rs. 1,179.00 debited from A/c XX1234 to AIRTEL XSTREAM on 23-Dec-2026 via UPI", CategoryID.utilities],
      ["Rs. 450.00 debited from A/c XX1234 to TATA PLAY on 23-Dec-2026 via UPI", CategoryID.utilities],
      ["Rs. 5,400.00 spent on Credit Card XX3002 at INDIGO AIRLINES on 23-Dec-2026", CategoryID.travel],
      ["Rs. 640.00 spent on Credit Card XX3002 at BOOKMYSHOW on 23-Dec-2026", CategoryID.entertainment],
      ["Rs. 1,699.00 spent on Credit Card XX3002 at OPENAI CHATGPT on 23-Dec-2026", CategoryID.subscriptions],
      ["Rs. 590.00 debited from Credit Card XX3002 for ANNUAL FEE on 23-Dec-2026", CategoryID.bankCharges],
      ["Rs. 5,000.00 debited from A/c XX1234 to SAFEGOLD on 23-Dec-2026 via UPI", CategoryID.investments],
      ["Rs. 10,000.00 debited from A/c XX1234 for IWISH RD on 23-Dec-2026", CategoryID.investments],
      ["Rs. 15,000.00 debited from A/c XX1234 towards PPF on 23-Dec-2026", CategoryID.investments],
      ["Rs. 2,500.00 debited from A/c XX1234 to TICKERTAPE on 23-Dec-2026 via UPI", CategoryID.investments],
    ];
    for (const [text, expected] of cases) {
      const parsed = parseIngestText(text, categories, undefined, [{ last4: "3002" }]);
      expect(parsed?.categoryID).toBe(expected);
    }
  });

  test("parses DEZERV successful payment email as a category-free investment", () => {
    const email = `DEZERV DISTRIBUTION SERVICES PRIVATE LIMITED
₹ 3,000.00
Paid Successfully
Payment Id
pay_U84McY6ERJdUMW
Paid On
05 Dec, 2026 12:01:28 AM IST
Email: customer@example.com`;
    const parsed = parseIngestText(email, categories);

    expect(parsed).not.toBeNull();
    expect(parsed?.amountPaise).toBe(300000);
    expect(parsed?.merchant).toBe("DEZERV DISTRIBUTION SERVICES PRIVATE LIMITED");
    expect(parsed?.transactionType).toBe("Investment");
    expect(parsed?.categoryID).toBeNull();
    expect(parsed?.paymentMethod).toBe("Bank Transfer");
    expect(parsed?.referenceID).toBe("pay_U84McY6ERJdUMW");
    expect(parsed?.transactionDate).toBe("2026-12-04T18:31:28.000Z");
    expect(parsed?.transactionTimeKnown).toBe(true);
  });

  test("ignores OTP emails", () => {
    const otp = "Dear Customer, 482910 is your One Time Password (OTP) for your ICICI Bank login. Do not share it with anyone.";
    expect(parseIngestText(otp, categories)).toBeNull();
  });
});
