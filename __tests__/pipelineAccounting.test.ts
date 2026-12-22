import { CategoryID } from "../src/core/category";
import { makeOwnAccount } from "../src/core/ownAccount";
import { bankMessage, parseMessage } from "../src/core/parser";
import { DisabledEmailIngestion } from "../src/core/stores";
import { confirmedOutcome, decemberFigures, reviewOutcome, TestWorld, testDate } from "./support";

describe("Pipeline accounting", () => {
  test("UPI debit, credit, P2P, lite, refund, and reversal", () => {
    const world = new TestWorld();
    const debitTxn = confirmedOutcome(
      world.ingest("INR 250.00 debited from A/c XX1234 on 21-12-2026 to VPA swiggy@ybl (UPI Ref 123456789012)."),
    );
    expect(debitTxn.transactionType).toBe("Expense");
    expect(debitTxn.categoryID).toBe(CategoryID.food);
    expect(debitTxn.amountPaise).toBe(25_000);
    expect(debitTxn.direction).toBe("debit");
    expect(debitTxn.isUPILite).toBe(false);

    const liteTxn = confirmedOutcome(
      world.ingest("INR 40.00 debited via UPI Lite to VPA swiggy@paytm on 21-12-2026. UPI Ref 777888999111."),
    );
    expect(liteTxn.isUPILite).toBe(true);
    expect(liteTxn.subcategory).toBe("UPI Lite");
    expect(liteTxn.categoryID).toBe(CategoryID.food);

    expect(reviewOutcome(world.ingest("INR 100.00 debited from A/c XX1234 on 21-12-2026 to VPA friend@okicici (UPI Ref 555666777888)."))).toBeTruthy();
    expect(reviewOutcome(world.ingest("INR 100.00 credited to A/c XX1234 from VPA friend@okicici on 21-12-2026. UPI Ref 444555666777."))).toBeTruthy();
    const figuresBeforeRefund = decemberFigures(world.repository.all());
    expect(figuresBeforeRefund.consumptionExpensePaise).toBe(29_000);
    expect(figuresBeforeRefund.incomePaise).toBe(0);

    const refundTxn = confirmedOutcome(
      world.ingest("INR 250.00 credited to your A/c XX1234 on 22-12-2026 as refund from SWIGGY. UPI Ref REFUND123456."),
    );
    expect(refundTxn.transactionType).toBe("Refund");
    expect(refundTxn.linkedTransactionID).toBe(debitTxn.id);
    expect(refundTxn.categoryID).toBe(CategoryID.food);
    expect(refundTxn.flags.reducesConsumptionExpense).toBe(true);
    expect(refundTxn.flags.countsAsIncome).toBe(false);

    const reversalTxn = confirmedOutcome(
      world.ingest("Transaction of INR 40.00 at SWIGGY on card XX1234 has been reversed on 22-12-2026. Ref REV123456."),
    );
    expect(reversalTxn.transactionType).toBe("Reversal");
    expect(reversalTxn.linkedTransactionID).toBe(liteTxn.id);
    expect(reversalTxn.flags.countsAsConsumptionExpense).toBe(false);
    const voided = world.repository.transaction(liteTxn.id);
    expect(voided?.voidedByTransactionID).toBe(reversalTxn.id);
    expect(decemberFigures(world.repository.all()).consumptionExpensePaise).toBe(0);

    const orphanWorld = new TestWorld();
    expect(reviewOutcome(orphanWorld.ingest("Transaction of INR 90.00 at SWIGGY has been reversed on 22-12-2026. Ref REVORPHAN1."))).toBeTruthy();
    expect(decemberFigures(orphanWorld.repository.all()).consumptionExpensePaise).toBe(0);
  });

  test("cards, transfers, income, SIP, and cash", () => {
    const world = new TestWorld();
    const purchase = confirmedOutcome(
      world.ingest("INR 2,000.00 spent on HDFC Bank Credit Card XX4321 at SWIGGY on 01-12-2026. Ref CCFOOD12345."),
    );
    expect(purchase.transactionType).toBe("Expense");
    expect(purchase.paymentMethod).toBe("Credit Card");
    expect(purchase.flags.householdCashFlowPaise).toBe(0);
    expect(purchase.bankIdentifier).toBe("HDFC");
    expect(purchase.cardLast4).toBe("4321");

    const debit = confirmedOutcome(
      world.ingest("INR 1,250.50 spent on SBI Debit Card XX1234 at ZOMATO on 21-12-2026. Ref ZOM123456."),
    );
    expect(debit.amountPaise).toBe(125_050);
    expect(debit.paymentMethod).toBe("Debit Card");
    expect(debit.flags.householdCashFlowPaise).toBe(-125_050);
    expect(debit.bankIdentifier).toBe("SBI");

    const feeTxn = confirmedOutcome(
      world.ingest("INR 500.00 charged as annual fee on HDFC Bank Credit Card XX4321 on 21-12-2026. Ref ANNUAL123456."),
    );
    expect(feeTxn.categoryID).toBe(CategoryID.bankCharges);
    expect(feeTxn.flags.countsAsConsumptionExpense).toBe(true);
    expect(feeTxn.flags.householdCashFlowPaise).toBe(0);

    const payment = confirmedOutcome(
      world.ingest("Payment of INR 5,000.00 received towards your HDFC Bank Credit Card XX4321 on 21-12-2026. Ref CCPAY12345."),
    );
    expect(payment.transactionType).toBe("Transfer");
    expect(payment.categoryID).toBe(CategoryID.creditCardPayment);
    expect(payment.flags.isLiabilitySettlement).toBe(true);
    expect(payment.flags.countsAsConsumptionExpense).toBe(false);
    const bankPayment = world.ingest(
      "INR 5,000.00 debited from A/c XX1234 towards credit card bill payment on 22-12-2026. Ref BANKPAY1234.",
    );
    expect(bankPayment.kind).toBe("duplicate");

    const leg1 = confirmedOutcome(
      world.ingest("INR 2,000.00 debited from A/c XX1234 via IMPS to XX5678 on 21-12-2026. Ref IMPS123456."),
    );
    const leg2 = confirmedOutcome(
      world.ingest("INR 2,000.00 credited to A/c XX5678 via IMPS from XX1234 on 21-12-2026. Ref IMPS123456."),
    );
    expect(leg1.transactionType).toBe("Transfer");
    expect(leg2.transactionType).toBe("Transfer");
    expect(leg1.flags.countsAsConsumptionExpense).toBe(false);
    expect(leg2.flags.countsAsIncome).toBe(false);
    expect(world.repository.transaction(leg1.id)?.transferGroupingIdentifier).toBe(
      world.repository.transaction(leg2.id)?.transferGroupingIdentifier,
    );

    const selfTxn = confirmedOutcome(
      world.ingest("INR 100.00 debited from A/c XX1234 on 21-12-2026 to VPA me@oksbi (UPI Ref 888999000111)."),
    );
    expect(selfTxn.flags.isOwnAccountTransfer).toBe(true);
    expect(selfTxn.transactionType).toBe("Transfer");
    expect(selfTxn.flags.countsAsConsumptionExpense).toBe(false);
    expect(selfTxn.flags.countsAsIncome).toBe(false);

    const income = confirmedOutcome(
      world.ingest("INR 80,000.00 credited to A/c XX1234 on 01-12-2026 by salary NEFT from ACME PAYROLL. Ref SAL123456."),
    );
    expect(income.transactionType).toBe("Income");
    expect(income.amountPaise).toBe(8_000_000);
    expect(income.categoryID).toBe(CategoryID.income);

    expect(
      confirmedOutcome(world.ingest("INR 120.00 credited to A/c XX1234 on 31-12-2026 as interest. Ref INT123456.")).transactionType,
    ).toBe("Income");

    expect(reviewOutcome(world.ingest("INR 300.00 credited to A/c XX1234 on 21-12-2026 by NEFT from ACME. Ref NEFT998877."))).toBeTruthy();

    const bill = confirmedOutcome(
      world.ingest("INR 1,200.00 debited via NetBanking from A/c XX1234 towards BESCOM on 21-12-2026. Ref NB123456."),
    );
    expect(bill.paymentMethod).toBe("Net Banking");
    expect(bill.categoryID).toBe(CategoryID.electricity);

    const sipTxn = confirmedOutcome(
      world.ingest("INR 5,000.00 debited from A/c XX1234 towards SIP GROWW NIPPON INDEX on 05-12-2026. Ref SIP998877."),
    );
    expect(sipTxn.transactionType).toBe("Investment");
    expect(sipTxn.categoryID).toBe(CategoryID.sip);
    expect(sipTxn.flags.countsAsConsumptionExpense).toBe(false);
    expect(sipTxn.flags.countsAsInvestment).toBe(true);
    expect(world.repository.all().filter((txn) => txn.recurringTransactionIdentifier != null).length).toBe(1);

    const plainItem = reviewOutcome(
      world.ingest("INR 5,000.00 debited from A/c XX1234 towards UNKNOWN STORE on 05-12-2026. Ref UNK123456."),
    );
    expect(plainItem.transaction.transactionType).not.toBe("Investment");
    expect(plainItem.transaction.reviewStatus).toBe("pendingReview");

    expect(
      reviewOutcome(world.ingest("INR 5,000.00 debited from A/c XX1234 towards ABCD SERVICES on 05-12-2026. Ref NACH123456."))
        .transaction.transactionType,
    ).not.toBe("Investment");

    const withdrawal = confirmedOutcome(
      world.ingest("INR 3,000.00 withdrawn from ATM using Debit Card XX1234 on 21-12-2026. Ref ATM123456. Avl Bal INR 20,000.00"),
    );
    expect(withdrawal.flags.isCashWithdrawal).toBe(true);
    expect(withdrawal.flags.countsAsConsumptionExpense).toBe(false);
    expect(withdrawal.amountPaise).toBe(300_000);
    expect(
      parseMessage(
        bankMessage("INR 3,000.00 withdrawn from ATM using Debit Card XX1234 on 21-12-2026. Ref ATM123456. Avl Bal INR 20,000.00"),
      ).fields.reportedBalancePaise,
    ).toBe(2_000_000);

    const cashTxn = confirmedOutcome(
      world.pipeline.ingestCash({
        amountPaise: 10_000,
        currencyCode: "INR",
        merchant: "Tea",
        categoryID: CategoryID.food,
        transactionType: "Expense",
        transactionDate: testDate(2026, 12, 21),
        notes: null,
      }),
    );
    expect(cashTxn.paymentMethod).toBe("Cash");
    expect(cashTxn.source).toBe("manual");
    expect(cashTxn.flags.householdCashFlowPaise).toBe(0);
    expect(cashTxn.flags.countsAsConsumptionExpense).toBe(true);

    const walletTxn = confirmedOutcome(
      world.ingest("INR 300.00 debited from Paytm Wallet towards SWIGGY on 21-12-2026. Ref WALLET123456."),
    );
    expect(walletTxn.paymentMethod).toBe("Wallet");
    expect(walletTxn.flags.householdCashFlowPaise).toBe(0);

    const figures = decemberFigures(world.repository.all());
    const consumption = 200_000 + 125_050 + 50_000 + 120_000 + 10_000 + 30_000;
    expect(figures.consumptionExpensePaise).toBe(consumption);
    expect(figures.incomePaise).toBe(8_000_000 + 12_000);
    expect(figures.investmentContributionPaise).toBe(500_000);
    expect(figures.netCashFlowPaise).toBe(figures.incomePaise - figures.consumptionExpensePaise - figures.investmentContributionPaise);
    expect(figures.availableBalancePaise).toBeNull();
    expect(figures.bankCashFlowPaise).not.toBe(figures.netCashFlowPaise);
    expect(figures.savingsRateMilli).toBe(
      Math.trunc(((figures.incomePaise - figures.consumptionExpensePaise) * 1000) / figures.incomePaise),
    );
  });

  test("duplicates, learning, receipts, and ambiguous messages", () => {
    const world = new TestWorld();
    const original = confirmedOutcome(world.ingest("INR 250.00 debited on 21-12-2026 to VPA swiggy@ybl."));
    expect(original.bankReferenceID).toBeNull();
    const second = world.ingest("INR 250.00 debited on 21-12-2026 to VPA swiggy@ybl (UPI Ref 123456789012).");
    expect(second.kind).toBe("duplicate");
    if (second.kind === "duplicate") expect(second.existingID).toBe(original.id);
    expect(world.repository.transaction(original.id)?.bankReferenceID).toBe("123456789012");
    expect(world.confirmedCount()).toBe(1);

    confirmedOutcome(world.ingest("INR 250.00 debited on 21-12-2026 to VPA swiggy@ybl (UPI Ref 999888777666)."));
    expect(world.confirmedCount()).toBe(2);

    expect(reviewOutcome(world.ingest("INR 100.00 debited on 21-12-2026 to VPA swiggy@ybl (UPI Ref 123456789012)."))).toBeTruthy();
    expect(world.ingest("INR 250.00 debited on 21-12-2026 to VPA swiggy@ybl (UPI Ref 123456789012).").kind).toBe("duplicate");

    world.learning.learn("amazon", CategoryID.entertainment, testDate(2026, 12, 1));
    expect(
      confirmedOutcome(world.ingest("INR 499.00 spent on ICICI Bank Debit Card XX1234 at AMAZON on 21-12-2026. Ref AMZ123456."))
        .categoryID,
    ).toBe(CategoryID.entertainment);

    const pets = world.pipeline.catalog.addCustom("Pets", "consumption");
    const pendingItem = reviewOutcome(
      world.ingest("INR 100.00 debited from A/c XX1234 towards LOCAL PET SHOP on 21-12-2026. Ref PET123456."),
    );
    const confirmed = world.pipeline.confirm(pendingItem.id, { categoryID: pets.id });
    expect(confirmed.categoryID).toBe(pets.id);
    expect(confirmed.reviewStatus).toBe("confirmed");
    expect(
      confirmedOutcome(world.ingest("INR 80.00 debited from A/c XX1234 towards LOCAL PET SHOP on 20-12-2026. Ref PET223456."))
        .categoryID,
    ).toBe(pets.id);

    const otp = world.ingest("Your OTP is 482193 for txn of INR 500.00. Do not share it.");
    expect(otp.kind).toBe("rejected");
    if (otp.kind === "rejected") expect(otp.reason).not.toContain("482193");
    expect(world.repository.all().some((txn) => JSON.stringify(txn).includes("482193"))).toBe(false);

    expect(reviewOutcome(world.ingest("INR 100.00 debited and INR 20.00 debited on 21-12-2026."))).toBeTruthy();
    expect(reviewOutcome(world.ingest("INR 500.00 has been processed on 21-12-2026. Ref PROC123456."))).toBeTruthy();
    expect(world.ingest("INR 250.00 at SWIGGY was declined on 21-12-2026. Ref DECL123456.").kind).toBe("rejected");

    const usd = confirmedOutcome(world.ingest("USD 10.00 debited towards AMAZON on 21-12-2026. Ref USD123456."));
    expect(usd.currencyCode).toBe("USD");
    expect(usd.amountPaise).toBe(1000);
    const inrOnly = decemberFigures(world.repository.all());
    expect(world.repository.all().some((txn) => txn.currencyCode === "USD")).toBe(true);
    expect(inrOnly.consumptionExpensePaise).toBe(
      decemberFigures(world.repository.all().filter((txn) => txn.currencyCode === "INR")).consumptionExpensePaise,
    );

    const receiptItem = reviewOutcome(
      world.pipeline.ingestReceipt({
        merchant: "Cafe",
        amountPaise: 15_000,
        currencyCode: "INR",
        transactionDate: testDate(2026, 12, 21),
        paymentMethod: null,
      }),
    );
    expect(receiptItem.transaction.source).toBe("receipt");
    expect(decemberFigures(world.repository.all()).consumptionExpensePaise).toBe(inrOnly.consumptionExpensePaise);
    world.pipeline.confirm(receiptItem.id, { categoryID: CategoryID.food });
    expect(decemberFigures(world.repository.all()).consumptionExpensePaise).toBe(inrOnly.consumptionExpensePaise + 15_000);

    expect(DisabledEmailIngestion.isEnabled).toBe(false);
    expect(makeOwnAccount({ label: "Bad", accountLast4: "123456789012", kind: "bank" })).toBeNull();
    expect(makeOwnAccount({ label: "Ok", accountLast4: "1234", kind: "bank" })).not.toBeNull();
  });
});
