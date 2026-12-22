import { StatusBar } from "expo-status-bar";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as LocalAuthentication from "expo-local-authentication";
import * as Notifications from "expo-notifications";
import * as Sharing from "expo-sharing";
import React, { useEffect, useState } from "react";
import {
  Alert,
  Linking,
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
import { parseBankDate } from "./src/core/dateParser";
import { bankMessage, parseMessage } from "./src/core/parser";
import { receiptExtraction } from "./src/core/receipt";
import {
  affectsTotals,
  outcomeSummary,
  type CategoryGroup,
  type PaymentMethod,
  type RecurrenceFrequency,
  type RestorePreview,
  type Transaction,
  type TransactionType,
} from "./src/core/types";
import { commitCSV, exportTransactionsCSV, previewCSV, readyRowNumbers } from "./src/data/csv";
import { utf8Bytes, utf8Text } from "./src/data/bytes";
import { CategoryGlyph, DonutChart, GlassCard, MiniBars, ProgressTrack, ScreenBackground, TabGlyph } from "./src/client/glass";
import { captureTextFromUrl } from "./src/client/incomingCapture";
import { LedgerSession, newGoalId } from "./src/client/session";
import { colorForCategory, theme } from "./src/client/theme";

type Tab = "home" | "activity" | "capture" | "plan" | "settings";
type PlanPage = "overview" | "budget" | "goals" | "investments" | "reports";
type CapturePage = "manual" | "paste" | "csv" | "receipt" | "recurring";
type ActivityFilter = "all" | "review" | "confirmed" | TransactionType;
const PAYMENT_METHODS: PaymentMethod[] = ["UPI", "Debit Card", "Credit Card", "Net Banking", "Cash", "Wallet", "Bank Transfer", "Investment", "Other"];
const ENTRY_TYPES: TransactionType[] = ["Expense", "Income", "Transfer", "Investment", "Refund"];
const RECURRENCE: RecurrenceFrequency[] = ["weekly", "monthly", "quarterly", "yearly"];

export default function App() {
  const [session, setSession] = useState<LedgerSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [tick, setTick] = useState(0);
  const [pendingCaptures, setPendingCaptures] = useState<string[]>([]);

  useEffect(() => {
    LedgerSession.open()
      .then((opened) => {
        setSession(opened);
        setUnlocked(!opened.state.settings.faceIDLockEnabled);
      })
      .catch(() => setError("The on-device store could not be opened. Nothing was sent to a server."));
  }, []);

  useEffect(() => {
    const enqueue = (url: string | null | undefined) => {
      const text = captureTextFromUrl(url);
      if (!text) return;
      setPendingCaptures((current) => (current.includes(text) ? current : [...current, text]));
    };
    void Linking.getInitialURL().then(enqueue);
    const subscription = Linking.addEventListener("url", ({ url }) => enqueue(url));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!session || pendingCaptures.length === 0) return;
    if (session.state.settings.faceIDLockEnabled && !unlocked) return;
    if (!session.state.settings.onboardingComplete) return;
    const batch = pendingCaptures;
    setPendingCaptures([]);
    void (async () => {
      for (const text of batch) session.ingestPasted(text, "shortcut");
      await session.persist();
      setTick((value) => value + 1);
    })();
  }, [session, unlocked, pendingCaptures]);

  const refresh = () => setTick((value) => value + 1);

  if (error) {
    return (
      <ScreenBackground>
        <SafeAreaView style={styles.screen}>
          <Text style={styles.title}>Local store unavailable</Text>
          <Text style={styles.body}>{error}</Text>
        </SafeAreaView>
      </ScreenBackground>
    );
  }
  if (!session) {
    return (
      <ScreenBackground>
        <SafeAreaView style={styles.screen}>
          <Text style={styles.body}>Opening the local store</Text>
        </SafeAreaView>
      </ScreenBackground>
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
    <ScreenBackground>
      <SafeAreaView style={styles.screen}>
        <Text style={styles.title}>MyMoneyTracker is locked</Text>
        <Text style={styles.body}>{message}</Text>
        <PrimaryButton label="Unlock" onPress={() => void unlock()} />
      </SafeAreaView>
    </ScreenBackground>
  );
}

function Onboarding({ session, onDone }: { session: LedgerSession; onDone: () => Promise<void> }) {
  const [last4, setLast4] = useState("");
  const [upi, setUpi] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  return (
    <ScreenBackground>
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
    </ScreenBackground>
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
  const pendingCount = session.repository.all().filter((txn) => txn.reviewStatus === "pendingReview").length;
  void tick;
  return (
    <ScreenBackground>
      <SafeAreaView style={styles.screen}>
        <StatusBar style="dark" />
        <View style={{ flex: 1 }}>
          {tab === "home" ? <HomeScreen session={session} tick={tick} onOpenTab={setTab} /> : null}
          {tab === "activity" ? <ActivityScreen session={session} refresh={refresh} /> : null}
          {tab === "capture" ? <CaptureScreen session={session} refresh={refresh} onOpenTab={setTab} /> : null}
          {tab === "plan" ? <PlanScreen session={session} refresh={refresh} /> : null}
          {tab === "settings" ? <SettingsScreen session={session} refresh={refresh} onLock={onLock} /> : null}
        </View>
        <View style={styles.tabDock}>
          <GlassCard compact style={styles.tabGlass}>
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
                <Pressable
                  key={id}
                  onPress={() => setTab(id)}
                  style={({ pressed }) => [styles.tab, tab === id ? styles.tabSelected : null, pressed ? styles.pressed : null]}
                >
                  <TabGlyph name={id} active={tab === id} />
                  <Text style={[styles.tabLabel, tab === id ? styles.tabActive : null]}>{label}</Text>
                  {id === "activity" && pendingCount > 0 ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeLabel}>{pendingCount}</Text>
                    </View>
                  ) : null}
                </Pressable>
              ))}
            </View>
          </GlassCard>
        </View>
      </SafeAreaView>
    </ScreenBackground>
  );
}

function HomeScreen({
  session,
  tick,
  onOpenTab,
}: {
  session: LedgerSession;
  tick: number;
  onOpenTab: (tab: Tab) => void;
}) {
  const [monthOffset, setMonthOffset] = useState(0);
  const transactions = session.repository.all();
  const month = addMonths(yearMonthContaining(nowIso()), monthOffset) ?? yearMonthContaining(nowIso());
  const figures = summarizeMonth(transactions, month);
  const pending = transactions.filter((txn) => txn.reviewStatus === "pendingReview");
  const recent = transactions
    .filter((txn) => txn.reviewStatus === "confirmed")
    .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate))
    .slice(0, 4);
  const insights = generateInsights({
    current: figures,
    previous: null,
    budgetProgress: [],
    subscriptions: [],
    emergency: null,
    transactionsInMonth: transactions,
  });
  const historyMonths = [5, 4, 3, 2, 1, 0].flatMap((back) => {
    const item = addMonths(month, -back);
    return item ? [item] : [];
  });
  const history = cashFlowPoints(transactions, historyMonths);
  const savedPaise = figures.incomePaise - figures.consumptionExpensePaise;
  const monthBudget = session.state.budgets.find((item) => item.month.year === month.year && item.month.month === month.month);
  const remainingBudgetPaise =
    monthBudget?.overallLimitPaise != null ? monthBudget.overallLimitPaise - figures.consumptionExpensePaise : null;
  const totals = categoryTotals(transactions, month);
  const subscriptions = detectSubscriptions(transactions).slice(0, 2);
  void tick;
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.kicker}>THIS MONTH</Text>
      <Text style={styles.title}>Overview</Text>
      <View style={styles.monthBar}>
        <Pressable onPress={() => setMonthOffset((value) => value - 1)} style={({ pressed }) => [styles.monthButton, pressed ? styles.pressed : null]}>
          <Text style={styles.monthButtonLabel}>Previous</Text>
        </Pressable>
        <Text style={styles.heading}>{yearMonthLabel(month)}</Text>
        <Pressable
          onPress={() => setMonthOffset((value) => Math.min(0, value + 1))}
          disabled={monthOffset >= 0}
          style={({ pressed }) => [styles.monthButton, monthOffset >= 0 ? styles.buttonDisabled : null, pressed ? styles.pressed : null]}
        >
          <Text style={styles.monthButtonLabel}>Next</Text>
        </Pressable>
      </View>
      {pending.length > 0 ? (
        <Pressable onPress={() => onOpenTab("activity")} style={({ pressed }) => [styles.banner, pressed ? styles.pressed : null]}>
          <Text style={styles.heading}>{pending.length} waiting for review</Text>
          <Text style={styles.caption}>Open Activity to confirm a category or leave the row pending.</Text>
        </Pressable>
      ) : null}
      {transactions.filter(affectsTotals).length === 0 ? (
        <Card>
          <Text style={styles.heading}>No confirmed transactions</Text>
          <Text style={styles.caption}>Add an expense or income, paste a message, or import a CSV. Demo numbers stay off until you enable them in Settings.</Text>
          <PrimaryButton label="Capture a transaction" onPress={() => onOpenTab("capture")} />
        </Card>
      ) : null}
      {subscriptions.length > 0 ? (
        <>
          <Text style={styles.kicker}>UPCOMING</Text>
          <View style={styles.grid}>
            {subscriptions.map((item) => (
              <GlassCard key={item.merchantKey} style={styles.summaryCard}>
                <Text style={styles.heading}>{displayPaise(item.typicalAmountPaise)}</Text>
                <Text style={styles.caption}>{item.name}</Text>
                <Text style={styles.caption}>{item.nextEstimatedDate ? `Estimate · ${formatIndiaDate(item.nextEstimatedDate)}` : "Estimate"}</Text>
              </GlassCard>
            ))}
          </View>
        </>
      ) : null}
      <View style={styles.grid}>
        <GlassCard style={styles.summaryCard} onPress={() => onOpenTab("plan")}>
          <Text style={styles.caption}>Total income</Text>
          <Text style={styles.metric}>{displayPaise(figures.incomePaise)}</Text>
          <MiniBars values={history.map((point) => point.incomePaise)} color={theme.income} />
        </GlassCard>
        <GlassCard style={styles.summaryCard} onPress={() => onOpenTab("plan")}>
          <Text style={styles.caption}>Saved this month</Text>
          <Text style={styles.metric}>{displayPaise(savedPaise)}</Text>
          <MiniBars values={history.map((point) => point.incomePaise - point.expensePaise)} color={theme.savings} />
        </GlassCard>
      </View>
      <GlassCard>
        <View style={styles.splitRow}>
          <Pressable onPress={() => onOpenTab("activity")} style={{ flex: 1 }}>
            <Text style={styles.caption}>Total spent</Text>
            <Text style={styles.metric}>{displayPaise(figures.consumptionExpensePaise)}</Text>
          </Pressable>
          <Pressable onPress={() => onOpenTab("plan")} style={{ flex: 1 }}>
            <Text style={styles.caption}>{remainingBudgetPaise == null ? "Invested" : "Remaining budget"}</Text>
            <Text style={styles.metric}>
              {remainingBudgetPaise == null ? displayPaise(figures.investmentContributionPaise) : displayPaise(remainingBudgetPaise)}
            </Text>
          </Pressable>
        </View>
        <ProgressTrack
          milli={
            monthBudget?.overallLimitPaise
              ? Math.trunc((figures.consumptionExpensePaise * 1000) / monthBudget.overallLimitPaise)
              : figures.incomePaise > 0
                ? Math.trunc((figures.consumptionExpensePaise * 1000) / figures.incomePaise)
                : 0
          }
          color={theme.spent}
        />
      </GlassCard>
      {totals.length > 0 ? (
        <GlassCard>
          {totals.map((item) => {
            const share = figures.consumptionExpensePaise > 0 ? Math.trunc((item.paise * 1000) / figures.consumptionExpensePaise) : 0;
            return (
              <View key={item.categoryID} style={styles.categorySpendRow}>
                <Text style={styles.body}>{displayPaise(item.paise)}</Text>
                <View style={{ flex: 1 }}>
                  <ProgressTrack milli={share} color={colorForCategory(item.categoryID)} />
                </View>
                <CategoryGlyph categoryID={item.categoryID} size={32} />
                <Text style={styles.caption}>{item.name}</Text>
              </View>
            );
          })}
        </GlassCard>
      ) : null}
      <Summary title="Available balance" paise={figures.availableBalancePaise} caption="Shown only when a balance you trust is supplied" />
      {recent.length > 0 ? (
        <Card>
          <Text style={styles.heading}>Recent</Text>
          {recent.map((transaction) => (
            <TxnRow key={transaction.id} transaction={transaction} session={session} />
          ))}
          <PrimaryButton label="See all activity" onPress={() => onOpenTab("activity")} />
        </Card>
      ) : null}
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
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [exportMessage, setExportMessage] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editMerchant, setEditMerchant] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editType, setEditType] = useState<TransactionType>("Expense");
  const [editMethod, setEditMethod] = useState<PaymentMethod>("UPI");
  const [editCategory, setEditCategory] = useState("");
  const [editMessage, setEditMessage] = useState("");
  const needle = query.trim().toLowerCase();
  const rows = session.repository
    .all()
    .filter((txn) => {
      if (filter === "review" && txn.reviewStatus !== "pendingReview") return false;
      if (filter === "confirmed" && txn.reviewStatus !== "confirmed") return false;
      if (filter !== "all" && filter !== "review" && filter !== "confirmed" && txn.transactionType !== filter) return false;
      if (!needle) return true;
      return `${txn.merchant} ${txn.transactionType} ${txn.paymentMethod} ${txn.notes ?? ""}`.toLowerCase().includes(needle);
    })
    .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
  const categories = session.state.categories.length > 0 ? session.state.categories : [];
  const openEditor = (transaction: Transaction) => {
    setOpenId(transaction.id);
    setEditAmount((transaction.amountPaise / 100).toFixed(2).replace(/\.00$/, ""));
    setEditMerchant(transaction.merchant);
    setEditDate(formatIndiaDate(transaction.transactionDate));
    setEditNotes(transaction.notes ?? "");
    setEditType(transaction.transactionType);
    setEditMethod(transaction.paymentMethod);
    setEditCategory(transaction.categoryID);
    setEditMessage("");
  };
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.title}>Transactions</Text>
      <TextInput value={query} onChangeText={setQuery} placeholder="Search merchant, type, method, or notes" style={styles.input} />
      <View style={styles.rowWrap}>
        <Chip label="All" active={filter === "all"} onPress={() => setFilter("all")} />
        <Chip label="Needs review" active={filter === "review"} onPress={() => setFilter("review")} />
        <Chip label="Confirmed" active={filter === "confirmed"} onPress={() => setFilter("confirmed")} />
        {ENTRY_TYPES.map((type) => (
          <Chip key={type} label={type} active={filter === type} onPress={() => setFilter(type)} />
        ))}
      </View>
      <PrimaryButton
        label="Export CSV"
        onPress={async () => {
          try {
            await saveCsvFile(exportTransactionsCSV(session.repository.all()));
            setExportMessage("The CSV was saved or handed to the share sheet. Amounts are integer paise.");
          } catch {
            setExportMessage("The CSV could not be saved on this device.");
          }
        }}
      />
      {exportMessage ? <Text style={styles.caption}>{exportMessage}</Text> : null}
      {rows.length === 0 ? <Text style={styles.caption}>No transactions match this filter.</Text> : null}
      {rows.map((transaction) => {
        const open = openId === transaction.id;
        const selected = chosen[transaction.id] ?? transaction.categoryID;
        return (
          <GlassCard key={transaction.id}>
            <Pressable
              onPress={() => (open ? setOpenId(null) : openEditor(transaction))}
              style={({ pressed }) => [pressed ? styles.pressed : null]}
            >
              <TxnRow transaction={transaction} session={session} />
              <Text style={styles.caption}>{open ? "Hide details" : "Tap to edit, confirm, or delete"}</Text>
            </Pressable>
            {open ? (
              <View style={styles.detail}>
                <Text style={styles.caption}>Source: {transaction.source}</Text>
                {transaction.bankReferenceID ? <Text style={styles.caption}>Reference: {transaction.bankReferenceID}</Text> : null}
                {transaction.reviewStatus === "pendingReview" ? (
                  <>
                    <Text style={styles.label}>Choose a category, then confirm</Text>
                    <View style={styles.rowWrap}>
                      {categories.map((category) => (
                        <Chip
                          key={category.id}
                          label={category.name}
                          active={selected === category.id}
                          onPress={() => setChosen((current) => ({ ...current, [transaction.id]: category.id }))}
                        />
                      ))}
                    </View>
                    <PrimaryButton
                      label="Confirm this category"
                      onPress={async () => {
                        session.confirm(transaction.id, selected);
                        await session.persist();
                        refresh();
                      }}
                    />
                  </>
                ) : null}
                <Text style={styles.label}>Edit this entry</Text>
                <TextInput value={editAmount} onChangeText={setEditAmount} keyboardType="decimal-pad" style={styles.input} placeholder="Amount" />
                <TextInput value={editMerchant} onChangeText={setEditMerchant} style={styles.input} placeholder="Merchant or payer" />
                <TextInput value={editDate} onChangeText={setEditDate} style={styles.input} placeholder="Date DD-MM-YYYY" />
                <TextInput value={editNotes} onChangeText={setEditNotes} style={styles.input} placeholder="Notes" />
                <Text style={styles.label}>Type</Text>
                <View style={styles.rowWrap}>
                  {ENTRY_TYPES.concat(["Reversal"]).map((type) => (
                    <Chip key={type} label={type} active={editType === type} onPress={() => setEditType(type)} />
                  ))}
                </View>
                <Text style={styles.label}>Method</Text>
                <View style={styles.rowWrap}>
                  {PAYMENT_METHODS.map((method) => (
                    <Chip key={method} label={method} active={editMethod === method} onPress={() => setEditMethod(method)} />
                  ))}
                </View>
                <Text style={styles.label}>Category</Text>
                <View style={styles.rowWrap}>
                  {categories.map((category) => (
                    <Chip key={category.id} label={category.name} active={editCategory === category.id} onPress={() => setEditCategory(category.id)} />
                  ))}
                </View>
                <PrimaryButton
                  label="Save changes"
                  onPress={async () => {
                    const paise = parsePaise(editAmount);
                    const date = parseBankDate(editDate);
                    if (paise == null || paise <= 0) {
                      setEditMessage("Enter an amount greater than zero.");
                      return;
                    }
                    if (!date) {
                      setEditMessage("Enter a date as DD-MM-YYYY.");
                      return;
                    }
                    try {
                      session.updateTransaction(transaction.id, {
                        amountPaise: paise,
                        merchant: editMerchant.trim() || transaction.merchant,
                        categoryID: editCategory || transaction.categoryID,
                        transactionType: editType,
                        paymentMethod: editMethod,
                        transactionDate: date,
                        notes: editNotes.trim() ? editNotes.trim() : null,
                      });
                      await session.persist();
                      setEditMessage("Saved on this device.");
                      refresh();
                    } catch (error) {
                      setEditMessage(error instanceof Error ? error.message : "The entry could not be updated.");
                    }
                  }}
                />
                <PrimaryButton
                  label="Delete this entry"
                  onPress={() => {
                    const run = async () => {
                      session.deleteTransaction(transaction.id);
                      await session.persist();
                      setOpenId(null);
                      refresh();
                    };
                    if (Platform.OS === "web") {
                      if (typeof window !== "undefined" && window.confirm("Delete this entry from this device? There is no cloud copy.")) void run();
                    } else {
                      Alert.alert("Delete this entry?", "It will be removed from this device. There is no cloud copy.", [
                        { text: "Cancel", style: "cancel" },
                        { text: "Delete", style: "destructive", onPress: () => void run() },
                      ]);
                    }
                  }}
                />
                {editMessage ? <Text style={styles.body}>{editMessage}</Text> : null}
              </View>
            ) : null}
          </GlassCard>
        );
      })}
    </ScrollView>
  );
}

function CaptureScreen({
  session,
  refresh,
  onOpenTab,
}: {
  session: LedgerSession;
  refresh: () => void;
  onOpenTab: (tab: Tab) => void;
}) {
  const [page, setPage] = useState<CapturePage>("manual");
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.title}>Capture</Text>
      <View style={styles.rowWrap}>
        <Chip label="Entry" active={page === "manual"} onPress={() => setPage("manual")} />
        <Chip label="Paste" active={page === "paste"} onPress={() => setPage("paste")} />
        <Chip label="CSV" active={page === "csv"} onPress={() => setPage("csv")} />
        <Chip label="Receipt" active={page === "receipt"} onPress={() => setPage("receipt")} />
        <Chip label="Recurring" active={page === "recurring"} onPress={() => setPage("recurring")} />
      </View>
      {page === "manual" ? <ManualForm session={session} refresh={refresh} /> : null}
      {page === "paste" ? <PasteForm session={session} refresh={refresh} onOpenTab={onOpenTab} /> : null}
      {page === "csv" ? <CsvForm session={session} refresh={refresh} /> : null}
      {page === "receipt" ? <ReceiptForm session={session} refresh={refresh} /> : null}
      {page === "recurring" ? <RecurringForm session={session} refresh={refresh} /> : null}
    </ScrollView>
  );
}

function PasteForm({
  session,
  refresh,
  onOpenTab,
}: {
  session: LedgerSession;
  refresh: () => void;
  onOpenTab: (tab: Tab) => void;
}) {
  const [text, setText] = useState("");
  const [result, setResult] = useState("");
  const [clipMessage, setClipMessage] = useState("");
  const preview = text.trim() ? parseMessage(bankMessage(text)) : null;
  return (
    <Card>
      <Text style={styles.heading}>Paste a message</Text>
      <TextInput value={text} onChangeText={setText} multiline style={[styles.input, { minHeight: 140 }]} />
      <PrimaryButton
        label="Paste from clipboard"
        onPress={async () => {
          try {
            const clip = await Clipboard.getStringAsync();
            if (!clip.trim()) {
              setClipMessage("The clipboard is empty.");
              return;
            }
            setText(clip);
            setClipMessage("");
            setResult("");
          } catch {
            setClipMessage("Clipboard access is not available here. Paste into the box instead.");
          }
        }}
      />
      {preview ? (
        <View style={styles.preview}>
          <Text style={styles.heading}>Live preview</Text>
          <Text style={styles.body}>
            {preview.fields.amountPaise != null ? displayPaise(preview.fields.amountPaise, preview.fields.currencyCode) : "No amount yet"}
          </Text>
          <Text style={styles.caption}>
            {preview.fields.merchant ?? "Unknown merchant"} · {preview.fields.paymentMethod}
            {preview.fields.transactionDate ? ` · ${formatIndiaDate(preview.fields.transactionDate)}` : ""}
          </Text>
          {preview.warnings.map((warning) => (
            <Text key={warning} style={styles.warning}>
              {warning}
            </Text>
          ))}
        </View>
      ) : null}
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
      {clipMessage ? <Text style={styles.warning}>{clipMessage}</Text> : null}
      {result ? (
        <View style={styles.preview}>
          <Text style={styles.body}>{result}</Text>
          <PrimaryButton label="Open activity" onPress={() => onOpenTab("activity")} />
        </View>
      ) : null}
      <Text style={styles.caption}>
        This does not read your SMS inbox or other apps' notifications. A Shortcuts Message automation can hand each new bank text to this screen. You can also paste a message yourself.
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
              {row.amountPaise != null ? ` · ${displayPaise(row.amountPaise)}` : ""}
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

function categoriesForType(session: LedgerSession, type: TransactionType) {
  const group: CategoryGroup | null =
    type === "Income" ? "income" : type === "Investment" ? "investment" : type === "Transfer" ? "transfer" : type === "Expense" || type === "Refund" ? "consumption" : null;
  const all = session.state.categories;
  if (!group) return all;
  const matched = all.filter((item) => item.group === group || item.group === "system" || item.isCustom);
  return matched.length > 0 ? matched : all;
}

function defaultCategoryForType(type: TransactionType): string {
  if (type === "Income") return CategoryID.income;
  if (type === "Investment") return CategoryID.sip;
  if (type === "Transfer") return CategoryID.transfers;
  return CategoryID.food;
}

function defaultMethodForType(type: TransactionType): PaymentMethod {
  if (type === "Income" || type === "Transfer") return "Bank Transfer";
  if (type === "Investment") return "Investment";
  return "UPI";
}

function ManualForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [type, setType] = useState<TransactionType>("Expense");
  const [method, setMethod] = useState<PaymentMethod>("UPI");
  const [amount, setAmount] = useState("");
  const [merchant, setMerchant] = useState("");
  const [date, setDate] = useState(formatIndiaDate(nowIso()));
  const [notes, setNotes] = useState("");
  const [categoryID, setCategoryID] = useState<string>(CategoryID.food);
  const [message, setMessage] = useState("");
  const categories = categoriesForType(session, type);
  const chooseType = (next: TransactionType) => {
    setType(next);
    setMethod(defaultMethodForType(next));
    setCategoryID(defaultCategoryForType(next));
  };
  return (
    <Card>
      <Text style={styles.heading}>Add an entry</Text>
      <Text style={styles.caption}>Expense, income, transfer, investment, refund, or cash. Enter rupees and paise, for example 120.50.</Text>
      <Text style={styles.label}>Type</Text>
      <View style={styles.rowWrap}>
        {ENTRY_TYPES.map((item) => (
          <Chip key={item} label={item} active={type === item} onPress={() => chooseType(item)} />
        ))}
      </View>
      <Text style={styles.label}>Method</Text>
      <View style={styles.rowWrap}>
        {PAYMENT_METHODS.map((item) => (
          <Chip key={item} label={item} active={method === item} onPress={() => setMethod(item)} />
        ))}
      </View>
      <TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" style={styles.input} placeholder="Amount" />
      <TextInput value={merchant} onChangeText={setMerchant} style={styles.input} placeholder={type === "Income" ? "Payer or source" : "Merchant or payee"} />
      <TextInput value={date} onChangeText={setDate} style={styles.input} placeholder="Date DD-MM-YYYY" />
      <TextInput value={notes} onChangeText={setNotes} style={styles.input} placeholder="Notes, optional" />
      <Text style={styles.label}>Category</Text>
      <View style={styles.rowWrap}>
        {categories.map((category) => (
          <Chip key={category.id} label={category.name} active={categoryID === category.id} onPress={() => setCategoryID(category.id)} />
        ))}
      </View>
      <PrimaryButton
        label="Save entry"
        onPress={async () => {
          const paise = parsePaise(amount);
          const parsedDate = parseBankDate(date);
          if (paise == null || paise <= 0) {
            setMessage("Enter an amount greater than zero.");
            return;
          }
          if (!parsedDate) {
            setMessage("Enter a date as DD-MM-YYYY.");
            return;
          }
          const outcome = session.addManual({
            amountPaise: paise,
            currencyCode: "INR",
            merchant: merchant.trim() || (type === "Income" ? "Income" : method === "Cash" ? "Cash" : "Entry"),
            categoryID,
            transactionType: type,
            paymentMethod: method,
            transactionDate: parsedDate,
            notes: notes.trim() ? notes.trim() : null,
          });
          setMessage(outcomeSummary(outcome));
          if (outcome.kind === "confirmed" || outcome.kind === "needsReview") {
            setAmount("");
            setMerchant("");
            setNotes("");
          }
          await session.persist();
          refresh();
        }}
      />
      {message ? <Text style={styles.body}>{message}</Text> : null}
    </Card>
  );
}

function RecurringForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [type, setType] = useState<TransactionType>("Expense");
  const [method, setMethod] = useState<PaymentMethod>("Bank Transfer");
  const [frequency, setFrequency] = useState<RecurrenceFrequency>("monthly");
  const [amount, setAmount] = useState("");
  const [merchant, setMerchant] = useState("");
  const [date, setDate] = useState(formatIndiaDate(nowIso()));
  const [notes, setNotes] = useState("");
  const [categoryID, setCategoryID] = useState<string>(CategoryID.rent);
  const [message, setMessage] = useState("");
  const categories = categoriesForType(session, type);
  const rules = session.state.recurringRules ?? [];
  return (
    <Card>
      <Text style={styles.heading}>Recurring entries</Text>
      <Text style={styles.caption}>Rent, salary, SIP, or a subscription posts on this device when the app opens on or after the due date.</Text>
      <Text style={styles.label}>Type</Text>
      <View style={styles.rowWrap}>
        {ENTRY_TYPES.filter((item) => item !== "Refund").map((item) => (
          <Chip
            key={item}
            label={item}
            active={type === item}
            onPress={() => {
              setType(item);
              setMethod(defaultMethodForType(item));
              setCategoryID(item === "Expense" ? CategoryID.rent : defaultCategoryForType(item));
            }}
          />
        ))}
      </View>
      <Text style={styles.label}>Repeats</Text>
      <View style={styles.rowWrap}>
        {RECURRENCE.map((item) => (
          <Chip key={item} label={item} active={frequency === item} onPress={() => setFrequency(item)} />
        ))}
      </View>
      <Text style={styles.label}>Method</Text>
      <View style={styles.rowWrap}>
        {PAYMENT_METHODS.map((item) => (
          <Chip key={item} label={item} active={method === item} onPress={() => setMethod(item)} />
        ))}
      </View>
      <TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" style={styles.input} placeholder="Amount" />
      <TextInput value={merchant} onChangeText={setMerchant} style={styles.input} placeholder="Name" />
      <TextInput value={date} onChangeText={setDate} style={styles.input} placeholder="Next date DD-MM-YYYY" />
      <TextInput value={notes} onChangeText={setNotes} style={styles.input} placeholder="Notes, optional" />
      <Text style={styles.label}>Category</Text>
      <View style={styles.rowWrap}>
        {categories.map((category) => (
          <Chip key={category.id} label={category.name} active={categoryID === category.id} onPress={() => setCategoryID(category.id)} />
        ))}
      </View>
      <PrimaryButton
        label="Save recurring rule"
        onPress={async () => {
          const paise = parsePaise(amount);
          const parsedDate = parseBankDate(date);
          if (paise == null || paise <= 0) {
            setMessage("Enter an amount greater than zero.");
            return;
          }
          if (!parsedDate) {
            setMessage("Enter a date as DD-MM-YYYY.");
            return;
          }
          session.addRecurringRule({
            amountPaise: paise,
            merchant: merchant.trim() || "Recurring",
            categoryID,
            transactionType: type,
            paymentMethod: method,
            notes: notes.trim() ? notes.trim() : null,
            frequency,
            nextDate: parsedDate,
          });
          const posted = session.applyDueRecurring();
          setAmount("");
          setMerchant("");
          setNotes("");
          setMessage(posted > 0 ? `Saved. ${posted} due entr${posted === 1 ? "y" : "ies"} posted on this device.` : "Saved. Nothing is due yet.");
          await session.persist();
          refresh();
        }}
      />
      {message ? <Text style={styles.body}>{message}</Text> : null}
      {rules.length === 0 ? <Text style={styles.caption}>No recurring rules yet.</Text> : null}
      {rules.map((rule) => (
        <View key={rule.id} style={styles.listRow}>
          <Text style={styles.heading}>{rule.merchant}</Text>
          <Text style={styles.caption}>
            {displayPaise(rule.amountPaise)} · {rule.frequency} · next {formatIndiaDate(rule.nextDate)} · {rule.active ? "On" : "Paused"}
          </Text>
          <View style={styles.rowWrap}>
            <Chip
              label={rule.active ? "Pause" : "Resume"}
              active={rule.active}
              onPress={async () => {
                session.setRecurringActive(rule.id, !rule.active);
                if (!rule.active) session.applyDueRecurring();
                await session.persist();
                refresh();
              }}
            />
            <Chip
              label="Delete"
              active={false}
              onPress={async () => {
                session.deleteRecurringRule(rule.id);
                await session.persist();
                refresh();
              }}
            />
          </View>
        </View>
      ))}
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
      <Text style={styles.title}>{page === "reports" ? "Reports" : page === "goals" ? "Savings Goals" : "Planner"}</Text>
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
            <Text style={styles.kicker}>BY CATEGORY</Text>
            <Text style={styles.heading}>Spending by category</Text>
            {totals.length === 0 ? <Text style={styles.caption}>No confirmed spending in this month.</Text> : null}
            {totals.length > 0 ? (
              <DonutChart slices={totals.map((item) => ({ color: colorForCategory(item.categoryID), paise: item.paise }))} />
            ) : null}
            <View style={styles.legend}>
              {totals.map((item) => {
                const share = figures.consumptionExpensePaise > 0 ? Math.trunc((item.paise * 1000) / figures.consumptionExpensePaise) : 0;
                return (
                  <View key={item.categoryID} style={styles.legendItem}>
                    <View style={[styles.legendDot, { backgroundColor: colorForCategory(item.categoryID) }]} />
                    <Text style={styles.caption}>{item.name}</Text>
                    <Text style={[styles.caption, { color: colorForCategory(item.categoryID) }]}>
                      {Math.trunc(share / 10)}.{Math.abs(share % 10)}%
                    </Text>
                  </View>
                );
              })}
            </View>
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
              <TxnRow key={transaction.id} transaction={transaction} session={session} />
            ))}
        </Card>
      ) : null}
      {page === "reports" ? (
        <>
          <Card>
            <Text style={styles.kicker}>BY CATEGORY</Text>
            {totals.length === 0 ? <Text style={styles.caption}>Reports use confirmed local transactions only.</Text> : null}
            {totals.length > 0 ? (
              <DonutChart slices={totals.map((item) => ({ color: colorForCategory(item.categoryID), paise: item.paise }))} />
            ) : null}
            <View style={styles.legend}>
              {totals.map((item) => {
                const share = figures.consumptionExpensePaise > 0 ? Math.trunc((item.paise * 1000) / figures.consumptionExpensePaise) : 0;
                return (
                  <View key={item.categoryID} style={styles.legendItem}>
                    <View style={[styles.legendDot, { backgroundColor: colorForCategory(item.categoryID) }]} />
                    <Text style={styles.caption}>{item.name}</Text>
                    <Text style={[styles.caption, { color: colorForCategory(item.categoryID) }]}>
                      {Math.trunc(share / 10)}.{Math.abs(share % 10)}%
                    </Text>
                  </View>
                );
              })}
            </View>
          </Card>
          <Text style={styles.kicker}>SPENDING</Text>
          {totals.map((item) => {
            const share = figures.consumptionExpensePaise > 0 ? Math.trunc((item.paise * 1000) / figures.consumptionExpensePaise) : 0;
            return (
              <GlassCard key={item.categoryID}>
                <View style={styles.spendRow}>
                  <CategoryGlyph categoryID={item.categoryID} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.heading}>{item.name}</Text>
                    <ProgressTrack milli={share} color={colorForCategory(item.categoryID)} />
                  </View>
                  <Text style={styles.heading}>{displayPaise(item.paise)}</Text>
                </View>
              </GlassCard>
            );
          })}
          <Card>
            <Text style={styles.body}>Income {displayPaise(figures.incomePaise)}</Text>
            <Text style={styles.body}>Spending {displayPaise(figures.consumptionExpensePaise)}</Text>
            <Text style={styles.body}>Invested {displayPaise(figures.investmentContributionPaise)}</Text>
            <Text style={styles.body}>Net {displayPaise(figures.netCashFlowPaise)}</Text>
            <Text style={styles.body}>
              Savings rate {figures.savingsRateMilli == null ? "—" : `${Math.trunc(figures.savingsRateMilli / 10)}.${Math.abs(figures.savingsRateMilli % 10)}%`}
            </Text>
            <Text style={styles.caption}>Savings rate is (income − consumption) / income. It is blank when income is not positive.</Text>
          </Card>
        </>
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
          <ProgressBar milli={item.usedMilli} />
        </View>
      ))}
      <Text style={styles.caption}>Amounts stay on this device. Leave a field blank to keep that limit unset.</Text>
    </Card>
  );
}

function GoalsForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [saved, setSaved] = useState<Record<string, string>>({});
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
      ) : (
        <View style={styles.grid}>
          <GlassCard style={styles.summaryCard}>
            <Text style={styles.caption}>Saved</Text>
            <Text style={[styles.metric, { color: theme.savings }]}>
              {displayPaise(session.state.goals.reduce((sum, goal) => sum + goal.currentSavedPaise, 0))}
            </Text>
          </GlassCard>
          <GlassCard style={styles.summaryCard}>
            <Text style={styles.caption}>Target</Text>
            <Text style={[styles.metric, { color: theme.income }]}>
              {displayPaise(session.state.goals.reduce((sum, goal) => sum + goal.targetPaise, 0))}
            </Text>
          </GlassCard>
        </View>
      )}
      {session.state.goals.map((goal) => {
        const progress = goalProgress(goal, nowIso());
        const savedShare = progress.progressMilli == null ? "—" : `${Math.trunc(progress.progressMilli / 10)}% Saved`;
        return (
          <GlassCard key={goal.id}>
            <View style={styles.spendRow}>
              <CategoryGlyph categoryID={goal.kind === "Vacation" ? "travel" : goal.kind === "Emergency fund" ? "insurance" : "sip"} />
              <View style={{ flex: 1 }}>
                <Text style={styles.heading}>{goal.name}</Text>
                <Text style={styles.caption}>{savedShare}</Text>
              </View>
              <View>
                <Text style={[styles.heading, { color: theme.income }]}>{displayPaise(goal.currentSavedPaise)}</Text>
                <Text style={styles.caption}>/ {displayPaise(goal.targetPaise)}</Text>
              </View>
            </View>
            <ProgressTrack milli={progress.progressMilli} color={theme.accent} />
            <View style={styles.splitRow}>
              <Text style={styles.caption}>{displayPaise(progress.remainingPaise)} remaining</Text>
              {goal.targetDate ? <Text style={styles.caption}>{formatIndiaDate(goal.targetDate)}</Text> : null}
            </View>
            {progress.suggestedMonthlyContributionPaise != null ? (
              <Text style={styles.caption}>Estimated monthly set-aside {displayPaise(progress.suggestedMonthlyContributionPaise)}. This is not an investment return.</Text>
            ) : null}
            <TextInput
              value={saved[goal.id] ?? ""}
              onChangeText={(value) => setSaved((current) => ({ ...current, [goal.id]: value }))}
              keyboardType="decimal-pad"
              style={styles.input}
              placeholder="Add saved amount"
            />
            <PrimaryButton
              label="Update saved amount"
              onPress={async () => {
                const added = parsePaise(saved[goal.id] ?? "");
                if (added == null || added <= 0) return;
                goal.currentSavedPaise += added;
                setSaved((current) => ({ ...current, [goal.id]: "" }));
                await session.persist();
                refresh();
              }}
            />
          </GlassCard>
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
  const [automationOpen, setAutomationOpen] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [categoryGroup, setCategoryGroup] = useState<CategoryGroup>("consumption");
  const [categoryMessage, setCategoryMessage] = useState("");
  const [exportMessage, setExportMessage] = useState("");
  if (backupOpen) return <BackupScreen session={session} refresh={refresh} onBack={() => setBackupOpen(false)} />;
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.title}>Settings</Text>
      <Card>
        <Text style={styles.heading}>Custom categories</Text>
        <TextInput value={categoryName} onChangeText={setCategoryName} style={styles.input} placeholder="Category name" />
        <View style={styles.rowWrap}>
          {(["consumption", "income", "investment", "transfer"] as CategoryGroup[]).map((group) => (
            <Chip key={group} label={group} active={categoryGroup === group} onPress={() => setCategoryGroup(group)} />
          ))}
        </View>
        <PrimaryButton
          label="Add category"
          onPress={async () => {
            if (!categoryName.trim()) {
              setCategoryMessage("Enter a category name.");
              return;
            }
            session.addCustomCategory(categoryName, categoryGroup);
            setCategoryName("");
            setCategoryMessage("The category is stored on this device.");
            await session.persist();
            refresh();
          }}
        />
        {categoryMessage ? <Text style={styles.caption}>{categoryMessage}</Text> : null}
        {session.state.categories.filter((item) => item.isCustom).length === 0 ? (
          <Text style={styles.caption}>No custom categories yet.</Text>
        ) : (
          session.state.categories
            .filter((item) => item.isCustom)
            .map((item) => (
              <View key={item.id} style={styles.splitRow}>
                <Text style={styles.body}>{item.name}</Text>
                <Chip
                  label="Remove"
                  active={false}
                  onPress={async () => {
                    const problem = session.deleteCustomCategory(item.id);
                    setCategoryMessage(problem ?? "The custom category was removed.");
                    await session.persist();
                    refresh();
                  }}
                />
              </View>
            ))
        )}
      </Card>
      <Card>
        <Text style={styles.heading}>Export transactions</Text>
        <Text style={styles.caption}>CSV is the portable export. Amounts stay integer paise. PDF and Excel are not written.</Text>
        <PrimaryButton
          label="Export CSV"
          onPress={async () => {
            try {
              await saveCsvFile(exportTransactionsCSV(session.repository.all()));
              setExportMessage("The CSV was saved or handed to the share sheet.");
            } catch {
              setExportMessage("The CSV could not be saved on this device.");
            }
          }}
        />
        {exportMessage ? <Text style={styles.caption}>{exportMessage}</Text> : null}
      </Card>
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
      <Pressable onPress={() => setAutomationOpen((value) => !value)} style={({ pressed }) => [pressed ? styles.pressed : null]}>
        <GlassCard>
        <Text style={styles.heading}>Automatic bank messages</Text>
        <Text style={styles.caption}>{automationOpen ? "Hide setup steps" : "Show setup steps"}</Text>
        {automationOpen ? (
          <>
            <Text style={styles.body}>
              iPhone does not let this app read the SMS inbox. Shortcuts can still run when a matching bank text arrives and open
              mymoneytracker://capture with that message.
            </Text>
            <Text style={styles.caption}>1. Open Shortcuts → Automation → Message.</Text>
            <Text style={styles.caption}>2. Match a word your bank texts share, such as debited, credited, or UPI.</Text>
            <Text style={styles.caption}>3. Turn on Run Immediately, and allow running when locked.</Text>
            <Text style={styles.caption}>4. Add URL Encode, with Message Content as the input.</Text>
            <Text style={styles.caption}>5. Add Text: mymoneytracker://capture?text= followed by the encoded result.</Text>
            <Text style={styles.caption}>6. Add Open URLs, using that text.</Text>
            <Text style={styles.caption}>
              The Shortcut hands over only the new message. Older inbox messages are not imported. OTP and declined messages stay rejected.
            </Text>
          </>
        ) : (
          <Text style={styles.body}>A Shortcut can hand each new matching bank text to Capture. Tap to see the steps.</Text>
        )}
        </GlassCard>
      </Pressable>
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

async function saveCsvFile(csv: string): Promise<void> {
  if (Platform.OS === "web" && typeof document !== "undefined") {
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "MyMoneyTracker-transactions.csv";
    link.click();
    URL.revokeObjectURL(url);
    return;
  }
  const file = new File(Paths.cache, "MyMoneyTracker-transactions.csv");
  await file.write(csv);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri);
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

function Summary({
  title,
  paise,
  caption,
  onPress,
}: {
  title: string;
  paise: number | null;
  caption: string;
  onPress?: () => void;
}) {
  const body = (
    <>
      <Text style={styles.caption}>{title}</Text>
      <Text style={styles.heading}>{paise == null ? "—" : displayPaise(paise)}</Text>
      <Text style={styles.caption}>{caption}</Text>
    </>
  );
  if (!onPress) return <Card>{body}</Card>;
  return (
    <GlassCard onPress={onPress} style={styles.summaryCard}>
      {body}
    </GlassCard>
  );
}

function TxnRow({ transaction, session }: { transaction: Transaction; session: LedgerSession }) {
  return (
    <View style={styles.txn}>
      <CategoryGlyph categoryID={transaction.categoryID} />
      <View style={{ flex: 1 }}>
        <Text style={styles.heading}>{transaction.merchant}</Text>
        <Text style={styles.caption}>
          {transaction.transactionType} · {categoryName(session, transaction.categoryID)} · {formatIndiaDate(transaction.transactionDate)}
        </Text>
        {transaction.reviewStatus === "pendingReview" ? <Text style={styles.warning}>Needs review</Text> : null}
      </View>
      <Text style={styles.body}>{displayPaise(transaction.amountPaise, transaction.currencyCode)}</Text>
    </View>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <GlassCard>{children}</GlassCard>;
}

function PrimaryButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.button, disabled ? styles.buttonDisabled : null, pressed && !disabled ? styles.buttonPressed : null]}
    >
      <Text style={styles.buttonLabel}>{label}</Text>
    </Pressable>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.chip, active ? styles.chipActive : null, pressed ? styles.pressed : null]}>
      <Text style={[styles.chipLabel, active ? styles.chipLabelActive : null]}>{label}</Text>
    </Pressable>
  );
}

function ProgressBar({ milli }: { milli: number | null }) {
  return <ProgressTrack milli={milli} />;
}

function categoryName(session: LedgerSession, categoryID: string): string {
  return session.state.categories.find((item) => item.id === categoryID)?.name ?? categoryID;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "transparent" },
  pad: { padding: 16, gap: 12, paddingBottom: 120 },
  kicker: { fontSize: 12, fontWeight: "700", letterSpacing: 1.1, color: theme.muted },
  title: { fontSize: 34, fontWeight: "800", color: theme.ink, letterSpacing: -0.6 },
  heading: { fontSize: 16, fontWeight: "700", color: theme.ink },
  metric: { fontSize: 24, fontWeight: "800", color: theme.ink, letterSpacing: -0.4 },
  body: { fontSize: 15, color: theme.ink },
  caption: { fontSize: 13, color: theme.muted },
  warning: { fontSize: 13, color: theme.warning },
  label: { fontSize: 13, color: theme.muted, marginTop: 8 },
  input: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.8)",
    backgroundColor: "rgba(255,255,255,0.72)",
    borderRadius: 16,
    padding: 12,
    color: theme.ink,
  },
  card: { backgroundColor: theme.card, borderRadius: 24, padding: 14, gap: 6 },
  summaryCard: { minWidth: 140, flexGrow: 1, flexBasis: 140 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  splitRow: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  categorySpendRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  spendRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 140 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  button: { backgroundColor: theme.ink, borderRadius: 18, paddingVertical: 13, paddingHorizontal: 14, alignItems: "center", marginTop: 8 },
  buttonPressed: { opacity: 0.82 },
  buttonDisabled: { opacity: 0.5 },
  buttonLabel: { color: "#fff", fontWeight: "700" },
  tabDock: { paddingHorizontal: 12, paddingBottom: 10, paddingTop: 4 },
  tabGlass: { borderRadius: 28 },
  tabs: { flexDirection: "row", alignItems: "center" },
  tab: { flex: 1, paddingVertical: 8, alignItems: "center", gap: 3, borderRadius: 18 },
  tabSelected: { backgroundColor: theme.accentSoft },
  tabLabel: { color: theme.muted, fontSize: 11 },
  tabActive: { color: theme.accent, fontWeight: "700" },
  switchRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  rowWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderColor: "rgba(255,255,255,0.8)", borderRadius: 18, paddingVertical: 7, paddingHorizontal: 12, backgroundColor: "rgba(255,255,255,0.55)" },
  chipActive: { backgroundColor: theme.ink, borderColor: theme.ink },
  chipLabel: { color: theme.ink },
  chipLabelActive: { color: "#fff" },
  listRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "rgba(148,163,184,0.25)" },
  txn: { flexDirection: "row", alignItems: "center", gap: 10 },
  pressed: { opacity: 0.8 },
  monthBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  monthButton: { borderWidth: 1, borderColor: "rgba(255,255,255,0.8)", borderRadius: 16, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: "rgba(255,255,255,0.55)" },
  monthButtonLabel: { color: theme.ink, fontWeight: "700" },
  banner: { backgroundColor: theme.warningSoft, borderRadius: 22, padding: 14, gap: 6, borderWidth: 1, borderColor: "rgba(255,255,255,0.7)" },
  preview: { backgroundColor: theme.accentSoft, borderRadius: 16, padding: 10, gap: 4, marginTop: 8 },
  detail: { marginTop: 8, gap: 6 },
  badge: { position: "absolute", top: 2, right: 8, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: theme.warning, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  badgeLabel: { color: "#fff", fontSize: 11, fontWeight: "700" },
  track: { height: 8, borderRadius: 8, backgroundColor: theme.track, overflow: "hidden", marginTop: 4 },
  trackFill: { height: 8, backgroundColor: theme.accent },
});
