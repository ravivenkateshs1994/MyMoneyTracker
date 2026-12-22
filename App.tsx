import { StatusBar } from "expo-status-bar";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as LocalAuthentication from "expo-local-authentication";
import * as Notifications from "expo-notifications";
import * as Sharing from "expo-sharing";
import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { addMonths, formatIndiaDate, makeYearMonth, nowIso, yearMonthContaining, yearMonthLabel } from "./src/core/calendar";
import { CategoryID } from "./src/core/category";
import { displayPaise, parsePaise } from "./src/core/money";
import {
  budgetProgress,
  cashFlowPoints,
  categoryTotals,
  detectSubscriptions,
  generateInsights,
  goalProgress,
  projectCashFlow,
  recommendEmergencyFund,
  summarizeMonth,
} from "./src/core/planning";
import { receiptExtraction } from "./src/core/receipt";
import { affectsTotals, outcomeSummary, type RestorePreview, type Transaction } from "./src/core/types";
import { commitCSV, previewCSV, readyRowNumbers } from "./src/data/csv";
import { utf8Bytes, utf8Text } from "./src/data/bytes";
import { LedgerSession, newGoalId } from "./src/client/session";
import { theme } from "./src/client/theme";

type Tab = "home" | "activity" | "capture" | "plan" | "settings";
type PlanPage = "overview" | "budget" | "goals" | "investments" | "reports";
type CapturePage = "paste" | "csv" | "receipt" | "cash";

export default function App() {
  const [session, setSession] = useState<LedgerSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    LedgerSession.open()
      .then((opened) => {
        setSession(opened);
        setUnlocked(!opened.state.settings.faceIDLockEnabled);
      })
      .catch(() => setError("The on-device store could not be opened. Nothing was sent to a server."));
  }, []);

  const refresh = () => setTick((value) => value + 1);

  if (error) {
    return (
      <SafeAreaView style={styles.screen}>
        <Text style={styles.title}>Local store unavailable</Text>
        <Text style={styles.body}>{error}</Text>
      </SafeAreaView>
    );
  }
  if (!session) {
    return (
      <SafeAreaView style={styles.screen}>
        <Text style={styles.body}>Opening the local store</Text>
      </SafeAreaView>
    );
  }
  if (session.state.settings.faceIDLockEnabled && !unlocked) {
    return <LockedView onUnlock={() => setUnlocked(true)} />;
  }
  if (!session.state.settings.onboardingComplete) {
    return (
      <Onboarding
        session={session}
        onDone={async () => {
          session.state.settings.onboardingComplete = true;
          await session.persist();
          refresh();
        }}
      />
    );
  }
  return <Root session={session} tick={tick} refresh={refresh} onLock={() => setUnlocked(false)} />;
}

function LockedView({ onUnlock }: { onUnlock: () => void }) {
  const [message, setMessage] = useState("Face ID or the device passcode unlocks the screen. It does not send your records anywhere.");
  const unlock = async () => {
    try {
      const hardware = await LocalAuthentication.hasHardwareAsync();
      const enrolled = await LocalAuthentication.isEnrolledAsync();
      if (!hardware || !enrolled) {
        setMessage("Biometrics are not available on this device or browser. The lock cannot be checked here.");
        return;
      }
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: "Unlock your on-device finance records." });
      if (result.success) onUnlock();
      else setMessage("Unlock was cancelled or failed.");
    } catch {
      setMessage("Biometric unlock is not available on this platform.");
    }
  };
  useEffect(() => {
    void unlock();
  }, []);
  return (
    <SafeAreaView style={styles.screen}>
      <Text style={styles.title}>MyMoneyTracker is locked</Text>
      <Text style={styles.body}>{message}</Text>
      <PrimaryButton label="Unlock" onPress={() => void unlock()} />
    </SafeAreaView>
  );
}

function Onboarding({ session, onDone }: { session: LedgerSession; onDone: () => Promise<void> }) {
  const [last4, setLast4] = useState("");
  const [upi, setUpi] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.pad}>
        <Text style={styles.title}>MyMoneyTracker</Text>
        <Text style={styles.body}>
          This ledger stays on this device. It does not create an account, read the SMS inbox, connect to a bank, or send
          transactions to a server.
        </Text>
        <Text style={styles.label}>Last 4 digits only</Text>
        <TextInput value={last4} onChangeText={setLast4} keyboardType="number-pad" style={styles.input} />
        <Text style={styles.label}>Your UPI id, optional</Text>
        <TextInput value={upi} onChangeText={setUpi} autoCapitalize="none" style={styles.input} />
        <Text style={styles.caption}>Full account numbers are rejected.</Text>
        {message ? <Text style={styles.warning}>{message}</Text> : null}
        <PrimaryButton
          label="Continue"
          onPress={async () => {
            if (last4.trim() || upi.trim()) {
              const problem = session.addOwnAccount(last4, upi);
              if (problem) {
                setMessage(problem);
                return;
              }
            }
            await onDone();
          }}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

function Root({
  session,
  tick,
  refresh,
  onLock,
}: {
  session: LedgerSession;
  tick: number;
  refresh: () => void;
  onLock: () => void;
}) {
  const [tab, setTab] = useState<Tab>("home");
  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar style="dark" />
      <View style={{ flex: 1 }}>
        {tab === "home" ? <HomeScreen session={session} tick={tick} /> : null}
        {tab === "activity" ? <ActivityScreen session={session} refresh={refresh} /> : null}
        {tab === "capture" ? <CaptureScreen session={session} refresh={refresh} /> : null}
        {tab === "plan" ? <PlanScreen session={session} refresh={refresh} /> : null}
        {tab === "settings" ? <SettingsScreen session={session} refresh={refresh} onLock={onLock} /> : null}
      </View>
      <View style={styles.tabs}>
        {(
          [
            ["home", "Home"],
            ["activity", "Activity"],
            ["capture", "Capture"],
            ["plan", "Plan"],
            ["settings", "Settings"],
          ] as Array<[Tab, string]>
        ).map(([id, label]) => (
          <Pressable key={id} onPress={() => setTab(id)} style={styles.tab}>
            <Text style={[styles.tabLabel, tab === id ? styles.tabActive : null]}>{label}</Text>
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}

function HomeScreen({ session, tick }: { session: LedgerSession; tick: number }) {
  const transactions = session.repository.all();
  const month = yearMonthContaining(nowIso());
  const figures = summarizeMonth(transactions, month);
  const insights = generateInsights({
    current: figures,
    previous: null,
    budgetProgress: [],
    subscriptions: [],
    emergency: null,
    transactionsInMonth: transactions,
  });
  void tick;
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.title}>Dashboard</Text>
      {transactions.filter(affectsTotals).length === 0 ? (
        <Card>
          <Text style={styles.heading}>No confirmed transactions</Text>
          <Text style={styles.caption}>Paste a message, import a CSV, or add cash. Demo numbers stay off until you enable them in Settings.</Text>
        </Card>
      ) : null}
      <View style={styles.grid}>
        <Summary title="Income" paise={figures.incomePaise} caption={yearMonthLabel(month)} />
        <Summary title="Spending" paise={figures.consumptionExpensePaise} caption="After refunds" />
        <Summary title="Invested" paise={figures.investmentContributionPaise} caption="Not everyday spending" />
        <Summary title="Net" paise={figures.netCashFlowPaise} caption="Income − spending − invested" />
      </View>
      <Summary title="Available balance" paise={figures.availableBalancePaise} caption="Shown only when a balance you trust is supplied" />
      {insights.map((insight) => (
        <Card key={insight.id}>
          <Text style={styles.heading}>{insight.title}</Text>
          <Text style={styles.caption}>{insight.detail}</Text>
        </Card>
      ))}
    </ScrollView>
  );
}

function ActivityScreen({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const pending = session.repository.all().filter((txn) => txn.reviewStatus === "pendingReview");
  const confirmed = session.repository.all().filter((txn) => txn.reviewStatus === "confirmed");
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.title}>Transactions</Text>
      {pending.length > 0 ? <Text style={styles.heading}>Needs review</Text> : null}
      {pending.map((transaction) => (
        <Card key={transaction.id}>
          <TxnRow transaction={transaction} />
          <PrimaryButton
            label="Confirm suggested category"
            onPress={async () => {
              session.confirm(transaction.id);
              await session.persist();
              refresh();
            }}
          />
        </Card>
      ))}
      <Text style={styles.heading}>Confirmed</Text>
      {confirmed.length === 0 ? <Text style={styles.caption}>Reviewed and manual entries appear here.</Text> : null}
      {confirmed
        .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate))
        .map((transaction) => (
          <Card key={transaction.id}>
            <TxnRow transaction={transaction} />
          </Card>
        ))}
    </ScrollView>
  );
}

function CaptureScreen({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [page, setPage] = useState<CapturePage>("paste");
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.title}>Capture</Text>
      <View style={styles.rowWrap}>
        <Chip label="Paste" active={page === "paste"} onPress={() => setPage("paste")} />
        <Chip label="CSV" active={page === "csv"} onPress={() => setPage("csv")} />
        <Chip label="Receipt" active={page === "receipt"} onPress={() => setPage("receipt")} />
        <Chip label="Cash" active={page === "cash"} onPress={() => setPage("cash")} />
      </View>
      {page === "paste" ? <PasteForm session={session} refresh={refresh} /> : null}
      {page === "csv" ? <CsvForm session={session} refresh={refresh} /> : null}
      {page === "receipt" ? <ReceiptForm session={session} refresh={refresh} /> : null}
      {page === "cash" ? <CashForm session={session} refresh={refresh} /> : null}
    </ScrollView>
  );
}

function PasteForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState("");
  return (
    <Card>
      <Text style={styles.heading}>Paste a message</Text>
      <TextInput value={text} onChangeText={setText} multiline style={[styles.input, { minHeight: 140 }]} />
      <PrimaryButton
        label="Parse on this device"
        disabled={text.trim().length === 0}
        onPress={async () => {
          const outcome = session.ingestPasted(text);
          setResult(outcomeSummary(outcome));
          if (outcome.kind === "confirmed" || outcome.kind === "needsReview") setText("");
          await session.persist();
          refresh();
        }}
      />
      {result ? <Text style={styles.body}>{result}</Text> : null}
      <Text style={styles.caption}>
        This does not read your SMS inbox or other apps' notifications. Capture accepts text you paste or that a Shortcut is given.
      </Text>
    </Card>
  );
}

function CsvForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [csv, setCsv] = useState("");
  const [included, setIncluded] = useState<Set<number>>(new Set());
  const [message, setMessage] = useState("");
  const preview = csv ? previewCSV(csv, null, session.pipeline) : null;
  return (
    <Card>
      <Text style={styles.heading}>CSV statement</Text>
      <PrimaryButton
        label="Choose a CSV file"
        onPress={async () => {
          const picked = await DocumentPicker.getDocumentAsync({ type: ["text/csv", "text/plain", "text/comma-separated-values"], copyToCacheDirectory: true });
          if (picked.canceled || !picked.assets?.[0]) return;
          const asset = picked.assets[0];
          const text = asset.file ? await asset.file.text() : await readUri(asset.uri);
          setCsv(text);
          const next = previewCSV(text, null, session.pipeline);
          setIncluded(new Set(readyRowNumbers(next)));
          setMessage("");
        }}
      />
      <Text style={styles.caption}>PDF and Excel are not parsed here. Export a CSV. The file stays on this device.</Text>
      {preview?.fileIssues.map((issue) => (
        <Text key={issue} style={styles.warning}>
          {issue}
        </Text>
      ))}
      {preview?.rows.map((row) => {
        const disabled = row.duplicateOf != null || row.statementRow == null;
        const on = included.has(row.rowNumber);
        return (
          <Pressable
            key={row.rowNumber}
            disabled={disabled}
            onPress={() => {
              const next = new Set(included);
              if (on) next.delete(row.rowNumber);
              else next.add(row.rowNumber);
              setIncluded(next);
            }}
            style={styles.listRow}
          >
            <Text style={styles.body}>
              {on ? "☑" : "☐"} {row.suggestedMerchant ?? `Row ${row.rowNumber}`}
            </Text>
            <Text style={styles.caption}>{row.needsConfirmation ? "Needs confirmation" : row.duplicateOf ? "Duplicate" : "Ready"}</Text>
          </Pressable>
        );
      })}
      {preview?.mapping ? (
        <PrimaryButton
          label="Save selected rows"
          onPress={async () => {
            const outcomes = commitCSV(csv, preview.mapping!, included, session.pipeline);
            await session.persist();
            refresh();
            setMessage(`Saved ${outcomes.filter((item) => item.kind === "confirmed").length} row(s). Unselected uncertain rows were left out.`);
          }}
        />
      ) : null}
      {message ? <Text style={styles.body}>{message}</Text> : null}
    </Card>
  );
}

function ReceiptForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [lines, setLines] = useState("");
  const [message, setMessage] = useState("");
  const extraction = lines.trim() ? receiptExtraction(lines.split(/\r?\n/)) : null;
  return (
    <Card>
      <Text style={styles.heading}>Receipt</Text>
      <Text style={styles.caption}>
        Camera scanning is not available in this Windows/web build. Paste receipt lines. The picture is not stored. Amount, merchant,
        and date are extracted, then you confirm them.
      </Text>
      <TextInput value={lines} onChangeText={setLines} multiline style={[styles.input, { minHeight: 120 }]} />
      {extraction ? (
        <>
          <Text style={styles.body}>{extraction.merchant ?? "Unknown merchant"}</Text>
          <Text style={styles.body}>{extraction.amountPaise != null ? displayPaise(extraction.amountPaise) : "No amount"}</Text>
          <PrimaryButton
            label="Save for review"
            onPress={async () => {
              const outcome = session.importReceipt(extraction);
              setMessage(outcomeSummary(outcome));
              await session.persist();
              refresh();
            }}
          />
        </>
      ) : null}
      {message ? <Text style={styles.body}>{message}</Text> : null}
    </Card>
  );
}

function CashForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [amount, setAmount] = useState("");
  const [merchant, setMerchant] = useState("");
  const [message, setMessage] = useState("");
  return (
    <Card>
      <Text style={styles.heading}>Manual cash</Text>
      <Text style={styles.caption}>Cash is never auto-detected. Enter rupees and paise, for example 120.50.</Text>
      <TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" style={styles.input} placeholder="Amount" />
      <TextInput value={merchant} onChangeText={setMerchant} style={styles.input} placeholder="Merchant" />
      <PrimaryButton
        label="Save cash expense"
        onPress={async () => {
          const paise = parsePaise(amount);
          if (paise == null || paise <= 0) {
            setMessage("Enter an amount greater than zero.");
            return;
          }
          const outcome = session.addCash({
            amountPaise: paise,
            currencyCode: "INR",
            merchant: merchant.trim() || "Cash",
            categoryID: CategoryID.food,
            transactionType: "Expense",
            transactionDate: nowIso(),
            notes: null,
          });
          setMessage(outcomeSummary(outcome));
          await session.persist();
          refresh();
        }}
      />
      {message ? <Text style={styles.body}>{message}</Text> : null}
    </Card>
  );
}

function PlanScreen({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [page, setPage] = useState<PlanPage>("overview");
  const transactions = session.repository.all();
  const month = yearMonthContaining(nowIso());
  const figures = summarizeMonth(transactions, month);
  const forecast = projectCashFlow([figures], 2, addMonths(month, 1) ?? month);
  const totals = categoryTotals(transactions, month);
  const points = cashFlowPoints(transactions, [month]);
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.title}>Planner</Text>
      <View style={styles.rowWrap}>
        <Chip label="Overview" active={page === "overview"} onPress={() => setPage("overview")} />
        <Chip label="Budget" active={page === "budget"} onPress={() => setPage("budget")} />
        <Chip label="Goals" active={page === "goals"} onPress={() => setPage("goals")} />
        <Chip label="Investments" active={page === "investments"} onPress={() => setPage("investments")} />
        <Chip label="Reports" active={page === "reports"} onPress={() => setPage("reports")} />
      </View>
      {page === "overview" ? (
        <>
          <Text style={styles.caption}>{forecast.methodology}</Text>
          <Card>
            <Text style={styles.heading}>Monthly cash flow</Text>
            {points.map((point) => (
              <Text key={yearMonthLabel(point.month)} style={styles.body}>
                {yearMonthLabel(point.month)}: income {displayPaise(point.incomePaise)}, spending {displayPaise(point.expensePaise)}
              </Text>
            ))}
          </Card>
          <Card>
            <Text style={styles.heading}>Spending by category</Text>
            {totals.length === 0 ? <Text style={styles.caption}>No confirmed spending in this month.</Text> : null}
            {totals.map((item) => (
              <Text key={item.categoryID} style={styles.body}>
                {item.name}: {displayPaise(item.paise)}
              </Text>
            ))}
            <Text style={styles.caption}>Stored amounts stay integer paise.</Text>
          </Card>
        </>
      ) : null}
      {page === "budget" ? <BudgetForm session={session} refresh={refresh} /> : null}
      {page === "goals" ? <GoalsForm session={session} refresh={refresh} /> : null}
      {page === "investments" ? (
        <Card>
          {transactions.filter((txn) => affectsTotals(txn) && txn.flags.countsAsInvestment).length === 0 ? (
            <Text style={styles.caption}>SIP and investment debits are listed here and kept out of everyday spending. Returns are not estimated.</Text>
          ) : null}
          {transactions
            .filter((txn) => affectsTotals(txn) && txn.flags.countsAsInvestment)
            .map((transaction) => (
              <TxnRow key={transaction.id} transaction={transaction} />
            ))}
        </Card>
      ) : null}
      {page === "reports" ? (
        <Card>
          {transactions.filter(affectsTotals).length === 0 ? <Text style={styles.caption}>Reports use confirmed local transactions only.</Text> : null}
          <Text style={styles.body}>Income {displayPaise(figures.incomePaise)}</Text>
          <Text style={styles.body}>Spending {displayPaise(figures.consumptionExpensePaise)}</Text>
          <Text style={styles.body}>Invested {displayPaise(figures.investmentContributionPaise)}</Text>
          <Text style={styles.body}>Net {displayPaise(figures.netCashFlowPaise)}</Text>
          <Text style={styles.body}>
            Savings rate {figures.savingsRateMilli == null ? "—" : `${Math.trunc(figures.savingsRateMilli / 10)}.${Math.abs(figures.savingsRateMilli % 10)}%`}
          </Text>
          <Text style={styles.caption}>Savings rate is (income − consumption) / income. It is blank when income is not positive.</Text>
        </Card>
      ) : null}
    </ScrollView>
  );
}

function BudgetForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const month = yearMonthContaining(nowIso());
  const stored = session.state.budgets.find((item) => item.month.year === month.year && item.month.month === month.month);
  const [overall, setOverall] = useState(stored?.overallLimitPaise != null ? String(Math.trunc(stored.overallLimitPaise / 100)) : "");
  const [food, setFood] = useState(
    stored?.categories.find((item) => item.categoryID === CategoryID.food)
      ? String(Math.trunc((stored?.categories.find((item) => item.categoryID === CategoryID.food)?.limitPaise ?? 0) / 100))
      : "",
  );
  const overallPaise = overall.trim() ? parsePaise(overall) : null;
  const foodPaise = food.trim() ? parsePaise(food) : null;
  const budget = {
    month,
    currencyCode: "INR",
    overallLimitPaise: overallPaise != null && overallPaise > 0 ? overallPaise : null,
    categories: foodPaise != null && foodPaise > 0 ? [{ categoryID: CategoryID.food, limitPaise: foodPaise }] : [],
  };
  const progress = budgetProgress(session.repository.all(), budget);
  return (
    <Card>
      <Text style={styles.label}>Overall budget, whole rupees</Text>
      <TextInput value={overall} onChangeText={setOverall} keyboardType="number-pad" style={styles.input} />
      <Text style={styles.label}>Food budget, whole rupees</Text>
      <TextInput value={food} onChangeText={setFood} keyboardType="number-pad" style={styles.input} />
      <PrimaryButton
        label="Save budget"
        onPress={async () => {
          session.state.budgets = session.state.budgets.filter((item) => !(item.month.year === month.year && item.month.month === month.month));
          if (budget.overallLimitPaise != null || budget.categories.length > 0) session.state.budgets.push(budget);
          await session.persist();
          refresh();
        }}
      />
      {progress.map((item) => (
        <View key={item.categoryID ?? "overall"} style={{ marginTop: 8 }}>
          <Text style={styles.heading}>{item.name}</Text>
          <Text style={styles.caption}>
            {displayPaise(item.spentPaise)} of {displayPaise(item.limitPaise)} · {item.warning ?? "Within budget"}
          </Text>
        </View>
      ))}
      <Text style={styles.caption}>Amounts stay on this device. Leave a field blank to keep that limit unset.</Text>
    </Card>
  );
}

function GoalsForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  return (
    <Card>
      <Text style={styles.heading}>New goal</Text>
      <TextInput value={name} onChangeText={setName} style={styles.input} placeholder="Name" />
      <TextInput value={target} onChangeText={setTarget} keyboardType="number-pad" style={styles.input} placeholder="Target, whole rupees" />
      <PrimaryButton
        label="Add goal"
        onPress={async () => {
          const targetPaise = parsePaise(target);
          if (targetPaise == null || targetPaise <= 0) return;
          session.state.goals.push({
            id: newGoalId(),
            kind: "Custom",
            name: name.trim() || "Goal",
            targetPaise,
            currentSavedPaise: 0,
            targetDate: null,
            monthlyContributionPaise: 0,
          });
          setName("");
          setTarget("");
          await session.persist();
          refresh();
        }}
      />
      {session.state.goals.length === 0 ? (
        <Text style={styles.caption}>Emergency fund, car, home, vacation, education, retirement, or a custom target. Progress uses the amounts you enter.</Text>
      ) : null}
      {session.state.goals.map((goal) => {
        const progress = goalProgress(goal, nowIso());
        return (
          <View key={goal.id} style={{ marginTop: 8 }}>
            <Text style={styles.heading}>{goal.name}</Text>
            <Text style={styles.caption}>
              {displayPaise(goal.currentSavedPaise)} saved of {displayPaise(goal.targetPaise)}
            </Text>
            {progress.suggestedMonthlyContributionPaise != null ? (
              <Text style={styles.caption}>Estimated monthly set-aside {displayPaise(progress.suggestedMonthlyContributionPaise)}. This is not an investment return.</Text>
            ) : null}
          </View>
        );
      })}
    </Card>
  );
}

function SettingsScreen({
  session,
  refresh,
  onLock,
}: {
  session: LedgerSession;
  refresh: () => void;
  onLock: () => void;
}) {
  const [backupOpen, setBackupOpen] = useState(false);
  if (backupOpen) return <BackupScreen session={session} refresh={refresh} onBack={() => setBackupOpen(false)} />;
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.title}>Settings</Text>
      <Card>
        <View style={styles.switchRow}>
          <Text style={styles.body}>Show sample data</Text>
          <Switch
            value={session.state.settings.demoModeEnabled}
            onValueChange={async (enabled) => {
              session.setDemoMode(enabled);
              await session.persist();
              refresh();
            }}
          />
        </View>
        <Text style={styles.caption}>Sample rows are synthetic and load only while this is on. The default is off.</Text>
      </Card>
      <Card>
        <View style={styles.switchRow}>
          <Text style={styles.body}>Biometric lock</Text>
          <Switch
            value={session.state.settings.faceIDLockEnabled}
            onValueChange={async (enabled) => {
              if (enabled) {
                try {
                  const hardware = await LocalAuthentication.hasHardwareAsync();
                  const enrolled = await LocalAuthentication.isEnrolledAsync();
                  if (!hardware || !enrolled) {
                    Alert.alert("Biometrics unavailable", "This platform cannot check Face ID or a device passcode. The lock was left off.");
                    return;
                  }
                  const result = await LocalAuthentication.authenticateAsync({ promptMessage: "Unlock your on-device finance records." });
                  if (!result.success) return;
                } catch {
                  Alert.alert("Biometrics unavailable", "This platform cannot check Face ID or a device passcode. The lock was left off.");
                  return;
                }
              }
              session.state.settings.faceIDLockEnabled = enabled;
              await session.persist();
              refresh();
              if (enabled) onLock();
            }}
          />
        </View>
        <View style={styles.switchRow}>
          <Text style={styles.body}>Monthly review reminder</Text>
          <Switch
            value={session.state.settings.remindersEnabled}
            onValueChange={async (enabled) => {
              if (enabled) {
                try {
                  const permission = await Notifications.requestPermissionsAsync();
                  if (!permission.granted) {
                    session.state.settings.remindersEnabled = false;
                    await session.persist();
                    refresh();
                    return;
                  }
                  await Notifications.scheduleNotificationAsync({
                    content: {
                      title: "Review this month",
                      body: "A local reminder to check unconfirmed transactions. Nothing is sent off this device.",
                    },
                    trigger: { type: Notifications.SchedulableTriggerInputTypes.MONTHLY, day: 1, hour: 9, minute: 0 },
                  });
                  session.state.settings.remindersEnabled = true;
                } catch {
                  session.state.settings.remindersEnabled = false;
                  Alert.alert("Reminders unavailable", "Local notifications are not available on this platform.");
                }
              } else {
                try {
                  await Notifications.cancelAllScheduledNotificationsAsync();
                } catch {
                  // Honest degrade when the platform has no notification scheduler.
                }
                session.state.settings.remindersEnabled = false;
              }
              await session.persist();
              refresh();
            }}
          />
        </View>
        <Text style={styles.caption}>Currency is INR. Reminders are scheduled only after you allow notifications.</Text>
        <Text style={styles.caption}>A biometric lock gates the screen. The backup password is separate and is never stored.</Text>
        {session.lastSaveError ? <Text style={styles.warning}>{session.lastSaveError}</Text> : null}
      </Card>
      <PrimaryButton label="Encrypted backup and restore" onPress={() => setBackupOpen(true)} />
      <Card>
        <Text style={styles.caption}>One person, this device. No registration, analytics, ads, or remote database. Email sync is not implemented.</Text>
      </Card>
    </ScrollView>
  );
}

function BackupScreen({ session, refresh, onBack }: { session: LedgerSession; refresh: () => void; onBack: () => void }) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<Uint8Array | null>(null);
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <PrimaryButton label="Back to settings" onPress={onBack} />
      <Text style={styles.title}>Backup</Text>
      <Card>
        <Text style={styles.heading}>Encrypted backup</Text>
        <TextInput value={password} onChangeText={setPassword} secureTextEntry style={styles.input} placeholder="Backup password" />
        <TextInput value={confirmation} onChangeText={setConfirmation} secureTextEntry style={styles.input} placeholder="Repeat password" />
        <Text style={styles.caption}>The password is not stored. AES-GCM protects the file. The app does not upload it.</Text>
        <PrimaryButton
          label="Create backup"
          disabled={password.length < 12}
          onPress={async () => {
            if (password !== confirmation) {
              setMessage("The two passwords do not match. Nothing was written.");
              return;
            }
            try {
              const archive = await session.exportEncrypted(password);
              await saveBackupFile(archive);
              setPassword("");
              setConfirmation("");
              setMessage("The encrypted backup was saved or handed to the share sheet. Choose a local folder if you want it to stay on this device.");
            } catch (error) {
              setMessage(error instanceof Error ? error.message : "The backup was not saved.");
            }
          }}
        />
      </Card>
      <Card>
        <Text style={styles.heading}>Restore</Text>
        <PrimaryButton
          label="Choose backup file"
          onPress={async () => {
            const picked = await DocumentPicker.getDocumentAsync({ type: ["application/json", "application/octet-stream", "*/*"], copyToCacheDirectory: true });
            if (picked.canceled || !picked.assets?.[0]) return;
            const asset = picked.assets[0];
            const text = asset.file ? await asset.file.text() : await readUri(asset.uri);
            setPending(utf8Bytes(text));
            setPreview(null);
            setMessage("Enter the password, then preview. Existing records stay as they are unless you confirm a replace.");
          }}
        />
        {pending ? (
          <PrimaryButton
            label="Preview with this password"
            disabled={password.length < 12}
            onPress={async () => {
              try {
                const next = await session.inspectBackup(pending, password);
                setPreview(next);
                setMessage("Check the preview. Existing records stay as they are unless you confirm a replace.");
              } catch (error) {
                setPreview(null);
                setMessage(error instanceof Error ? error.message : "The backup could not be opened.");
              }
            }}
          />
        ) : null}
        {preview ? (
          <>
            <Text style={styles.body}>Transactions in file: {preview.incomingTransactions}</Text>
            <Text style={styles.body}>Already here: {preview.duplicateTransactions}</Text>
            <Text style={styles.body}>New transactions: {preview.transactionsToAdd}</Text>
            <Text style={styles.body}>New goals: {preview.goalsToAdd}</Text>
            <Text style={styles.body}>New budgets: {preview.budgetsToAdd}</Text>
            {preview.missingLinksIfAdded > 0 ? (
              <Text style={styles.warning}>{preview.missingLinksIfAdded} link(s) would still point at a missing transaction if you add only new records.</Text>
            ) : null}
            <PrimaryButton
              label="Add records that are not already here"
              onPress={async () => {
                if (!pending) return;
                try {
                  await session.restore(pending, password, false);
                  setPassword("");
                  setConfirmation("");
                  setPending(null);
                  setPreview(null);
                  setMessage("New records were added. Existing records were left as they were.");
                  refresh();
                } catch (error) {
                  setMessage(error instanceof Error ? error.message : "Restore failed.");
                }
              }}
            />
            <PrimaryButton
              label="Replace data on this device"
              onPress={() => {
                const run = async () => {
                  if (!pending) return;
                  try {
                    await session.restore(pending, password, true);
                    setPassword("");
                    setConfirmation("");
                    setPending(null);
                    setPreview(null);
                    setMessage("This device's ledger was replaced with the backup.");
                    refresh();
                  } catch (error) {
                    setMessage(error instanceof Error ? error.message : "Replace failed.");
                  }
                };
                if (Platform.OS === "web") {
                  if (typeof window !== "undefined" && window.confirm("Replace transactions, budgets, goals, and settings on this device? There is no cloud copy to undo that.")) {
                    void run();
                  }
                } else {
                  Alert.alert("Replace data on this device?", "Transactions, budgets, goals, and settings will be replaced by the backup. There is no cloud copy to undo that.", [
                    { text: "Cancel", style: "cancel" },
                    { text: "Replace", style: "destructive", onPress: () => void run() },
                  ]);
                }
              }}
            />
          </>
        ) : null}
      </Card>
      {message ? <Text style={styles.body}>{message}</Text> : null}
    </ScrollView>
  );
}

async function readUri(uri: string): Promise<string> {
  if (uri.startsWith("data:")) {
    const comma = uri.indexOf(",");
    return decodeURIComponent(uri.slice(comma + 1));
  }
  try {
    return await new File(uri).text();
  } catch {
    const response = await fetch(uri);
    return response.text();
  }
}

async function saveBackupFile(archive: Uint8Array): Promise<void> {
  const text = utf8Text(archive);
  if (Platform.OS === "web" && typeof document !== "undefined") {
    const blob = new Blob([text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "MyMoneyTracker-backup.llbackup";
    link.click();
    URL.revokeObjectURL(url);
    return;
  }
  const file = new File(Paths.cache, "MyMoneyTracker-backup.llbackup");
  await file.write(text);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri);
  }
}

function Summary({ title, paise, caption }: { title: string; paise: number | null; caption: string }) {
  return (
    <Card>
      <Text style={styles.caption}>{title}</Text>
      <Text style={styles.heading}>{paise == null ? "—" : displayPaise(paise)}</Text>
      <Text style={styles.caption}>{caption}</Text>
    </Card>
  );
}

function TxnRow({ transaction }: { transaction: Transaction }) {
  return (
    <View style={styles.txn}>
      <View style={{ flex: 1 }}>
        <Text style={styles.heading}>{transaction.merchant}</Text>
        <Text style={styles.caption}>
          {transaction.transactionType} · {transaction.paymentMethod} · {formatIndiaDate(transaction.transactionDate)}
        </Text>
        {transaction.reviewStatus === "pendingReview" ? <Text style={styles.warning}>Needs review</Text> : null}
      </View>
      <Text style={styles.body}>{displayPaise(transaction.amountPaise, transaction.currencyCode)}</Text>
    </View>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

function PrimaryButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.button, disabled ? styles.buttonDisabled : null]}>
      <Text style={styles.buttonLabel}>{label}</Text>
    </Pressable>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, active ? styles.chipActive : null]}>
      <Text style={[styles.chipLabel, active ? styles.chipLabelActive : null]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.background },
  pad: { padding: 16, gap: 12, paddingBottom: 32 },
  title: { fontSize: 28, fontWeight: "700", color: theme.ink },
  heading: { fontSize: 16, fontWeight: "600", color: theme.ink },
  body: { fontSize: 15, color: theme.ink },
  caption: { fontSize: 13, color: theme.muted },
  warning: { fontSize: 13, color: theme.warning },
  label: { fontSize: 13, color: theme.muted, marginTop: 8 },
  input: {
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.card,
    borderRadius: 10,
    padding: 10,
    color: theme.ink,
  },
  card: { backgroundColor: theme.card, borderRadius: 16, padding: 14, gap: 6 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  button: { backgroundColor: theme.accent, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 14, alignItems: "center", marginTop: 8 },
  buttonDisabled: { opacity: 0.5 },
  buttonLabel: { color: "#fff", fontWeight: "600" },
  tabs: { flexDirection: "row", borderTopWidth: 1, borderTopColor: theme.border, backgroundColor: theme.card },
  tab: { flex: 1, paddingVertical: 12, alignItems: "center" },
  tabLabel: { color: theme.muted, fontSize: 13 },
  tabActive: { color: theme.accent, fontWeight: "700" },
  switchRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  rowWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderColor: theme.border, borderRadius: 16, paddingVertical: 6, paddingHorizontal: 10, backgroundColor: theme.card },
  chipActive: { backgroundColor: theme.accent, borderColor: theme.accent },
  chipLabel: { color: theme.ink },
  chipLabelActive: { color: "#fff" },
  listRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: theme.border },
  txn: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
});
