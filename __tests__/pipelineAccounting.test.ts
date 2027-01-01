import { CategoryID } from "../src/core/category";
import { makeOwnAccount } from "../src/core/ownAccount";
import { DisabledEmailIngestion } from "../src/core/stores";
import { confirmedOutcome, decemberFigures, reviewOutcome, TestWorld, testDate } from "./support";

describe("Pipeline accounting", () => {
  test("typed UPI debit, refund, and reversal", () => {
    const world = new TestWorld();
    const debitTxn = confirmedOutcome(
      world.add({
        amountPaise: 25_000,
        merchant: "Swiggy",
        categoryID: CategoryID.food,
        transactionType: "Expense",
        paymentMethod: "UPI",
      }),
    );
    expect(debitTxn.transactionType).toBe("Expense");
    expect(debitTxn.categoryID).toBe(CategoryID.food);
    expect(debitTxn.amountPaise).toBe(25_000);
    expect(debitTxn.direction).toBe("debit");
    expect(debitTxn.source).toBe("manual");

    const refundTxn = confirmedOutcome(
      world.add({
        amountPaise: 25_000,
        merchant: "Swiggy",
        categoryID: null,
        transactionType: "Refund",
        paymentMethod: "UPI",
        transactionDate: testDate(2026, 12, 22),
      }),
    );
    expect(refundTxn.transactionType).toBe("Refund");
    expect(refundTxn.linkedTransactionID).toBe(debitTxn.id);
    expect(refundTxn.flags.reducesConsumptionExpense).toBe(true);
    expect(refundTxn.flags.countsAsIncome).toBe(false);
    expect(decemberFigures(world.repository.all()).consumptionExpensePaise).toBe(25_000);

    const liteTxn = confirmedOutcome(
      world.add({
        amountPaise: 4_000,
        merchant: "Swiggy",
        categoryID: CategoryID.food,
        transactionType: "Expense",
        paymentMethod: "UPI",
      }),
    );
    const reversalTxn = confirmedOutcome(
      world.add({
        amountPaise: 4_000,
        merchant: "Swiggy",
        categoryID: null,
        transactionType: "Reversal",
        paymentMethod: "UPI",
        transactionDate: testDate(2026, 12, 22),
      }),
    );
    expect(reversalTxn.transactionType).toBe("Reversal");
    expect(reversalTxn.linkedTransactionID).toBe(liteTxn.id);
    expect(reversalTxn.flags.countsAsConsumptionExpense).toBe(false);
    expect(reversalTxn.flags.householdCashFlowPaise).toBe(4_000);
    expect(world.repository.transaction(liteTxn.id)?.voidedByTransactionID).toBe(reversalTxn.id);
    expect(decemberFigures(world.repository.all()).consumptionExpensePaise).toBe(25_000);

    const orphanWorld = new TestWorld();
    expect(
      reviewOutcome(
        orphanWorld.add({
          amountPaise: 9_000,
          merchant: "Swiggy",
          categoryID: null,
          transactionType: "Reversal",
          paymentMethod: "UPI",
          transactionDate: testDate(2026, 12, 22),
        }),
      ),
    ).toBeTruthy();
    expect(decemberFigures(orphanWorld.repository.all()).consumptionExpensePaise).toBe(0);
  });

  test("cards, transfers, income, SIP, and cash", () => {
    const world = new TestWorld();
    const purchase = confirmedOutcome(
      world.add({
        amountPaise: 200_000,
        merchant: "Swiggy",
        categoryID: CategoryID.food,
        transactionType: "Expense",
        paymentMethod: "Credit Card",
        transactionDate: testDate(2026, 12, 1),
      }),
    );
    expect(purchase.transactionType).toBe("Expense");
    expect(purchase.paymentMethod).toBe("Credit Card");
    expect(purchase.flags.householdCashFlowPaise).toBe(0);

    const debit = confirmedOutcome(
      world.add({
        amountPaise: 125_050,
        merchant: "Zomato",
        categoryID: CategoryID.food,
        transactionType: "Expense",
        paymentMethod: "Debit Card",
      }),
    );
    expect(debit.amountPaise).toBe(125_050);
    expect(debit.paymentMethod).toBe("Debit Card");
    expect(debit.flags.householdCashFlowPaise).toBe(-125_050);

    const feeTxn = confirmedOutcome(
      world.add({
        amountPaise: 50_000,
        merchant: "HDFC annual fee",
        categoryID: CategoryID.bankCharges,
        transactionType: "Expense",
        paymentMethod: "Credit Card",
      }),
    );
    expect(feeTxn.categoryID).toBe(CategoryID.bankCharges);
    expect(feeTxn.flags.countsAsConsumptionExpense).toBe(true);
    expect(feeTxn.flags.householdCashFlowPaise).toBe(0);

    const payment = confirmedOutcome(
      world.add({
        amountPaise: 500_000,
        merchant: "Credit card payment",
        categoryID: null,
        transferSubtype: "creditCardPayment",
        transactionType: "Transfer",
        paymentMethod: "Net Banking",
      }),
    );
    expect(payment.transactionType).toBe("Transfer");
    expect(payment.categoryID).toBeNull();
    expect(payment.transferSubtype).toBe("creditCardPayment");
    expect(payment.flags.isLiabilitySettlement).toBe(true);
    expect(payment.flags.countsAsConsumptionExpense).toBe(false);

    const transfer = confirmedOutcome(
      world.add({
        amountPaise: 200_000,
        merchant: "Own transfer",
        categoryID: null,
        transferSubtype: "ownAccount",
        transactionType: "Transfer",
        paymentMethod: "Bank Transfer",
      }),
    );
    expect(transfer.transactionType).toBe("Transfer");
    expect(transfer.flags.isOwnAccountTransfer).toBe(true);
    expect(transfer.flags.countsAsConsumptionExpense).toBe(false);
    expect(transfer.flags.countsAsIncome).toBe(false);

    const income = confirmedOutcome(
      world.add({
        amountPaise: 8_000_000,
        merchant: "Salary",
        categoryID: null,
        transactionType: "Income",
        paymentMethod: "Bank Transfer",
        transactionDate: testDate(2026, 12, 1),
      }),
    );
    expect(income.transactionType).toBe("Income");
    expect(income.amountPaise).toBe(8_000_000);
    expect(income.categoryID).toBeNull();

    const interest = confirmedOutcome(
      world.add({
        amountPaise: 12_000,
        merchant: "Interest",
        categoryID: null,
        transactionType: "Income",
        paymentMethod: "Bank Transfer",
        transactionDate: testDate(2026, 12, 31),
      }),
    );
    expect(interest.transactionType).toBe("Income");

    const bill = confirmedOutcome(
      world.add({
        amountPaise: 120_000,
        merchant: "BESCOM",
        categoryID: CategoryID.electricity,
        transactionType: "Expense",
        paymentMethod: "Net Banking",
      }),
    );
    expect(bill.paymentMethod).toBe("Net Banking");
    expect(bill.categoryID).toBe(CategoryID.electricity);

    const sipTxn = confirmedOutcome(
      world.add({
        amountPaise: 500_000,
        merchant: "GROWW NIPPON INDEX",
        categoryID: null,
        transactionType: "Investment",
        paymentMethod: "Bank Transfer",
        transactionDate: testDate(2026, 12, 5),
      }),
    );
    expect(sipTxn.transactionType).toBe("Investment");
    expect(sipTxn.categoryID).toBeNull();
    expect(sipTxn.flags.countsAsConsumptionExpense).toBe(false);
    expect(sipTxn.flags.countsAsInvestment).toBe(true);

    const withdrawal = confirmedOutcome(
      world.add({
        amountPaise: 300_000,
        merchant: "ATM withdrawal",
        categoryID: null,
        transferSubtype: "cashWithdrawal",
        transactionType: "Transfer",
        paymentMethod: "Debit Card",
      }),
    );
    expect(withdrawal.flags.isCashWithdrawal).toBe(true);
    expect(withdrawal.flags.countsAsConsumptionExpense).toBe(false);
    expect(withdrawal.amountPaise).toBe(300_000);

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
      world.add({
        amountPaise: 30_000,
        merchant: "Swiggy",
        categoryID: CategoryID.food,
        transactionType: "Expense",
        paymentMethod: "Wallet",
      }),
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

  test("same-amount transactions at different times on the same day are not duplicates", () => {
    const world = new TestWorld();
    const original = confirmedOutcome(
      world.add({
        amountPaise: 25_000,
        merchant: "Swiggy",
        categoryID: CategoryID.food,
        transactionType: "Expense",
        paymentMethod: "UPI",
        transactionDate: "2026-12-21T06:30:00.000Z",
      }),
    );
    const later = world.add({
      amountPaise: 25_000,
      merchant: "Swiggy",
      categoryID: CategoryID.food,
      transactionType: "Expense",
      paymentMethod: "UPI",
      transactionDate: "2026-12-21T07:30:00.000Z",
    });

    expect(later.kind).toBe("confirmed");
    expect(world.repository.all()).toHaveLength(2);
    expect(original.transactionDate).toBe("2026-12-21T06:30:00.000Z");
  });

  test("duplicates, learning, and account last-four", () => {
    const world = new TestWorld();
    const original = confirmedOutcome(
      world.add({
        amountPaise: 25_000,
        merchant: "Swiggy",
        categoryID: CategoryID.food,
        transactionType: "Expense",
      }),
    );
    const second = world.add({
      amountPaise: 25_000,
      merchant: "Swiggy",
      categoryID: CategoryID.food,
      transactionType: "Expense",
    });
    expect(second.kind).toBe("duplicate");
    if (second.kind === "duplicate") expect(second.existingID).toBe(original.id);
    expect(world.confirmedCount()).toBe(1);
    confirmedOutcome(
      world.add({
        amountPaise: 25_000,
        merchant: "Swiggy",
        categoryID: CategoryID.food,
        transactionType: "Expense",
        transactionDate: testDate(2026, 12, 20),
      }),
    );
    expect(world.confirmedCount()).toBe(2);

    world.learning.learn("amazon", CategoryID.entertainment, testDate(2026, 12, 1));
    expect(
      confirmedOutcome(
        world.add({
          amountPaise: 49_900,
          merchant: "Amazon",
          categoryID: CategoryID.entertainment,
          transactionType: "Expense",
          paymentMethod: "Debit Card",
        }),
      ).categoryID,
    ).toBe(CategoryID.entertainment);

    const pets = world.pipeline.catalog.addCustom("Pets", "consumption");
    const pending = confirmedOutcome(
      world.add({
        amountPaise: 10_000,
        merchant: "LOCAL PET SHOP",
        categoryID: CategoryID.shopping,
        transactionType: "Expense",
      }),
    );
    const confirmed = world.pipeline.updateTransaction(pending.id, { categoryID: pets.id });
    expect(confirmed.categoryID).toBe(pets.id);
    expect(
      confirmedOutcome(
        world.add({
          amountPaise: 8_000,
          merchant: "LOCAL PET SHOP",
          categoryID: pets.id,
          transactionType: "Expense",
          transactionDate: testDate(2026, 12, 20),
        }),
      ).categoryID,
    ).toBe(pets.id);

    expect(DisabledEmailIngestion.isEnabled).toBe(false);
    expect(makeOwnAccount({ label: "Bad", accountLast4: "123456789012", kind: "bank" })).toBeNull();
    expect(makeOwnAccount({ label: "Ok", accountLast4: "1234", kind: "bank" })).not.toBeNull();
  });
});
