import { makeYearMonth } from "../src/core/calendar";
import { CategoryID } from "../src/core/category";
import { addingNewRecords, emptyLedger, previewRestore, replacingAll, validatePersonalEdition } from "../src/core/ledger";
import { LEDGER_EDITION } from "../src/core/types";
import { makeOwnAccount } from "../src/core/ownAccount";
import {
  backupHeader,
  BACKUP_KDF,
  BACKUP_MAGIC,
  exportBackup,
  pbkdf2HmacSha256,
  PersonalBackupError,
  PRODUCTION_ITERATIONS,
  restoreBackup,
} from "../src/data/backup";
import { toHex, utf8Bytes, utf8Text } from "../src/data/bytes";
import type { PersonalLedgerState } from "../src/core/types";
import { makeTransaction, testDate } from "./support";

const password = "correct horse battery";
const createdAt = testDate(2026, 6, 1);

function sampleLedger(): PersonalLedgerState {
  const state = emptyLedger(createdAt);
  const expense = makeTransaction({ paise: 25_000, type: "Expense", category: CategoryID.food, merchant: "Swiggy", date: createdAt });
  expense.bankReferenceID = "UTR123";
  expense.direction = "debit";
  const refund = makeTransaction({ paise: 5_000, type: "Refund", category: CategoryID.food, merchant: "Swiggy", date: createdAt });
  refund.linkedTransactionID = expense.id;
  refund.direction = "credit";
  state.transactions = [expense, refund];
  state.goals = [
    {
      id: crypto.randomUUID(),
      kind: "Emergency fund",
      name: "Emergency fund",
      targetPaise: 300_000_00,
      currentSavedPaise: 50_000_00,
      targetDate: null,
      monthlyContributionPaise: 10_000_00,
    },
  ];
  state.budgets = [
    {
      month: makeYearMonth(2026, 6)!,
      currencyCode: "INR",
      overallLimitPaise: 40_000_00,
      categories: [{ categoryID: CategoryID.food, limitPaise: 8_000_00 }],
    },
  ];
  state.merchantCorrections = [{ merchantKey: "swiggy", categoryID: CategoryID.food, updatedAt: createdAt }];
  const account = makeOwnAccount({ label: "Salary", accountLast4: "1234", kind: "bank" });
  if (!account) throw new Error("account");
  state.ownAccounts = [account];
  state.settings.onboardingComplete = true;
  return state;
}

describe("Backup and restore", () => {
  test("PBKDF2-HMAC-SHA256 known answers", async () => {
    const once = await pbkdf2HmacSha256(utf8Bytes("password"), utf8Bytes("salt"), 1, 32);
    expect(toHex(once)).toBe("120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b");
    const twice = await pbkdf2HmacSha256(utf8Bytes("password"), utf8Bytes("salt"), 2, 32);
    expect(toHex(twice)).toBe("ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43");
  });

  test("round trip keeps ledger and omits password", async () => {
    const state = sampleLedger();
    const archive = await exportBackup(state, password, { iterations: 2_000, createdAt });
    const text = utf8Text(archive);
    expect(text).not.toContain(password);
    expect(text).not.toContain("Swiggy");
    const header = backupHeader(archive);
    expect(header.magic).toBe(BACKUP_MAGIC);
    expect(header.kdf).toBe(BACKUP_KDF);
    expect(header.iterations).toBe(2_000);
    const restored = await restoreBackup(archive, password);
    expect(restored).toEqual(state);
  });

  test("production export declares six hundred thousand iterations", async () => {
    const archive = await exportBackup(emptyLedger(createdAt), password, { createdAt });
    const header = backupHeader(archive);
    expect(header.iterations).toBe(600_000);
    expect(PRODUCTION_ITERATIONS).toBe(600_000);
  }, 120_000);

  test("wrong password and tampering fail before a preview", async () => {
    const archive = await exportBackup(sampleLedger(), password, { iterations: 2_000, createdAt });
    await expect(restoreBackup(archive, "another horse battery")).rejects.toMatchObject({ code: "integrityCheckFailed" });

    const object = JSON.parse(utf8Text(archive)) as { ciphertext: string };
    const chars = object.ciphertext.split("");
    chars[8] = chars[8] === "A" ? "B" : "A";
    object.ciphertext = chars.join("");
    const tampered = utf8Bytes(JSON.stringify(object));
    await expect(restoreBackup(tampered, password)).rejects.toMatchObject({ code: "integrityCheckFailed" });
  });

  test("short password and hostile header are rejected", async () => {
    await expect(exportBackup(emptyLedger(createdAt), "short")).rejects.toBeInstanceOf(PersonalBackupError);
    await expect(exportBackup(emptyLedger(createdAt), "short")).rejects.toMatchObject({ code: "passwordTooShort" });

    const archive = await exportBackup(emptyLedger(createdAt), password, { iterations: 1_000, createdAt });
    const object = JSON.parse(utf8Text(archive)) as Record<string, unknown>;
    object.iterations = 5_000_000;
    await expect(restoreBackup(utf8Bytes(JSON.stringify(object)), password)).rejects.toMatchObject({
      code: "iterationCountRejected",
    });

    object.iterations = 1_000;
    object.magic = "NOPE";
    await expect(restoreBackup(utf8Bytes(JSON.stringify(object)), password)).rejects.toMatchObject({
      code: "unsupportedFormat",
    });
  });

  test("merge skips duplicates and does not overwrite", () => {
    const original = makeTransaction({ paise: 12_500, type: "Expense", category: CategoryID.food, merchant: "Swiggy", date: createdAt });
    const sameReference = makeTransaction({ paise: 99_900, type: "Expense", category: CategoryID.food, merchant: "Other", date: createdAt });
    sameReference.bankReferenceID = "REF123";
    sameReference.direction = "debit";
    const currentTransaction = { ...original, bankReferenceID: "REF123", direction: "debit" as const };

    const keptGoal = {
      id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      kind: "Vacation" as const,
      name: "Goa",
      targetPaise: 50_000_00,
      currentSavedPaise: 10_000_00,
      targetDate: null,
      monthlyContributionPaise: 0,
    };
    const current = emptyLedger(createdAt);
    current.transactions = [currentTransaction];
    current.goals = [keptGoal];
    current.settings.onboardingComplete = true;
    current.budgets = [{ month: makeYearMonth(2026, 6)!, currencyCode: "INR", overallLimitPaise: 20_000_00, categories: [] }];

    const duplicateID = { ...original, merchant: "Changed name" };
    const fingerprint = makeTransaction({ paise: 12_500, type: "Expense", category: CategoryID.food, merchant: "Swiggy", date: createdAt });
    fingerprint.direction = currentTransaction.direction;
    const fresh = makeTransaction({ paise: 4_000, type: "Expense", category: CategoryID.groceries, merchant: "BigBasket", date: createdAt });
    const incomingGoal = {
      id: crypto.randomUUID(),
      kind: "Car" as const,
      name: "Car",
      targetPaise: 100_000_00,
      currentSavedPaise: 0,
      targetDate: null,
      monthlyContributionPaise: 0,
    };
    const incoming = emptyLedger(testDate(2026, 7, 1));
    incoming.transactions = [duplicateID, sameReference, fingerprint, fresh];
    incoming.goals = [keptGoal, incomingGoal];
    incoming.settings.onboardingComplete = false;
    incoming.settings.faceIDLockEnabled = true;
    incoming.budgets = [{ month: makeYearMonth(2026, 6)!, currencyCode: "INR", overallLimitPaise: 1, categories: [] }];
    incoming.categories.push({ id: "custom-tea", name: "Tea", parentID: null, isCustom: true, group: "consumption" });

    const preview = previewRestore(current, incoming);
    expect(preview.transactionsToAdd).toBe(1);
    expect(preview.duplicateTransactions).toBe(3);
    expect(preview.goalsToAdd).toBe(1);
    expect(preview.budgetsToAdd).toBe(0);
    expect(preview.categoriesToAdd).toBe(1);

    const merged = addingNewRecords(current, incoming);
    expect(merged.transactions.length).toBe(2);
    expect(merged.transactions[0].merchant).toBe("Swiggy");
    expect(merged.transactions.some((txn) => txn.merchant === "BigBasket")).toBe(true);
    expect(merged.goals.map((goal) => goal.name).sort()).toEqual(["Car", "Goa"]);
    expect(merged.budgets[0].overallLimitPaise).toBe(20_000_00);
    expect(merged.settings.onboardingComplete).toBe(true);
    expect(merged.settings.faceIDLockEnabled).toBe(false);
    expect(merged.categories.some((category) => category.id === "custom-tea")).toBe(true);
  });

  test("replace requires the replace call and drops current rows", () => {
    const current = emptyLedger(createdAt);
    current.transactions = [makeTransaction({ paise: 100, type: "Expense", category: CategoryID.food, merchant: "Cafe", date: createdAt })];
    const incoming = emptyLedger(createdAt);
    const refundTarget = makeTransaction({ paise: 500, type: "Expense", category: CategoryID.shopping, merchant: "Amazon", date: createdAt });
    refundTarget.direction = "debit";
    const refund = makeTransaction({ paise: 500, type: "Refund", category: CategoryID.shopping, merchant: "Amazon", date: createdAt });
    refund.direction = "credit";
    refund.linkedTransactionID = refundTarget.id;
    incoming.transactions = [refundTarget, refund];

    const added = addingNewRecords(current, incoming);
    expect(added.transactions.length).toBe(3);

    const replaced = replacingAll(incoming);
    expect(replaced.transactions.map((txn) => txn.id)).toEqual(incoming.transactions.map((txn) => txn.id));
    expect(replaced.transactions.some((txn) => txn.merchant === "Cafe")).toBe(false);
    const preview = previewRestore(current, incoming);
    expect(preview.relationshipsInFile).toBe(1);
    expect(preview.missingLinksIfReplaced).toBe(0);
  });

  test("linked refund missing its expense is visible in the preview", () => {
    const incoming = emptyLedger(createdAt);
    const refund = makeTransaction({ paise: 200, type: "Refund", category: CategoryID.shopping, merchant: "Amazon", date: createdAt });
    refund.linkedTransactionID = crypto.randomUUID();
    incoming.transactions = [refund];
    const preview = previewRestore(emptyLedger(createdAt), incoming);
    expect(preview.missingLinksIfAdded).toBe(1);
    expect(preview.transactionsToAdd).toBe(1);
  });

  test("a legacy personal-iphone ledger is accepted and rewritten", () => {
    const incoming = emptyLedger(createdAt);
    incoming.edition = "personal-iphone";
    incoming.settings.edition = "personal-iphone";
    const validated = validatePersonalEdition(incoming);
    expect(validated.edition).toBe(LEDGER_EDITION);
    expect(validated.settings.edition).toBe(LEDGER_EDITION);
  });
});
