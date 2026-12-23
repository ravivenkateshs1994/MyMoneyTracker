import React, { useEffect, useMemo, useRef, useState } from "react";
import { addDays, addMonths, formatIndiaDate, indiaParts, monthOffsetsFromNow, nowIso, startOfIndiaDay, yearMonthContaining, yearMonthContains, yearMonthLabel } from "../src/core/calendar";
import { CategoryCatalog, CategoryID, classifyMerchant } from "../src/core/category";
import { compareTaxRegimes, estimateFixedDeposit, estimateRecurringDeposit } from "../src/core/calculators";
import { parseBankDate } from "../src/core/dateParser";
import { displayPaise, parsePaise } from "../src/core/money";
import { monthPace, spentOnDay, weekDays } from "../src/core/pace";
import { budgetProgress, categoryTotals, summarizeMonth } from "../src/core/planning";
import { equalShares, splitBalances } from "../src/core/splits";
import { parseTypedPayment } from "../src/core/typedEntry";
import { affectsTotals, type CreditCardAccount, type PaymentMethod, type Transaction, type TransactionType } from "../src/core/types";
import { methodSpend, weeklyWrap } from "../src/core/wrap";
import { exportTransactionsCSV, readyRowNumbers } from "../src/data/csv";
import { commitStatementFile, previewStatementFile } from "../src/data/statements";
import type { StatementPreview } from "../src/core/types";
import { utf8Bytes, utf8Text } from "../src/data/bytes";
import { LedgerSession, newGoalId } from "../src/client/session";
import { colorForCategory } from "../src/client/theme";
import { disableMfa, enableMfa, localStatus, lockApp, loginUser, registerUser, startMfaSetup, verifyMfaLogin } from "./api";
import {
  ArrowDownLeftIcon,
  CalendarIcon,
  CardIcon,
  CategoryIcon,
  ChartIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CompassIcon,
  EditIcon,
  HomeIcon,
  PercentIcon,
  PlaneIcon,
  PlusIcon,
  ReceiptIcon,
  RepeatIcon,
  SearchIcon,
  SlidersIcon,
  SparklesIcon,
  TrendingUpIcon,
  UploadIcon,
  UsersIcon,
  WalletIcon,
  XIcon,
} from "./icons";

type Tab = "home" | "payments" | "insights" | "split" | "plan";
type PlanPage = "hub" | "budget" | "cards" | "income" | "days" | "methods" | "goals" | "import" | "settings";
type PayFilter = "all" | "spent" | "received";

const WEEK = ["M", "T", "W", "T", "F", "S", "S"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const METHODS: PaymentMethod[] = ["UPI", "Debit Card", "Credit Card", "Net Banking", "Cash", "Wallet", "Bank Transfer", "Other"];

export default function App() {
  const [ready, setReady] = useState(false);
  const [userExists, setUserExists] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [session, setSession] = useState<LedgerSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((value) => value + 1);

  useEffect(() => {
    localStatus()
      .then((status) => {
        setUserExists(status.userExists);
        setUnlocked(status.unlocked);
        setUsername(status.username);
        setReady(true);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "The server is not reachable."));
  }, []);

  useEffect(() => {
    if (!unlocked) return;
    localStatus().then((status) => setUsername(status.username)).catch(() => undefined);
    LedgerSession.open()
      .then(setSession)
      .catch((reason) => setError(reason instanceof Error ? reason.message : "The ledger could not be opened."));
  }, [unlocked]);

  if (error) return <Gate><h1>App unavailable</h1><p>{error}</p></Gate>;
  if (!ready) return <Gate><p>Opening the ledger</p></Gate>;
  if (!userExists) return <AuthScreen mode="register" onDone={() => { setUserExists(true); setUnlocked(true); }} />;
  if (!unlocked) return <AuthScreen mode="login" onDone={() => setUnlocked(true)} />;
  if (!session) return <Gate><p>Opening the ledger</p></Gate>;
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
  const reloadLedger = async () => {
    const fresh = await LedgerSession.open();
    setSession(fresh);
    refresh();
  };
  return <Shell session={session} username={username} tick={tick} refresh={refresh} onReload={reloadLedger} onLock={async () => { await lockApp(); setUnlocked(false); setUsername(null); setSession(null); }} />;
}

function BrandMark() {
  return (
    <div className="brand">
      <span className="mark">MM</span>
      <div className="brand-name">MyMoneyTracker</div>
    </div>
  );
}

function Gate({ children }: { children: React.ReactNode }) {
  return (
    <div className="shell plain">
      <div className="brandbar" style={{ marginBottom: 24 }}>
        <BrandMark />
      </div>
      <p className="eyebrow">A clearer way to see your money</p>
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function AuthScreen({ mode, onDone }: { mode: "register" | "login"; onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [message, setMessage] = useState("");

  if (mfaToken) {
    return (
      <Gate>
        <h1>Two-factor verification.</h1>
        <p>Enter the 6-digit code from your authenticator app (Google Authenticator, Authy, 1Password).</p>
        <Field label="Authenticator code">
          <input
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={mfaCode}
            onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="6-digit code"
          />
        </Field>
        {message ? <p className="warn">{message}</p> : null}
        <button className="primary" onClick={async () => {
          try {
            setMessage("");
            await verifyMfaLogin(mfaToken, mfaCode);
            onDone();
          } catch (reason) {
            setMessage(reason instanceof Error ? reason.message : "Verification failed.");
          }
        }}>Verify &amp; sign in</button>
        <button className="btn-secondary" style={{ marginTop: 8 }} onClick={() => { setMfaToken(null); setMfaCode(""); setMessage(""); }}>
          Back to sign in
        </button>
      </Gate>
    );
  }

  return (
    <Gate>
      <h1>{mode === "register" ? "Create your login." : "Sign in."}</h1>
      <p>Your user is stored in Supabase with a PBKDF2 password hash.</p>
      <Field label="Username">
        <input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Username" />
      </Field>
      <Field label="Password">
        <input type="password" autoComplete={mode === "register" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Password" />
      </Field>
      {mode === "register" ? (
        <Field label="Repeat password">
          <input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} placeholder="Repeat password" />
        </Field>
      ) : null}
      {message ? <p className="warn">{message}</p> : null}
      <button className="primary" onClick={async () => {
        try {
          setMessage("");
          if (mode === "register") {
            if (password !== confirm) { setMessage("The two passwords do not match."); return; }
            await registerUser(username, password);
            onDone();
          } else {
            const result = await loginUser(username, password);
            if (result.mfaRequired && result.mfaToken) {
              setMfaToken(result.mfaToken);
              setMfaCode("");
              return;
            }
            onDone();
          }
        } catch (reason) {
          setMessage(reason instanceof Error ? reason.message : "Sign-in failed.");
        }
      }}>{mode === "register" ? "Create user and continue" : "Sign in"}</button>
    </Gate>
  );
}

function Onboarding({ session, onDone }: { session: LedgerSession; onDone: () => Promise<void> }) {
  const [budget, setBudget] = useState("60000");
  const [income, setIncome] = useState("");
  return (
    <Gate>
      <h1>See where the month is headed.</h1>
      <p>Type a payment, set a monthly budget, and import a bank statement. The ledger is stored in your Supabase project.</p>
      <Field label="Monthly budget (₹)">
        <input value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="60000" />
      </Field>
      <Field label="Monthly income (₹, optional)">
        <input value={income} onChange={(event) => setIncome(event.target.value)} placeholder="Optional" />
      </Field>
      <button className="primary" onClick={async () => {
        const budgetPaise = parsePaise(budget);
        const month = yearMonthContaining(nowIso());
        if (budgetPaise && budgetPaise > 0) {
          session.state.budgets = [{ month, currencyCode: "INR", overallLimitPaise: budgetPaise, categories: [] }];
        }
        const incomePaise = income.trim() ? parsePaise(income) : null;
        if (incomePaise && incomePaise > 0) {
          session.state.incomeSources = [{ id: newGoalId(), name: "Income", monthlyPaise: incomePaise }];
        }
        await session.persist();
        await onDone();
      }}>Continue</button>
    </Gate>
  );
}

function Shell({ session, username, tick, refresh, onReload, onLock }: { session: LedgerSession; username: string | null; tick: number; refresh: () => void; onReload: () => Promise<void>; onLock: () => Promise<void> }) {
  const [tab, setTab] = useState<Tab>("home");
  const [adding, setAdding] = useState(false);
  const [planPage, setPlanPage] = useState<PlanPage>("hub");
  const [wrapOpen, setWrapOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [searchFocusTick, setSearchFocusTick] = useState(0);
  void tick;

  const notify = (msg: string) => {
    setToast(msg);
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAdding(false);
        setWrapOpen(false);
        return;
      }
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        setAdding(true);
      } else if (event.key === "/") {
        event.preventDefault();
        setTab("payments");
        setSearchFocusTick((n) => n + 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const navItems: Array<[Tab, string, React.ReactNode]> = [
    ["home", "Home", <HomeIcon size={16} key="home" />],
    ["payments", "Payments", <ReceiptIcon size={16} key="payments" />],
    ["insights", "Insights", <ChartIcon size={16} key="insights" />],
    ["split", "Split", <UsersIcon size={16} key="split" />],
    ["plan", "Plan", <CompassIcon size={16} key="plan" />],
  ];

  return (
    <>
      <div className="topline">
        <nav className="brandbar" aria-label="Main navigation">
          <BrandMark />
          <div className="tabs">
            {navItems.map(([id, label, icon]) => (
              <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => { setTab(id); if (id === "plan") setPlanPage("hub"); }}>
                {icon}
                <span>{label}</span>
              </button>
            ))}
          </div>
          <button
            className="mobile-wrap-btn"
            onClick={() => setWrapOpen(true)}
            aria-label="Weekly wrap"
            title="Weekly wrap"
          >
            <SparklesIcon size={16} />
          </button>
        </nav>
      </div>
      <div className="shell">
        {tab === "home" ? (
          <HomeScreen
            session={session}
            username={username}
            refresh={refresh}
            onReload={onReload}
            onNotify={notify}
            onAdd={() => setAdding(true)}
            onOpenPlan={(page) => { setPlanPage(page); setTab("plan"); }}
            onWrap={() => setWrapOpen(true)}
          />
        ) : null}
        {tab === "payments" ? (
          <PaymentsScreen
            session={session}
            refresh={refresh}
            onNotify={notify}
            onAdd={() => setAdding(true)}
            searchFocusTick={searchFocusTick}
          />
        ) : null}
        {tab === "insights" ? <InsightsScreen session={session} /> : null}
        {tab === "split" ? <SplitScreen session={session} refresh={refresh} /> : null}
        {tab === "plan" ? <PlanScreen session={session} refresh={refresh} page={planPage} setPage={setPlanPage} onLock={onLock} /> : null}
      </div>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {navItems.map(([id, label, icon]) => (
          <button key={id} className={tab === id ? "active" : ""} onClick={() => { setTab(id); if (id === "plan") setPlanPage("hub"); }}>
            {icon}
            <span>{label}</span>
          </button>
        ))}
      </nav>
      {tab === "payments" ? (
        <button className="fab" onClick={() => setAdding(true)} aria-label="Add payment" title="Add payment (Shortcut: N)">
          <PlusIcon size={20} />
          <span>Add</span>
          <span className="kbd">N</span>
        </button>
      ) : null}
      {adding ? <AddSheet session={session} refresh={() => { refresh(); notify("Payment saved"); }} onClose={() => setAdding(false)} /> : null}
      {wrapOpen ? <WrapStory session={session} onClose={() => setWrapOpen(false)} /> : null}
      {toast ? (
        <div className="toast" role="status" aria-live="polite">
          <CheckIcon size={15} />
          <span>{toast}</span>
        </div>
      ) : null}
    </>
  );
}

function MonthNav({ offset, setOffset, back = 180, forward = 3 }: { offset: number; setOffset: (value: number) => void; back?: number; forward?: number }) {
  const now = yearMonthContaining(nowIso());
  const current = addMonths(now, offset) ?? now;
  const minMonth = addMonths(now, -back) ?? now;
  const maxMonth = addMonths(now, forward) ?? now;
  const fmt = (ym: { year: number; month: number }) => `${ym.year}-${String(ym.month).padStart(2, "0")}`;
  return (
    <div className="monthnav">
      <button className="iconbtn" type="button" aria-label="Older month" disabled={offset <= -back} onClick={() => setOffset(offset - 1)}><ChevronLeftIcon size={18} /></button>
      <input
        className="monthpick"
        type="month"
        aria-label="Select month"
        value={fmt(current)}
        min={fmt(minMonth)}
        max={fmt(maxMonth)}
        onChange={(event) => {
          const [yStr, mStr] = event.target.value.split("-");
          const year = Number(yStr);
          const month = Number(mStr);
          if (!year || !month) return;
          const next = (year - now.year) * 12 + (month - now.month);
          setOffset(Math.max(-back, Math.min(forward, next)));
        }}
      />
      <button className="iconbtn" type="button" aria-label="Newer month" disabled={offset >= forward} onClick={() => setOffset(offset + 1)}><ChevronRightIcon size={18} /></button>
    </div>
  );
}

function HomeScreen({ session, username, refresh, onReload, onNotify, onAdd, onOpenPlan, onWrap }: { session: LedgerSession; username: string | null; refresh: () => void; onReload: () => Promise<void>; onNotify: (msg: string) => void; onAdd: () => void; onOpenPlan: (page: PlanPage) => void; onWrap: () => void }) {
  const today = nowIso();
  const [weekShift, setWeekShift] = useState(0);
  const [selectedIso, setSelectedIso] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const days = weekDays(addDays(today, weekShift * 7));
  const focusIso = selectedIso && days.some((iso) => startOfIndiaDay(iso) === startOfIndiaDay(selectedIso))
    ? selectedIso
    : weekShift === 0
      ? today
      : days[0];
  const parts = indiaParts(focusIso);
  const month = yearMonthContaining(focusIso);
  const viewingToday = startOfIndiaDay(focusIso) === startOfIndiaDay(today);
  const transactions = session.visibleTransactions().filter((txn) => txn.reviewStatus === "confirmed");
  const figures = summarizeMonth(session.visibleTransactions(), month);
  const budget = session.state.budgets.find((item) => item.month.year === month.year && item.month.month === month.month);
  const pace = monthPace(session.visibleTransactions(), month, viewingToday ? today : focusIso, budget?.overallLimitPaise ?? null);
  const daySpend = spentOnDay(session.visibleTransactions(), focusIso);
  const [filter, setFilter] = useState<PayFilter>("all");
  const weekday = WEEKDAYS[new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()];
  const visible = transactions
    .filter((txn) => {
      if (filter === "spent") return txn.flags.countsAsConsumptionExpense;
      if (filter === "received") return txn.flags.countsAsIncome || txn.transactionType === "Refund";
      return true;
    })
    .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
  const focusRows = visible.filter((txn) => startOfIndiaDay(txn.transactionDate) === startOfIndiaDay(focusIso));
  const earlier = visible.filter((txn) => !focusRows.includes(txn) && days.some((day) => startOfIndiaDay(day) === startOfIndiaDay(txn.transactionDate)));
  const food = categoryTotals(session.visibleTransactions(), month).find((item) => item.categoryID === CategoryID.food);
  return (
    <>
      <div className="topbar">
        <div className="grow kicker date-row">
          <span>{weekday}, {parts.day} {MONTHS[parts.month - 1]} {parts.year}</span>
          <button
            type="button"
            className={`date-refresh ${reloading ? "spin" : ""}`}
            aria-label="Refresh payments for this date"
            title="Refresh latest payments"
            disabled={reloading}
            onClick={async () => {
              setReloading(true);
              try {
                await onReload();
                onNotify(`Refreshed ${parts.day} ${MONTHS[parts.month - 1]}`);
              } finally {
                setReloading(false);
              }
            }}
          >
            <RepeatIcon size={13} />
          </button>
        </div>
        <button className="iconbtn desktop-wrap-btn" onClick={onWrap} aria-label="Weekly wrap" title="Weekly wrap">
          <SparklesIcon size={16} />
        </button>
        <button className="user-pill" onClick={() => onOpenPlan("settings")} title="Account & Settings">
          <span className="user-initial">{(username?.trim()[0] ?? "U").toUpperCase()}</span>
          <span className="user-name">{username ?? "Account"}</span>
        </button>
      </div>
      <p className="eyebrow">Your money, one ledger</p>
      <div className="screen-grid home-grid">
      <section className="col-main">
      <div className="weekwrap">
        <button className="iconbtn" type="button" aria-label="Older week" disabled={weekShift <= -800} onClick={() => setWeekShift((value) => Math.max(-800, value - 1))}><ChevronLeftIcon size={18} /></button>
        <div className="week">
          {days.map((iso, index) => {
            const day = indiaParts(iso);
            const spent = spentOnDay(session.visibleTransactions(), iso) > 0;
            const isToday = startOfIndiaDay(iso) === startOfIndiaDay(today);
            const isFocus = startOfIndiaDay(iso) === startOfIndiaDay(focusIso);
            return (
              <button key={iso} type="button" onClick={() => { setSelectedIso(iso); }} style={{ background: "transparent", border: 0, padding: 0 }}>
                <span>{WEEK[index]}</span>
                <div className={`day ${spent ? "spent" : ""} ${isToday ? "today" : ""} ${isFocus && !isToday ? "focus" : ""}`}>{day.day}</div>
              </button>
            );
          })}
        </div>
        <button className="iconbtn" type="button" aria-label="Newer week" disabled={weekShift >= 0} onClick={() => setWeekShift((value) => Math.min(0, value + 1))}><ChevronRightIcon size={18} /></button>
      </div>
      <div className="hero">You spent<br /><em>{displayPaise(daySpend)}</em> {viewingToday ? "today." : `on ${parts.day} ${MONTHS[parts.month - 1]}.`}</div>
      <p>{MONTHS[month.month - 1]} · {displayPaise(figures.consumptionExpensePaise)}{budget?.overallLimitPaise ? ` of ${displayPaise(budget.overallLimitPaise)}` : ""}</p>
      <div className={`bar ${budget?.overallLimitPaise && figures.consumptionExpensePaise > budget.overallLimitPaise ? "over" : ""}`}>
        <span style={{ width: `${Math.min(100, budget?.overallLimitPaise ? Math.trunc((figures.consumptionExpensePaise * 100) / budget.overallLimitPaise) : 0)}%` }} />
      </div>
      {pace.dailyAllowancePaise != null && budget?.overallLimitPaise ? (
        <p className="green">{displayPaise(pace.dailyAllowancePaise)} a day keeps you under {displayPaise(budget.overallLimitPaise)} till {pace.daysInMonth} {MONTHS[month.month - 1].slice(0, 3)}.</p>
      ) : (
        <button className="ghost" onClick={() => onOpenPlan("budget")}>Set a monthly budget</button>
      )}
      {figures.incomePaise > 0 ? <p className="green">{displayPaise(figures.incomePaise)} came in this month.</p> : null}
      <div className="card sage">
        <h2>This week</h2>
        {food ? (
          <div className="inset split">
            <span>Food {displayPaise(food.paise)} this month</span>
            <button className="ghost" onClick={() => onOpenPlan("days")}>See</button>
          </div>
        ) : null}
        {visible.length > 0 ? (
          <div className="inset split">
            <span>This week spent {displayPaise(weeklyWrap(session.visibleTransactions(), focusIso).spentPaise)}</span>
            <button className="ghost" onClick={() => onOpenPlan("days")}>See</button>
          </div>
        ) : <p>Add a payment to see this week.</p>}
      </div>
      </section>
      <section className="col-side">
      <div className="wrap filter-row">
        {([["all", "All", ""], ["spent", "Spent", "clay"], ["received", "Received", "sage"]] as Array<[PayFilter, string, string]>).map(([item, label, tone]) => (
          <button key={item} className={`pill ${tone} ${filter === item ? "active" : ""}`} onClick={() => setFilter(item)}>{label}</button>
        ))}
      </div>
      <DayGroup title={viewingToday ? "Today" : `${parts.day} ${MONTHS[parts.month - 1]}`} rows={focusRows} session={session} onOpen={setOpenId} />
      {earlier.length > 0 ? <DayGroup title="This week" rows={earlier} session={session} onOpen={setOpenId} /> : null}
      {focusRows.length === 0 && earlier.length === 0 ? (
        <div className="card empty-state">
          <span className="empty-ico"><SparklesIcon size={22} /></span>
          <strong>No payments recorded for this week</strong>
          <p>Tap the + Add button to log your first payment.</p>
        </div>
      ) : null}
      </section>
      </div>
      {openId ? (() => {
        const txn = session.visibleTransactions().find((item) => item.id === openId) ?? null;
        return txn ? <EditSheet session={session} transaction={txn} refresh={() => { refresh(); onNotify("Payment updated"); }} onClose={() => setOpenId(null)} /> : null;
      })() : null}
    </>
  );
}

function PaymentsScreen({ session, refresh, onNotify, onAdd, searchFocusTick }: { session: LedgerSession; refresh: () => void; onNotify: (msg: string) => void; onAdd: () => void; searchFocusTick: number }) {
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState("");
  const [chip, setChip] = useState("All");
  const [method, setMethod] = useState<string>("All");
  const [openId, setOpenId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchFocusTick > 0) searchRef.current?.focus();
  }, [searchFocusTick]);

  const month = addMonths(yearMonthContaining(nowIso()), offset) ?? yearMonthContaining(nowIso());
  const chips = ["All", "Rent", "Investments", "EMI/Bill", "Grocery", "Food", "Travel"];
  const methodChips = ["All", "UPI", "Credit Card", "Debit Card", "Cash", "Net Banking"];
  const rows = session.visibleTransactions()
    .filter((txn) => yearMonthContains(month, txn.transactionDate))
    .filter((txn) => `${txn.merchant} ${txn.amountPaise} ${txn.categoryID} ${txn.paymentMethod}`.toLowerCase().includes(query.toLowerCase()) || displayPaise(txn.amountPaise).includes(query))
    .filter((txn) => {
      if (chip === "All") return true;
      const name = session.state.categories.find((item) => item.id === txn.categoryID)?.name ?? "";
      if (chip === "EMI/Bill") return /emi|bill|electric|utilit|rent/i.test(name);
      if (chip === "Grocery") return /grocer/i.test(name);
      return name.toLowerCase().includes(chip.toLowerCase()) || txn.categoryID === chip.toLowerCase();
    })
    .filter((txn) => method === "All" || (method.startsWith("card:") ? txn.cardLast4 === method.slice(5) : txn.paymentMethod === method))
    .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
  const totalSpent = rows.filter((txn) => txn.flags.countsAsConsumptionExpense).reduce((sum, txn) => sum + txn.amountPaise, 0);
  const groups = groupByDay(rows);
  const open = session.visibleTransactions().find((txn) => txn.id === openId) ?? null;
  const hasFilters = Boolean(query.trim()) || chip !== "All" || method !== "All";
  return (
    <>
      <p className="eyebrow">Every payment, one list</p>
      <div className="split page-head">
        <h1>Payments</h1>
        <MonthNav offset={offset} setOffset={setOffset} />
      </div>
      <div className="screen-grid payments-grid">
      <aside className="col-filters">
      <div className="searchbox">
        <span className="search-ico"><SearchIcon size={16} /></span>
        <input
          ref={searchRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search shop, amount, category or method (Shortcut: /)"
        />
        {query ? (
          <button className="search-clear" type="button" aria-label="Clear search" onClick={() => setQuery("")}>
            <XIcon size={14} />
          </button>
        ) : null}
      </div>
      <div className="wrap">{chips.map((item) => <button key={item} className={`pill ${chip === item ? "active" : ""}`} onClick={() => setChip(item)}>{item}</button>)}</div>
      <div className="wrap" style={{ marginTop: 6 }}>{methodChips.map((item) => <button key={item} className={`pill ${method === item ? "active" : ""}`} onClick={() => setMethod(item)}>{item === "All" ? "All methods" : item}</button>)}</div>
      {session.state.creditCards.length > 0 ? (
        <div className="wrap" style={{ marginTop: 6 }}>
          {session.state.creditCards.map((card) => {
            const value = `card:${card.last4}`;
            return (
              <button key={card.id} className={`pill card-pill ${method === value ? "active" : ""}`} onClick={() => setMethod(method === value ? "All" : value)}>
                <CardIcon size={12} /> {card.name} ··{card.last4}
              </button>
            );
          })}
        </div>
      ) : null}
      <div className="filter-summary">
        <span>{rows.length} payment{rows.length === 1 ? "" : "s"} · Spent {displayPaise(totalSpent)}</span>
        {hasFilters ? (
          <button className="ghost" onClick={() => { setQuery(""); setChip("All"); setMethod("All"); }}>Clear filters</button>
        ) : null}
      </div>
      </aside>
      <section className="col-list">
      {groups.length > 0 ? (
        groups.map((group) => <DayGroup key={group.title} title={group.title} rows={group.rows} session={session} onOpen={setOpenId} />)
      ) : (
        <div className="card empty-state">
          <span className="empty-ico"><ReceiptIcon size={22} /></span>
          <strong>{hasFilters ? "No matching payments" : "No payments in this month"}</strong>
          <p>{hasFilters ? "Try clearing your search or category/method filters." : "Add a payment or import a bank statement to populate this month."}</p>
          {hasFilters ? (
            <button className="btn-secondary" style={{ maxWidth: 180, marginTop: 4 }} onClick={() => { setQuery(""); setChip("All"); setMethod("All"); }}>Clear filters</button>
          ) : (
            <p style={{ marginTop: 4 }}>Tap the floating + Add button below to add one.</p>
          )}
        </div>
      )}
      </section>
      </div>
      {open ? <EditSheet session={session} transaction={open} refresh={() => { refresh(); onNotify("Payment updated"); }} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function InsightsScreen({ session }: { session: LedgerSession }) {
  const [offset, setOffset] = useState(0);
  const month = addMonths(yearMonthContaining(nowIso()), offset) ?? yearMonthContaining(nowIso());
  const figures = summarizeMonth(session.visibleTransactions(), month);
  const budget = session.state.budgets.find((item) => item.month.year === month.year && item.month.month === month.month);
  const pace = monthPace(session.visibleTransactions(), month, nowIso(), budget?.overallLimitPaise ?? null);
  const totals = categoryTotals(session.visibleTransactions(), month);
  const wrap = weeklyWrap(session.visibleTransactions(), nowIso());
  const previous = addMonths(month, -1);
  const previousFigures = previous ? summarizeMonth(session.visibleTransactions(), previous) : null;
  const max = Math.max(pace.projectedPaise, budget?.overallLimitPaise ?? 0, ...pace.cumulative, 1);
  const points = pace.cumulative.map((value, index) => {
    const x = (index / Math.max(1, pace.daysInMonth - 1)) * 320;
    const y = 140 - (value / max) * 120;
    return `${x},${y}`;
  }).join(" ");
  const projectedY = 140 - (pace.projectedPaise / max) * 120;
  const budgetY = budget?.overallLimitPaise ? 140 - (budget.overallLimitPaise / max) * 120 : null;
  return (
    <>
      <p className="eyebrow">Pace, not just a score</p>
      <div className="split page-head">
        <h1>Insights</h1>
        <MonthNav offset={offset} setOffset={setOffset} />
      </div>
      <div className="screen-grid insights-grid">
      <section className="col-main">
      <div className="wrap">
        <div className="card clay" style={{ minWidth: 96 }}><strong>{compact(wrap.spentPaise)}</strong><p>Last week</p></div>
        <div className="card peri" style={{ minWidth: 96 }}><strong>{compact(previousFigures?.consumptionExpensePaise ?? 0)}</strong><p>{previous ? MONTHS[previous.month - 1] : "Previous"}</p></div>
      </div>
      <h2>At this pace, {MONTHS[month.month - 1]} ends near {displayPaise(pace.projectedPaise)}.</h2>
      {budget?.overallLimitPaise ? <p>Budget {displayPaise(budget.overallLimitPaise)}</p> : <p>Set a budget in Plan to compare pace.</p>}
      <svg className="chart" viewBox="0 0 320 160">
        {budgetY != null ? <line x1="0" y1={budgetY} x2="320" y2={budgetY} stroke="#cbc7bc" strokeDasharray="4 4" /> : null}
        <polyline fill="none" stroke="#1b543f" strokeWidth="3" points={points} />
        <line x1={(Math.max(0, pace.todayDay - 1) / Math.max(1, pace.daysInMonth - 1)) * 320} y1={140 - ((pace.cumulative[pace.todayDay - 1] ?? 0) / max) * 120} x2="320" y2={projectedY} stroke="#3e3bb8" strokeDasharray="5 5" />
      </svg>
      <div className="split caption"><span>1 {MONTHS[month.month - 1].slice(0, 3)}</span><span>{offset === 0 ? "Today" : `${pace.todayDay} ${MONTHS[month.month - 1].slice(0, 3)}`}</span><span>{pace.daysInMonth} {MONTHS[month.month - 1].slice(0, 3)}</span></div>
      {pace.underBudgetPaise != null ? (
        <p className={pace.underBudgetPaise >= 0 ? "green" : "warn"}>
          {displayPaise(Math.abs(pace.underBudgetPaise))} {pace.underBudgetPaise >= 0 ? "under" : "over"} budget if this pace holds.
        </p>
      ) : null}
      </section>
      <section className="col-side">
      <div className="card">
        <div className="split"><h2>In and out</h2><span className="caption">{MONTHS[month.month - 1]}</span></div>
        <div className="grid">
          <div><p>Came in</p><strong>{displayPaise(figures.incomePaise)}</strong></div>
          <div><p>Went out</p><strong>{displayPaise(figures.consumptionExpensePaise)}</strong></div>
        </div>
        {totals.map((item) => (
          <div key={item.categoryID} className="split" style={{ marginTop: 8 }}>
            <span>{item.name}</span>
            <strong>{displayPaise(item.paise)}</strong>
          </div>
        ))}
      </div>
      </section>
      </div>
    </>
  );
}

function SplitScreen({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [groupId, setGroupId] = useState(session.state.splitGroups[0]?.id ?? "");
  const [name, setName] = useState("");
  const [members, setMembers] = useState("You, Aarav, Diya");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [paidBy, setPaidBy] = useState("");
  const group = session.state.splitGroups.find((item) => item.id === groupId) ?? session.state.splitGroups[0];
  const balances = group ? splitBalances(group, session.state.splitExpenses) : [];
  const you = group?.members[0];
  const youNet = balances.find((row) => row.memberID === you?.id)?.netPaise ?? 0;
  const expenses = group ? session.state.splitExpenses.filter((item) => item.groupID === group.id) : [];
  return (
    <>
      <p className="eyebrow">Keep the group square</p>
      <h1>Split</h1>
      {session.state.splitGroups.length > 1 ? (
        <div className="wrap">{session.state.splitGroups.map((item) => <button key={item.id} className={`pill ${group?.id === item.id ? "active" : ""}`} onClick={() => setGroupId(item.id)}>{item.name}</button>)}</div>
      ) : null}
      {!group ? (
        <div className="card">
          <h2>Create a group</h2>
          <Field label="Group name">
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Goa trip" />
          </Field>
          <Field label="Members (comma-separated)">
            <input value={members} onChange={(event) => setMembers(event.target.value)} placeholder="You, friend, friend" />
          </Field>
          <button className="primary" onClick={async () => {
            const names = members.split(",").map((item) => item.trim()).filter(Boolean);
            if (!name.trim() || names.length < 2) return;
            const created = { id: newGoalId(), name: name.trim(), members: names.map((member) => ({ id: newGoalId(), name: member })) };
            session.state.splitGroups.push(created);
            setGroupId(created.id);
            await session.persist();
            refresh();
          }}>Create group</button>
        </div>
      ) : (
        <>
          <h1>{group.name}</h1>
          <div className="avatars">{group.members.map((member, index) => <span key={member.id} style={{ background: ["#3e3bb8", "#1b543f", "#733724", "#1a4f66"][index % 4] }}>{member.name.slice(0, 1)}</span>)}</div>
          <h2 style={{ marginTop: 16 }}>{youNet >= 0 ? `The group owes you ${displayPaise(youNet)}.` : `You owe ${displayPaise(Math.abs(youNet))}.`}</h2>
          <div className="wrap">
            <button className="pill active" onClick={async () => {
              session.state.splitExpenses = session.state.splitExpenses.map((item) => item.groupID === group.id ? { ...item, settled: true } : item);
              await session.persist();
              refresh();
            }}>Settle up</button>
            <button className="pill" onClick={() => window.alert("Reminders stay on this computer. Nothing is sent to friends.")}>Remind</button>
          </div>
          <h2>Balances</h2>
          <div className="card">
            {balances.filter((row) => row.memberID !== you?.id).map((row) => (
              <div key={row.memberID} className="listrow">
                <div>
                  <strong>{row.name}</strong>
                  <p className={row.netPaise < 0 ? "green" : "warn"}>{row.netPaise < 0 ? `owes you ${displayPaise(Math.abs(row.netPaise))}` : `you owe ${displayPaise(row.netPaise)}`}</p>
                </div>
                <span>›</span>
              </div>
            ))}
            <p>Tap Settle up when the group is square. This does not move money.</p>
          </div>
          <div className="split"><h2>Expenses</h2><span>{displayPaise(expenses.reduce((sum, item) => sum + item.amountPaise, 0))}</span></div>
          {expenses.map((expense) => (
            <div key={expense.id} className="txn">
              <div className="grow"><strong>{expense.title}</strong><p>{group.members.find((member) => member.id === expense.paidByMemberID)?.name} paid</p></div>
              <strong>{displayPaise(expense.amountPaise)}</strong>
            </div>
          ))}
          <div className="card">
            <Field label="Expense title">
              <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Shared expense" />
            </Field>
            <Field label="Amount (₹)">
              <input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Amount" />
            </Field>
            <select value={paidBy || group.members[0].id} onChange={(event) => setPaidBy(event.target.value)}>
              {group.members.map((member) => <option key={member.id} value={member.id}>{member.name} paid</option>)}
            </select>
            <button className="primary" onClick={async () => {
              const paise = parsePaise(amount);
              if (paise == null) return;
              session.state.splitExpenses.push({
                id: newGoalId(),
                groupID: group.id,
                title: title.trim() || "Shared",
                amountPaise: paise,
                paidByMemberID: paidBy || group.members[0].id,
                shares: equalShares(paise, group.members.map((member) => member.id)),
                date: nowIso(),
                settled: false,
              });
              setTitle("");
              setAmount("");
              await session.persist();
              refresh();
            }}>Add split</button>
          </div>
          <div className="card">
            <Field label="New group name">
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Another group" />
            </Field>
            <Field label="Members (comma-separated)">
              <input value={members} onChange={(event) => setMembers(event.target.value)} placeholder="Members" />
            </Field>
            <button className="primary" onClick={async () => {
              const names = members.split(",").map((item) => item.trim()).filter(Boolean);
              if (!name.trim() || names.length < 2) return;
              const created = { id: newGoalId(), name: name.trim(), members: names.map((member) => ({ id: newGoalId(), name: member })) };
              session.state.splitGroups.push(created);
              setGroupId(created.id);
              setName("");
              await session.persist();
              refresh();
            }}>Create another group</button>
          </div>
        </>
      )}
    </>
  );
}

function PlanScreen({ session, refresh, page, setPage, onLock }: { session: LedgerSession; refresh: () => void; page: PlanPage; setPage: (page: PlanPage) => void; onLock: () => Promise<void> }) {
  const month = yearMonthContaining(nowIso());
  if (page !== "hub") {
    return (
      <>
        <button className="ghost back-link" onClick={() => setPage("hub")}>‹ Plan</button>
        {page === "budget" ? <BudgetForm session={session} refresh={refresh} /> : null}
        {page === "cards" ? <CardsForm session={session} refresh={refresh} /> : null}
        {page === "income" ? <IncomeForm session={session} refresh={refresh} /> : null}
        {page === "days" ? <SpendByDay session={session} /> : null}
        {page === "methods" ? <SpendByMethod session={session} /> : null}
        {page === "goals" ? <GoalsForm session={session} refresh={refresh} /> : null}
        {page === "import" ? <ImportForm session={session} refresh={refresh} /> : null}
        {page === "settings" ? <SettingsForm session={session} refresh={refresh} onLock={onLock} onImport={() => setPage("import")} /> : null}
      </>
    );
  }
  const income = session.state.incomeSources.reduce((sum, item) => sum + item.monthlyPaise, 0) || summarizeMonth(session.visibleTransactions(), month).incomePaise;
  return (
    <>
      <p className="eyebrow">Budgets, cards, and backups</p>
      <h1>Plan</h1>
      <h2>Saving for</h2>
      <button className="card listrow" onClick={() => setPage("goals")}>
        <div>
          <strong>{session.state.goals[0]?.name ?? "Start saving for something"}</strong>
          <p>{session.state.goals[0] ? `${displayPaise(session.state.goals[0].currentSavedPaise)} of ${displayPaise(session.state.goals[0].targetPaise)}` : "A trip, a phone, a cushion for a bad month."}</p>
        </div>
        <span>›</span>
      </button>
      <h2>Manage your money</h2>
      <div className="card plan-grid">
        <PlanRow icon={<WalletIcon size={16} />} label="Monthly budget" value={session.state.budgets.find((item) => item.month.month === month.month)?.overallLimitPaise ?? undefined} onClick={() => setPage("budget")} />
        <PlanRow icon={<CardIcon size={16} />} label="Credit cards" valueLabel={session.state.creditCards.length ? `${session.state.creditCards.length} cards` : "Add a card"} onClick={() => setPage("cards")} />
        <PlanRow icon={<ArrowDownLeftIcon size={16} />} label="Income sources" valueLabel={income ? `${displayPaise(income)} a month` : "None yet"} onClick={() => setPage("income")} />
        <PlanRow icon={<ChartIcon size={16} />} label="Spending by day" onClick={() => setPage("days")} />
        <PlanRow icon={<CardIcon size={16} />} label="Spending by card" onClick={() => setPage("methods")} />
        <PlanRow icon={<UploadIcon size={16} />} label="Import statement" valueLabel="CSV, Excel, PDF" onClick={() => setPage("import")} />
        <PlanRow icon={<SlidersIcon size={16} />} label="Settings" onClick={() => setPage("settings")} />
      </div>
    </>
  );
}

function PlanRow({ icon, label, value, valueLabel, onClick }: { icon?: React.ReactNode; label: string; value?: number; valueLabel?: string; onClick: () => void }) {
  return (
    <button className="listrow" onClick={onClick}>
      <span className="plan-row-left">
        {icon ? <span className="plan-ico">{icon}</span> : null}
        <span>{label}</span>
      </span>
      <span className="plan-row-right">
        <span className="caption">{valueLabel ?? (value != null ? displayPaise(value) : "")}</span>
        <ChevronRightIcon size={15} />
      </span>
    </button>
  );
}

function AddSheet({ session, refresh, onClose }: { session: LedgerSession; refresh: () => void; onClose: () => void }) {
  const [mode, setMode] = useState<"quick" | "manual" | "import">("quick");
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");
  const cards = session.state.creditCards;
  const cardMatch = text.trim() ? matchCard(text, cards) : null;
  const preview = text.trim() ? parseTypedPayment(cardMatch?.rest ?? text, nowIso(), new CategoryCatalog(session.state.categories)) : null;
  const categoryName = preview ? session.state.categories.find((item) => item.id === preview.categoryID)?.name ?? preview.categoryID : "";
  const quickCard = preview
    ? cardMatch?.card ?? (preview.paymentMethod === "Credit Card" && cards.length === 1 ? cards[0] : null)
    : null;

  const submitQuick = async () => {
    if (!preview) { setMessage("Type a shop and an amount, for example uber 340 yesterday."); return; }
    const outcome = session.addManual({
      amountPaise: preview.amountPaise,
      currencyCode: "INR",
      merchant: preview.merchant,
      categoryID: preview.categoryID,
      transactionType: preview.transactionType,
      paymentMethod: quickCard ? "Credit Card" : preview.paymentMethod,
      cardLast4: quickCard?.last4 ?? null,
      transactionDate: preview.transactionDate,
      notes: null,
    });
    if (outcome.kind === "rejected") { setMessage(outcome.reason); return; }
    await session.persist();
    refresh();
    onClose();
  };

  return (
    <div className="sheet" onClick={onClose}>
      <div className="panel" onClick={(event) => event.stopPropagation()}>
        <div className="handle" />
        <div className="sheet-head">
          <h2>Add a payment</h2>
          <button className="iconbtn" onClick={onClose} aria-label="Close"><XIcon size={16} /></button>
        </div>
        <div className="segmented" role="tablist" aria-label="Entry mode">
          <button type="button" role="tab" aria-selected={mode === "quick"} className={mode === "quick" ? "active" : ""} onClick={() => { setMode("quick"); setMessage(""); }}>
            Quick type
          </button>
          <button type="button" role="tab" aria-selected={mode === "manual"} className={mode === "manual" ? "active" : ""} onClick={() => { setMode("manual"); setMessage(""); }}>
            Manual
          </button>
          <button type="button" role="tab" aria-selected={mode === "import"} className={mode === "import" ? "active" : ""} onClick={() => { setMode("import"); setMessage(""); }}>
            Import
          </button>
        </div>

        {mode === "quick" ? (
          <div>
            {preview ? (
              <div className="inset split" style={{ marginBottom: 10 }}>
                <div>
                  <strong>{preview.merchant}</strong>
                  <p>{categoryName}{quickCard ? <> · <span className="card-chip-inline"><CardIcon size={12} /> {quickCard.name} ··{quickCard.last4}</span></> : null}</p>
                </div>
                <div style={{ textAlign: "right" }}><strong>{displayPaise(preview.amountPaise)}</strong><p>{preview.dateLabel}</p></div>
              </div>
            ) : null}
            <div className="composer">
              <input
                autoFocus
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") void submitQuick(); }}
                placeholder="Dinner at Toit 1450 yesterday"
              />
              <button className="send" onClick={() => void submitQuick()} aria-label="Save payment">↑</button>
            </div>
            <p className="caption" style={{ marginTop: 10 }}>
              Type a merchant, amount, and optional date — e.g. <em>Uber 340 yesterday</em> or <em>Salary 85000</em>.
              {cards.length > 0 ? <> Mention a card name or last 4 digits to put it on that card — e.g. <em>Amazon 899 on {cards[0].last4}</em>.</> : null}
            </p>
          </div>
        ) : null}

        {mode === "manual" ? <ManualFields session={session} refresh={refresh} onSaved={onClose} /> : null}

        {mode === "import" ? (
          <div>
            <p className="caption">Import a CSV, Excel, or PDF statement. The file is read locally in your browser.</p>
            <StatementPicker session={session} refresh={refresh} onImported={onClose} />
          </div>
        ) : null}

        {message ? <p className="warn">{message}</p> : null}
      </div>
    </div>
  );
}

function ManualFields({ session, refresh, onSaved }: { session: LedgerSession; refresh: () => void; onSaved: () => void }) {
  const [type, setType] = useState<TransactionType>("Expense");
  const [method, setMethod] = useState<PaymentMethod>("UPI");
  const [cardLast4, setCardLast4] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [merchant, setMerchant] = useState("");
  const todayParts = indiaParts(nowIso());
  const defaultDate = `${todayParts.year}-${String(todayParts.month).padStart(2, "0")}-${String(todayParts.day).padStart(2, "0")}`;
  const [date, setDate] = useState(defaultDate);
  const [categoryID, setCategoryID] = useState<string>(CategoryID.food);
  const [error, setError] = useState("");
  const categories = session.state.categories.filter((item) => item.group === "consumption" || item.isCustom);

  const save = async () => {
    const paise = parsePaise(amount);
    if (paise == null || paise <= 0) { setError("Enter a valid amount greater than 0."); return; }
    const [yyyy, mm, dd] = date.split("-");
    const parsed = yyyy && mm && dd ? parseBankDate(`${dd}-${mm}-${yyyy}`) : parseBankDate(date);
    if (!parsed) { setError("Pick a valid date."); return; }
    setError("");
    session.addManual({
      amountPaise: paise,
      currencyCode: "INR",
      merchant: merchant.trim() || "Payment",
      categoryID,
      transactionType: type,
      paymentMethod: method,
      cardLast4: method === "Credit Card" ? cardLast4 : null,
      transactionDate: parsed,
      notes: null,
    });
    await session.persist();
    refresh();
    onSaved();
  };

  return (
    <div className="manual-form">
      <div className="settings-field">
        <label>Type</label>
        <div className="wrap">
          {(["Expense", "Income", "Transfer", "Investment", "Refund"] as TransactionType[]).map((item) => (
            <button key={item} type="button" className={`pill ${type === item ? "active" : ""}`} onClick={() => setType(item)}>{item}</button>
          ))}
        </div>
      </div>

      <div className="settings-grid-2">
        <div className="settings-field">
          <label htmlFor="manual-amount">Amount (₹)</label>
          <input
            id="manual-amount"
            inputMode="decimal"
            autoFocus
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="0.00"
          />
        </div>
        <div className="settings-field">
          <label htmlFor="manual-date">Date</label>
          <input
            id="manual-date"
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
      </div>

      <div className="settings-field">
        <label htmlFor="manual-merchant">Shop or description</label>
        <input
          id="manual-merchant"
          value={merchant}
          onChange={(event) => {
            setMerchant(event.target.value);
            const classified = classifyMerchant(event.target.value, new CategoryCatalog(session.state.categories), () => null);
            if (classified.isCertain) setCategoryID(classified.categoryID);
          }}
          placeholder="e.g. Swiggy, Uber, Electricity bill"
        />
      </div>

      <div className="settings-grid-2">
        <div className="settings-field">
          <label htmlFor="manual-method">Paid with</label>
          <MethodSelect
            session={session}
            id="manual-method"
            method={method}
            cardLast4={cardLast4}
            onChange={(nextMethod, nextCard) => { setMethod(nextMethod); setCardLast4(nextCard); }}
          />
        </div>
        <div className="settings-field">
          <label htmlFor="manual-category">Category</label>
          <select id="manual-category" value={categoryID} onChange={(event) => setCategoryID(event.target.value)}>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </div>
      </div>

      {error ? <p className="warn" style={{ margin: 0 }}>{error}</p> : null}
      <button className="primary" onClick={() => void save()}>Save payment</button>
    </div>
  );
}

function EditSheet({ session, transaction, refresh, onClose }: { session: LedgerSession; transaction: Transaction; refresh: () => void; onClose: () => void }) {
  const [amount, setAmount] = useState(String(transaction.amountPaise / 100));
  const [merchant, setMerchant] = useState(transaction.merchant);
  const [date, setDate] = useState(formatIndiaDate(transaction.transactionDate));
  const [categoryID, setCategoryID] = useState(transaction.categoryID);
  const [method, setMethod] = useState<PaymentMethod>(transaction.paymentMethod);
  const [cardLast4, setCardLast4] = useState<string | null>(transaction.cardLast4);
  return (
    <div className="sheet" onClick={onClose}>
      <div className="panel" onClick={(event) => event.stopPropagation()}>
        <div className="handle" />
        <h2>Edit payment</h2>
        <Field label="Amount (₹)">
          <input value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Field label="Shop or description">
          <input value={merchant} onChange={(event) => setMerchant(event.target.value)} />
        </Field>
        <Field label="Date (DD-MM-YYYY)">
          <input value={date} onChange={(event) => setDate(event.target.value)} />
        </Field>
        <Field label="Paid with">
          <MethodSelect
            session={session}
            id="edit-method"
            method={method}
            cardLast4={cardLast4}
            onChange={(nextMethod, nextCard) => { setMethod(nextMethod); setCardLast4(nextCard); }}
          />
        </Field>
        <div className="wrap">{session.state.categories.map((category) => <button key={category.id} className={`pill ${categoryID === category.id ? "active" : ""}`} onClick={() => setCategoryID(category.id)}>{category.name}</button>)}</div>
        <button className="primary" onClick={async () => {
          const paise = parsePaise(amount);
          const parsed = parseBankDate(date);
          if (paise == null || !parsed) return;
          session.updateTransaction(transaction.id, {
            amountPaise: paise,
            merchant,
            categoryID,
            transactionDate: parsed,
            paymentMethod: method,
            cardLast4: method === "Credit Card" ? cardLast4 : method === transaction.paymentMethod ? transaction.cardLast4 : null,
          });
          await session.persist();
          refresh();
          onClose();
        }}>Save changes</button>
        <button className="primary danger" onClick={async () => {
          if (!window.confirm("Delete this payment?")) return;
          session.deleteTransaction(transaction.id);
          await session.persist();
          refresh();
          onClose();
        }}>Delete</button>
      </div>
    </div>
  );
}

function BudgetForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const month = yearMonthContaining(nowIso());
  const stored = session.state.budgets.find((item) => item.month.year === month.year && item.month.month === month.month);
  const [overall, setOverall] = useState(stored?.overallLimitPaise != null ? String(Math.trunc(stored.overallLimitPaise / 100)) : "");
  const progress = stored ? budgetProgress(session.visibleTransactions(), stored) : [];
  const figures = summarizeMonth(session.visibleTransactions(), month);
  return (
    <div className="card">
      <h2>Monthly budget</h2>
      <p>{displayPaise(figures.consumptionExpensePaise)} spent{stored?.overallLimitPaise ? ` of ${displayPaise(stored.overallLimitPaise)}` : ""}</p>
      <Field label="Overall monthly limit (₹)">
        <input value={overall} onChange={(event) => setOverall(event.target.value)} placeholder="e.g. 60000" />
      </Field>
      <button className="primary" onClick={async () => {
        const paise = overall.trim() ? parsePaise(overall) : null;
        session.state.budgets = session.state.budgets.filter((item) => !(item.month.year === month.year && item.month.month === month.month));
        if (paise && paise > 0) session.state.budgets.push({ month, currencyCode: "INR", overallLimitPaise: paise, categories: stored?.categories ?? [] });
        await session.persist();
        refresh();
      }}>Save budget</button>
      {progress.map((item) => <p key={item.name}>{item.name}: {displayPaise(item.spentPaise)} of {displayPaise(item.limitPaise)}</p>)}
    </div>
  );
}

type CardDraft = { name: string; last4: string; limit: string; billingDay: string };

function validateCardDraft(draft: CardDraft, cards: CreditCardAccount[], editingId: string | null): string | null {
  if (!/^[0-9]{4}$/.test(draft.last4.trim())) return "Enter exactly 4 digits for the card number.";
  const limitPaise = parsePaise(draft.limit);
  if (limitPaise == null || limitPaise <= 0) return "Enter a credit limit greater than 0.";
  const day = Number(draft.billingDay);
  if (!Number.isInteger(day) || day < 1 || day > 28) return "Bill date must be a day between 1 and 28.";
  if (cards.some((card) => card.last4 === draft.last4.trim() && card.id !== editingId)) return "A card ending in these digits already exists.";
  return null;
}

function CardDraftFields({ idPrefix, draft, setDraft }: { idPrefix: string; draft: CardDraft; setDraft: (draft: CardDraft) => void }) {
  return (
    <>
      <div className="settings-field">
        <label htmlFor={`${idPrefix}-name`}>Card name</label>
        <input id={`${idPrefix}-name`} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="e.g. ICICI Amazon Pay" />
      </div>
      <div className="settings-grid-2">
        <div className="settings-field">
          <label htmlFor={`${idPrefix}-last4`}>Last 4 digits</label>
          <input id={`${idPrefix}-last4`} inputMode="numeric" maxLength={4} value={draft.last4} onChange={(event) => setDraft({ ...draft, last4: event.target.value.replace(/[^0-9]/g, "") })} placeholder="1234" />
        </div>
        <div className="settings-field">
          <label htmlFor={`${idPrefix}-day`}>Bill generated on (day)</label>
          <input id={`${idPrefix}-day`} inputMode="numeric" value={draft.billingDay} onChange={(event) => setDraft({ ...draft, billingDay: event.target.value.replace(/[^0-9]/g, "") })} placeholder="1–28" />
        </div>
      </div>
      <div className="settings-field">
        <label htmlFor={`${idPrefix}-limit`}>Credit limit (₹)</label>
        <input id={`${idPrefix}-limit`} inputMode="decimal" value={draft.limit} onChange={(event) => setDraft({ ...draft, limit: event.target.value })} placeholder="e.g. 200000" />
      </div>
    </>
  );
}

function CardsForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const emptyDraft: CardDraft = { name: "", last4: "", limit: "", billingDay: "1" };
  const [adding, setAdding] = useState(session.state.creditCards.length === 0);
  const [draft, setDraft] = useState<CardDraft>(emptyDraft);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<CardDraft>(emptyDraft);
  const [editError, setEditError] = useState("");
  const [editTxnId, setEditTxnId] = useState<string | null>(null);

  const cards = session.state.creditCards;
  const now = nowIso();
  const month = yearMonthContaining(now);
  const knownLast4 = new Set(cards.map((card) => card.last4));
  const visible = session.visibleTransactions();
  const untagged = visible
    .filter((txn) => txn.paymentMethod === "Credit Card" && (!txn.cardLast4 || !knownLast4.has(txn.cardLast4)) && yearMonthContains(month, txn.transactionDate))
    .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));

  const cycles = cards.map((card) => {
    const cycle = cardCycle(card.billingDay, now);
    const spent = session.cardSpendPaise(card.last4, cycle.startMs, cycle.endMs);
    return { card, cycle, spent };
  });
  const totalLimit = cards.reduce((sum, card) => sum + card.limitPaise, 0);
  const totalSpent = cycles.reduce((sum, item) => sum + item.spent, 0);
  const totalUtil = totalLimit > 0 ? Math.round((totalSpent / totalLimit) * 100) : 0;
  const editTxn = editTxnId ? visible.find((txn) => txn.id === editTxnId) ?? null : null;

  const addCard = async () => {
    const problem = validateCardDraft(draft, cards, null);
    if (problem) { setError(problem); return; }
    session.state.creditCards.push({
      id: newGoalId(),
      name: draft.name.trim() || "Card",
      last4: draft.last4.trim(),
      limitPaise: parsePaise(draft.limit) ?? 0,
      billingDay: Number(draft.billingDay),
    });
    await session.persist();
    setDraft(emptyDraft);
    setError("");
    setAdding(false);
    refresh();
  };

  const saveEdit = async (card: CreditCardAccount) => {
    const problem = validateCardDraft(editDraft, cards, card.id);
    if (problem) { setEditError(problem); return; }
    const nextLast4 = editDraft.last4.trim();
    if (nextLast4 !== card.last4) {
      for (const txn of session.repository.all().filter((item) => item.cardLast4 === card.last4)) {
        session.updateTransaction(txn.id, { cardLast4: nextLast4 });
      }
    }
    card.name = editDraft.name.trim() || "Card";
    card.last4 = nextLast4;
    card.limitPaise = parsePaise(editDraft.limit) ?? card.limitPaise;
    card.billingDay = Number(editDraft.billingDay);
    await session.persist();
    setEditingId(null);
    setEditError("");
    refresh();
  };

  const removeCard = async (card: CreditCardAccount) => {
    if (!window.confirm(`Remove ${card.name} ··${card.last4}? Its payments stay in your ledger.`)) return;
    session.state.creditCards = session.state.creditCards.filter((item) => item.id !== card.id);
    await session.persist();
    setOpenId(null);
    refresh();
  };

  const tagPayment = async (txnId: string, last4: string) => {
    session.updateTransaction(txnId, { paymentMethod: "Credit Card", cardLast4: last4 });
    await session.persist();
    refresh();
  };

  return (
    <div className="cc-page">
      <div className="card">
        <div className="split">
          <h2 style={{ margin: 0 }}>Credit cards</h2>
          <button className={adding ? "ghost-btn" : "primary small"} onClick={() => { setAdding(!adding); setError(""); }}>
            {adding ? <><XIcon size={14} /> Cancel</> : <><PlusIcon size={14} /> Add card</>}
          </button>
        </div>
        <p className="caption">Only the last 4 digits are stored. Payments you put on a card count towards its current bill.</p>

        {cards.length > 0 ? (
          <div className="cc-summary">
            <div><span>Current bills</span><strong>{displayPaise(totalSpent)}</strong></div>
            <div><span>Total limit</span><strong>{compact(totalLimit)}</strong></div>
            <div><span>Used</span><strong className={utilClass(totalUtil)}>{totalUtil}%</strong></div>
          </div>
        ) : null}

        {adding ? (
          <div className="cc-form">
            <CardDraftFields idPrefix="cc-new" draft={draft} setDraft={setDraft} />
            {error ? <p className="warn" style={{ margin: 0 }}>{error}</p> : null}
            <button className="primary" onClick={() => void addCard()}>Save card</button>
          </div>
        ) : null}

        {cards.length === 0 && !adding ? <p className="caption">No cards yet. Add one to track its bill and limit.</p> : null}

        <div className="cc-grid">
          {cycles.map(({ card, cycle, spent }, index) => {
            const pct = card.limitPaise > 0 ? Math.min(100, Math.round((spent / card.limitPaise) * 100)) : 0;
            const open = openId === card.id;
            const cardTxns = visible
              .filter((txn) => txn.cardLast4 === card.last4)
              .filter((txn) => { const at = Date.parse(txn.transactionDate); return at >= cycle.startMs && at <= cycle.endMs; })
              .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
            return (
              <div key={card.id} className={`cc-item ${open ? "open" : ""}`}>
                <button
                  type="button"
                  className={`cc-face cc-theme-${index % 4}`}
                  aria-expanded={open}
                  onClick={() => { setOpenId(open ? null : card.id); setEditingId(null); }}
                >
                  <div className="cc-top">
                    <span className="cc-name">{card.name}</span>
                    <span className="cc-chip" aria-hidden="true" />
                  </div>
                  <div className="cc-number">•••• •••• •••• {card.last4}</div>
                  <div className="cc-spend">
                    <div>
                      <span className="cc-label">This bill</span>
                      <strong>{displayPaise(spent)}</strong>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <span className="cc-label">Available</span>
                      <strong>{compact(Math.max(0, card.limitPaise - spent))}</strong>
                    </div>
                  </div>
                  <div className="cc-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${pct}% of limit used`}>
                    <span className={utilClass(pct)} style={{ width: `${Math.max(pct, spent > 0 ? 2 : 0)}%` }} />
                  </div>
                  <div className="cc-foot">
                    <span>{pct}% of {compact(card.limitPaise)}</span>
                    <span>Bill on {cycle.dueLabel}</span>
                  </div>
                </button>

                {open ? (
                  <div className="cc-detail">
                    {editingId === card.id ? (
                      <div className="cc-form">
                        <CardDraftFields idPrefix={`cc-edit-${card.id}`} draft={editDraft} setDraft={setEditDraft} />
                        {editError ? <p className="warn" style={{ margin: 0 }}>{editError}</p> : null}
                        <div className="cc-actions">
                          <button className="primary small" onClick={() => void saveEdit(card)}><CheckIcon size={14} /> Save</button>
                          <button className="ghost-btn" onClick={() => { setEditingId(null); setEditError(""); }}>Cancel</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="cc-actions">
                          <button className="ghost-btn" onClick={() => {
                            setEditingId(card.id);
                            setEditError("");
                            setEditDraft({ name: card.name, last4: card.last4, limit: String(card.limitPaise / 100), billingDay: String(card.billingDay) });
                          }}><EditIcon size={14} /> Edit</button>
                          <button className="ghost-btn danger-text" onClick={() => void removeCard(card)}><XIcon size={14} /> Remove</button>
                        </div>
                        <p className="cc-subhead">Since {cycle.startLabel} · {cardTxns.length} payment{cardTxns.length === 1 ? "" : "s"}</p>
                        {cardTxns.length === 0 ? (
                          <p className="caption">Nothing on this card in the current bill yet. Choose this card under "Paid with" when you add a payment.</p>
                        ) : (
                          <div className="cc-txns">
                            {cardTxns.slice(0, 8).map((txn) => (
                              <button key={txn.id} type="button" className="cc-txn" onClick={() => setEditTxnId(txn.id)}>
                                <span className="grow">
                                  <strong>{txn.merchant}</strong>
                                  <span className="caption">{formatIndiaDate(txn.transactionDate)} · {session.state.categories.find((item) => item.id === txn.categoryID)?.name ?? txn.categoryID}</span>
                                </span>
                                <strong className={txn.flags.countsAsConsumptionExpense ? "" : "pos"}>
                                  {txn.flags.countsAsConsumptionExpense ? "" : "+"}{displayPaise(txn.amountPaise)}
                                </strong>
                              </button>
                            ))}
                            {cardTxns.length > 8 ? <p className="caption">+{cardTxns.length - 8} more in Payments (filter by this card).</p> : null}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {cards.length > 0 && untagged.length > 0 ? (
        <div className="card">
          <h2>Which card was this?</h2>
          <p className="caption">{untagged.length} credit card payment{untagged.length === 1 ? "" : "s"} this month aren't linked to a card yet. Pick a card to count it in that bill.</p>
          <div className="cc-txns">
            {untagged.slice(0, 6).map((txn) => (
              <div key={txn.id} className="cc-untagged">
                <span className="grow">
                  <strong>{txn.merchant}</strong>
                  <span className="caption">{formatIndiaDate(txn.transactionDate)} · {displayPaise(txn.amountPaise)}</span>
                </span>
                <div className="wrap">
                  {cards.map((card) => (
                    <button key={card.id} className="pill card-pill" onClick={() => void tagPayment(txn.id, card.last4)}>
                      ··{card.last4}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {editTxn ? <EditSheet session={session} transaction={editTxn} refresh={refresh} onClose={() => setEditTxnId(null)} /> : null}
    </div>
  );
}

function utilClass(pct: number): string {
  if (pct >= 75) return "util-high";
  if (pct >= 30) return "util-mid";
  return "util-low";
}

function IncomeForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  return (
    <div className="card">
      <h2>Income sources</h2>
      <Field label="Income source">
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Salary" />
      </Field>
      <Field label="Monthly amount (₹)">
        <input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Monthly amount" />
      </Field>
      <button className="primary" onClick={async () => {
        const paise = parsePaise(amount);
        if (!name.trim() || paise == null) return;
        session.state.incomeSources.push({ id: newGoalId(), name: name.trim(), monthlyPaise: paise });
        await session.persist();
        refresh();
      }}>Add income source</button>
      {session.state.incomeSources.map((item) => <p key={item.id}>{item.name} · {displayPaise(item.monthlyPaise)}</p>)}
    </div>
  );
}

function LentForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [person, setPerson] = useState("");
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<"lent" | "borrowed">("lent");
  return (
    <div className="card">
      <h2>Lent and borrowed</h2>
      <div className="wrap">
        <button className={`pill ${direction === "lent" ? "active" : ""}`} onClick={() => setDirection("lent")}>Lent</button>
        <button className={`pill ${direction === "borrowed" ? "active" : ""}`} onClick={() => setDirection("borrowed")}>Borrowed</button>
      </div>
      <Field label="Person">
        <input value={person} onChange={(event) => setPerson(event.target.value)} placeholder="Person" />
      </Field>
      <Field label="Amount (₹)">
        <input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Amount" />
      </Field>
      <button className="primary" onClick={async () => {
        const paise = parsePaise(amount);
        if (!person.trim() || paise == null) return;
        session.state.lentBorrowed.push({ id: newGoalId(), person: person.trim(), amountPaise: paise, direction, note: null, settled: false });
        await session.persist();
        refresh();
      }}>Save</button>
      {session.state.lentBorrowed.map((item) => (
        <div key={item.id} className="split">
          <span>{item.person} · {item.direction} {displayPaise(item.amountPaise)}{item.settled ? " · settled" : ""}</span>
          {!item.settled ? <button className="ghost" onClick={async () => { item.settled = true; await session.persist(); refresh(); }}>Settle</button> : null}
        </div>
      ))}
    </div>
  );
}

function SpendByDay({ session }: { session: LedgerSession }) {
  const month = yearMonthContaining(nowIso());
  const pace = monthPace(session.visibleTransactions(), month, nowIso(), null);
  return (
    <div className="card">
      <h2>Spending by day</h2>
      {pace.cumulative.map((value, index) => {
        const previous = index === 0 ? 0 : pace.cumulative[index - 1];
        const daySpend = value - previous;
        if (daySpend <= 0) return null;
        return <div key={index} className="split"><span>{index + 1} {MONTHS[month.month - 1].slice(0, 3)}</span><strong>{displayPaise(daySpend)}</strong></div>;
      })}
    </div>
  );
}

function SpendByMethod({ session }: { session: LedgerSession }) {
  const month = yearMonthContaining(nowIso());
  const methods = methodSpend(session.visibleTransactions(), (iso) => yearMonthContains(month, iso));
  return (
    <div className="card">
      <h2>Spending by method</h2>
      {methods.map((item) => <div key={item.method} className="split"><span>{item.method}</span><strong>{displayPaise(item.paise)}</strong></div>)}
    </div>
  );
}

function TripsForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [name, setName] = useState("");
  const [budget, setBudget] = useState("");
  return (
    <div className="card">
      <h2>Trips</h2>
      <Field label="Trip name">
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Goa trip" />
      </Field>
      <Field label="Trip budget (₹)">
        <input value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="Trip budget" />
      </Field>
      <button className="primary" onClick={async () => {
        const paise = parsePaise(budget);
        if (!name.trim() || paise == null) return;
        session.state.trips.push({ id: newGoalId(), name: name.trim(), budgetPaise: paise });
        await session.persist();
        refresh();
      }}>Plan trip</button>
      {session.state.trips.map((trip) => <p key={trip.id}>{trip.name} · {displayPaise(trip.budgetPaise)}</p>)}
    </div>
  );
}

function GoalsForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [saved, setSaved] = useState("");
  return (
    <div className="card">
      <h2>Saving for</h2>
      <Field label="Goal name">
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Goal" />
      </Field>
      <Field label="Target amount (₹)">
        <input value={target} onChange={(event) => setTarget(event.target.value)} placeholder="Target" />
      </Field>
      <button className="primary" onClick={async () => {
        const targetPaise = parsePaise(target);
        if (targetPaise == null) return;
        session.state.goals.push({ id: newGoalId(), kind: "Custom", name: name.trim() || "Goal", targetPaise, currentSavedPaise: 0, targetDate: null, monthlyContributionPaise: 0 });
        await session.persist();
        refresh();
      }}>Add goal</button>
      {session.state.goals.map((goal) => (
        <div key={goal.id}>
          <p>{goal.name}: {displayPaise(goal.currentSavedPaise)} / {displayPaise(goal.targetPaise)}</p>
          <div className="bar"><span style={{ width: `${Math.min(100, Math.trunc((goal.currentSavedPaise * 100) / Math.max(1, goal.targetPaise)))}%` }} /></div>
          <Field label="Add saved amount (₹)">
            <input value={saved} onChange={(event) => setSaved(event.target.value)} placeholder="Add saved amount" />
          </Field>
          <button className="ghost" onClick={async () => {
            const paise = parsePaise(saved);
            if (paise == null) return;
            goal.currentSavedPaise += paise;
            setSaved("");
            await session.persist();
            refresh();
          }}>Add to goal</button>
        </div>
      ))}
    </div>
  );
}

function StatementPicker({ session, refresh, onImported }: { session: LedgerSession; refresh: () => void; onImported?: () => void }) {
  const [fileName, setFileName] = useState("");
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [included, setIncluded] = useState<Set<number>>(new Set());
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<StatementPreview | null>(null);
  return (
    <div>
      <div className="dropzone">
        <strong>CSV, Excel, or PDF</strong>
        <span className="caption">Read on this computer. Scanned image PDFs need a CSV or Excel export instead.</span>
        <input type="file" accept=".csv,.txt,.xlsx,.xls,.ods,.pdf,text/csv,text/plain,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={async (event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          const buffer = new Uint8Array(await file.arrayBuffer());
          setFileName(file.name);
          setBytes(buffer);
          try {
            const next = previewStatementFile(file.name, buffer, session.pipeline);
            setPreview(next);
            setIncluded(new Set(readyRowNumbers(next)));
            setMessage(next.fileIssues[0] ?? `${next.rows.length} row(s) found in ${file.name}.`);
          } catch (reason) {
            setPreview(null);
            setIncluded(new Set());
            setMessage(reason instanceof Error ? reason.message : "This statement could not be read.");
          }
        }} />
      </div>
      {preview?.rows.map((row) => (
        <label key={row.rowNumber} className="txn">
          <input type="checkbox" checked={included.has(row.rowNumber)} disabled={row.duplicateOf != null || row.statementRow == null} onChange={() => {
            const next = new Set(included);
            if (next.has(row.rowNumber)) next.delete(row.rowNumber); else next.add(row.rowNumber);
            setIncluded(next);
          }} />
          <span className="grow">{row.suggestedMerchant ?? `Row ${row.rowNumber}`} {row.amountPaise != null ? displayPaise(row.amountPaise) : ""}{row.duplicateOf ? " · already saved" : ""}{row.needsConfirmation ? " · confirm" : ""}</span>
        </label>
      ))}
      {preview?.mapping ? <button className="primary" onClick={async () => {
        if (!bytes) return;
        const outcomes = commitStatementFile(fileName, bytes, preview.mapping!, included, session.pipeline);
        await session.persist();
        refresh();
        setMessage(`Saved ${outcomes.filter((item) => item.kind === "confirmed").length} row(s).`);
        onImported?.();
      }}>Save selected rows</button> : null}
      {message ? <p>{message}</p> : null}
    </div>
  );
}

function ImportForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  return (
    <div className="card">
      <h2>Import a statement</h2>
      <p>Choose a CSV, Excel, or text PDF from your bank. The file is parsed on this computer and is not uploaded.</p>
      <StatementPicker session={session} refresh={refresh} />
    </div>
  );
}

function TaxForm() {
  const [salary, setSalary] = useState("1275000");
  const [d80c, setD80c] = useState("150000");
  const result = useMemo(() => compareTaxRegimes({
    annualSalaryPaise: parsePaise(salary) ?? 0,
    otherIncomePaise: 0,
    deduction80CPaise: parsePaise(d80c) ?? 0,
    deduction80DPaise: 0,
    hraExemptionPaise: 0,
    homeLoanInterestPaise: 0,
  }), [salary, d80c]);
  return (
    <div className="card">
      <h2>Tax estimator, FY 2026-27</h2>
      <p>Estimate only. Not tax advice.</p>
      <Field label="Annual salary (₹)">
        <input value={salary} onChange={(event) => setSalary(event.target.value)} placeholder="Annual salary" />
      </Field>
      <Field label="Section 80C deduction (₹, old regime)">
        <input value={d80c} onChange={(event) => setD80c(event.target.value)} placeholder="80C, old regime" />
      </Field>
      <p>New regime: {displayPaise(result.newRegime.totalPaise)}</p>
      <p>Old regime: {displayPaise(result.oldRegime.totalPaise)}</p>
    </div>
  );
}

function DepositForm() {
  const [principal, setPrincipal] = useState("100000");
  const [monthly, setMonthly] = useState("5000");
  const [rate, setRate] = useState("6.50");
  const [months, setMonths] = useState("12");
  const rateBps = Math.round(Number(rate) * 100);
  const fd = estimateFixedDeposit(parsePaise(principal) ?? 0, rateBps, Number(months) || 0);
  const rd = estimateRecurringDeposit(parsePaise(monthly) ?? 0, rateBps, Number(months) || 0);
  return (
    <div className="card">
      <h2>FD and RD calculator</h2>
      <Field label="FD principal (₹)">
        <input value={principal} onChange={(event) => setPrincipal(event.target.value)} placeholder="FD principal" />
      </Field>
      <Field label="RD monthly deposit (₹)">
        <input value={monthly} onChange={(event) => setMonthly(event.target.value)} placeholder="RD monthly" />
      </Field>
      <Field label="Annual interest rate (%)">
        <input value={rate} onChange={(event) => setRate(event.target.value)} placeholder="Annual rate %" />
      </Field>
      <Field label="Duration (months)">
        <input value={months} onChange={(event) => setMonths(event.target.value)} placeholder="Months" />
      </Field>
      <p>FD maturity estimate {displayPaise(fd)}</p>
      <p>RD maturity estimate {displayPaise(rd)}</p>
    </div>
  );
}

function SettingsForm({ session, refresh, onLock, onImport }: { session: LedgerSession; refresh: () => void; onLock: () => Promise<void>; onImport: () => void }) {
  const [category, setCategory] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<Uint8Array | null>(null);
  const [pendingName, setPendingName] = useState("");
  const [categoryMessage, setCategoryMessage] = useState("");
  const month = yearMonthContaining(nowIso());
  return (
    <div className="settings-stack">
      <div className="card">
        <h2>Settings</h2>
        <p className="settings-hint">Your account is signed in and your ledger syncs to Supabase.</p>
        <label className="settings-toggle">
          <div>
            <strong>Show sample data</strong>
            <span>Show only built-in demo transactions (your real entries stay safely hidden until turned off).</span>
          </div>
          <input
            type="checkbox"
            checked={session.state.settings.demoModeEnabled}
            onChange={async (event) => {
              session.setDemoMode(event.target.checked);
              await session.persist();
              refresh();
            }}
          />
        </label>
        <div className="settings-field">
          <label htmlFor="custom-category-input">Add custom category</label>
          <div className="settings-inline">
            <input
              id="custom-category-input"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              placeholder="e.g. Subscriptions, Pets, Books"
            />
            <button
              className="primary"
              onClick={async () => {
                if (!category.trim()) return;
                session.addCustomCategory(category, "consumption");
                setCategory("");
                await session.persist();
                refresh();
              }}
            >
              Add category
            </button>
          </div>
        </div>
        <div className="settings-field" style={{ marginTop: 14 }}>
          <label>Your categories</label>
          {session.state.categories.some((item) => item.isCustom) ? (
            <div className="wrap">
              {session.state.categories.filter((item) => item.isCustom).map((item) => (
                <span key={item.id} className="removable-chip">
                  {item.name}
                  <button
                    type="button"
                    aria-label={`Remove ${item.name}`}
                    title={`Remove ${item.name}`}
                    onClick={async () => {
                      if (!window.confirm(`Remove the "${item.name}" category?`)) return;
                      const problem = session.deleteCustomCategory(item.id);
                      if (problem) { setCategoryMessage(problem); return; }
                      setCategoryMessage(`Removed "${item.name}".`);
                      await session.persist();
                      refresh();
                    }}
                  >
                    <XIcon size={12} />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="settings-hint" style={{ margin: 0 }}>No custom categories yet. Built-in categories can't be removed.</p>
          )}
          {categoryMessage ? <p className="settings-msg">{categoryMessage}</p> : null}
        </div>
      </div>

      <div className="card">
        <h3 className="settings-section-title">Import &amp; Export</h3>
        <p className="settings-hint">Import a bank statement or export {yearMonthLabel(month)} as a CSV spreadsheet.</p>
        <div className="settings-grid-2">
          <button className="primary" onClick={onImport}>Import CSV, Excel, or PDF</button>
          <button
            className="btn-secondary"
            onClick={() => downloadText(`MyMoneyTracker-${yearMonthLabel(month)}.csv`, exportTransactionsCSV(session.visibleTransactions().filter((txn) => yearMonthContains(month, txn.transactionDate))), "text/csv")}
          >
            Export {yearMonthLabel(month)} CSV
          </button>
        </div>
      </div>

      <div className="card">
        <h3 className="settings-section-title">Encrypted Backup &amp; Restore</h3>
        <p className="settings-hint">Backups are encrypted with a passphrase (12+ characters) that is never stored.</p>
        <div className="settings-grid-2">
          <div className="settings-field">
            <label htmlFor="backup-pass">Backup passphrase</label>
            <input
              id="backup-pass"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 12 characters"
            />
          </div>
          <div className="settings-field">
            <label htmlFor="backup-pass-confirm">Repeat passphrase</label>
            <input
              id="backup-pass-confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              placeholder="Confirm passphrase"
            />
          </div>
        </div>
        <button
          className="primary"
          onClick={async () => {
            if (password !== confirm) { setMessage("The backup passphrases do not match."); return; }
            try {
              const archive = await session.exportEncrypted(password);
              downloadText("MyMoneyTracker-backup.llbackup", utf8Text(archive), "application/json");
              setPassword("");
              setConfirm("");
              setMessage("Encrypted backup downloaded. The passphrase is not stored.");
            } catch (reason) {
              setMessage(reason instanceof Error ? reason.message : "Backup failed.");
            }
          }}
        >
          Download encrypted backup
        </button>

        <hr className="settings-divider" />

        <div className="settings-field">
          <label htmlFor="backup-file-input">Restore from backup file{pendingName ? ` (${pendingName})` : ""}</label>
          <input
            id="backup-file-input"
            type="file"
            accept=".llbackup,.json"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              setPending(utf8Bytes(await file.text()));
              setPendingName(file.name);
              setMessage("Enter the backup passphrase above, then choose Merge or Replace.");
            }}
          />
        </div>
        <div className="settings-grid-2">
          <button
            className="btn-secondary"
            disabled={!pending || password.length < 12}
            onClick={async () => {
              if (!pending) return;
              try {
                await session.restore(pending, password, false);
                setMessage("New records were added. Existing records were left as they were.");
                refresh();
              } catch (reason) {
                setMessage(reason instanceof Error ? reason.message : "Restore failed.");
              }
            }}
          >
            Merge new records
          </button>
          <button
            className="primary danger"
            disabled={!pending || password.length < 12}
            onClick={async () => {
              if (!pending || !window.confirm("Replace all existing ledger data with this backup?")) return;
              try {
                await session.restore(pending, password, true);
                setMessage("Ledger data was replaced from backup.");
                refresh();
              } catch (reason) {
                setMessage(reason instanceof Error ? reason.message : "Replace failed.");
              }
            }}
          >
            Replace all data
          </button>
        </div>
        {message ? <p className="settings-msg">{message}</p> : null}
      </div>

      <MfaSettingsCard />

      <div className="card">
        <div className="settings-account-row">
          <div>
            <h3 className="settings-section-title">Session</h3>
            <p className="settings-hint" style={{ marginBottom: 0 }}>Sign out and lock your ledger on this device.</p>
          </div>
          <button className="primary" onClick={() => void onLock()}>Sign out</button>
        </div>
      </div>
    </div>
  );
}

function MfaSettingsCard() {
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    localStatus()
      .then((status) => {
        setEnabled(Boolean(status.mfaEnabled));
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  return (
    <div className="card">
      <div className="settings-account-row" style={{ marginBottom: 8 }}>
        <div>
          <h3 className="settings-section-title">Two-Factor Authentication (MFA)</h3>
          <p className="settings-hint" style={{ marginBottom: 0 }}>
            Protect sign-in with a free 6-digit code from Google Authenticator, Authy, or 1Password.
          </p>
        </div>
        {!loading ? (
          <span className={`mfa-badge ${enabled ? "on" : ""}`}>{enabled ? "Enabled" : "Off"}</span>
        ) : null}
      </div>

      {!enabled && !setup ? (
        <button
          className="primary"
          disabled={loading}
          onClick={async () => {
            try {
              setMessage("");
              const data = await startMfaSetup();
              setSetup(data);
              setCode("");
            } catch (reason) {
              setMessage(reason instanceof Error ? reason.message : "Could not start MFA setup.");
            }
          }}
        >
          Set up authenticator MFA
        </button>
      ) : null}

      {!enabled && setup ? (
        <div className="mfa-setup-box">
          <p className="settings-hint" style={{ marginBottom: 10 }}>
            1. Scan this QR code in your authenticator app (or enter the key manually), then enter the 6-digit code below.
          </p>
          <div className="mfa-qr-row">
            <img
              className="mfa-qr"
              src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(setup.otpauthUri)}`}
              alt="Authenticator QR code"
              width={160}
              height={160}
            />
            <div className="mfa-secret">
              <span>Manual setup key</span>
              <code>{setup.secret}</code>
            </div>
          </div>
          <div className="settings-inline" style={{ marginTop: 12 }}>
            <input
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="Enter 6-digit code"
            />
            <button
              className="primary"
              disabled={code.length !== 6}
              onClick={async () => {
                try {
                  setMessage("");
                  await enableMfa(code);
                  setEnabled(true);
                  setSetup(null);
                  setCode("");
                  setMessage("MFA is now enabled. You will be asked for a 6-digit code on your next sign-in.");
                } catch (reason) {
                  setMessage(reason instanceof Error ? reason.message : "Could not enable MFA.");
                }
              }}
            >
              Verify &amp; enable
            </button>
          </div>
        </div>
      ) : null}

      {enabled ? (
        <div className="settings-inline" style={{ marginTop: 12 }}>
          <input
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="Enter current 6-digit code to disable"
          />
          <button
            className="primary danger"
            disabled={code.length !== 6}
            onClick={async () => {
              try {
                setMessage("");
                await disableMfa(code);
                setEnabled(false);
                setCode("");
                setMessage("MFA has been disabled.");
              } catch (reason) {
                setMessage(reason instanceof Error ? reason.message : "Could not disable MFA.");
              }
            }}
          >
            Disable MFA
          </button>
        </div>
      ) : null}

      {message ? <p className="settings-msg">{message}</p> : null}
    </div>
  );
}

function WrapStory({ session, onClose }: { session: LedgerSession; onClose: () => void }) {
  const wrap = weeklyWrap(session.visibleTransactions(), nowIso());
  const [step, setStep] = useState(0);
  const deltaPaise = wrap.spentPaise - wrap.previousSpentPaise;
  const deltaPct = wrap.previousSpentPaise > 0 ? Math.round((Math.abs(deltaPaise) / wrap.previousSpentPaise) * 100) : null;
  const sharePct = wrap.spentPaise > 0 && wrap.topCategoryPaise > 0 ? Math.round((wrap.topCategoryPaise / wrap.spentPaise) * 100) : 0;
  const dailyAvg = Math.round(wrap.spentPaise / 7);
  const netPaise = wrap.incomePaise - wrap.spentPaise;
  const maxBar = Math.max(wrap.spentPaise, wrap.previousSpentPaise, 1);

  const slides: Array<{
    theme: string;
    tag: string;
    icon: React.ReactNode;
    headline: string;
    metric: string;
    detail: string;
    extra?: React.ReactNode;
  }> = [
    {
      theme: "story-navy",
      tag: "7-day pulse",
      icon: <SparklesIcon size={22} />,
      headline: "This week you spent",
      metric: displayPaise(wrap.spentPaise),
      detail: `Averaging ${displayPaise(dailyAvg)} per day over the last 7 days.`,
    },
    {
      theme: "story-clay",
      tag: "Top category",
      icon: <CategoryIcon category={wrap.topCategoryName ?? "other"} size={22} />,
      headline: wrap.topCategoryName ? `${wrap.topCategoryName} led your week` : "No top category yet",
      metric: wrap.topCategoryName ? displayPaise(wrap.topCategoryPaise) : "₹0",
      detail: wrap.topCategoryName
        ? `Accounted for ${sharePct}% of everything you spent this week.`
        : "Add a few payments to see where most of your week goes.",
    },
    {
      theme: deltaPaise <= 0 ? "story-sage" : "story-amber",
      tag: "Week vs week",
      icon: <TrendingUpIcon size={22} />,
      headline:
        deltaPaise === 0
          ? "Right on pace with last week"
          : deltaPaise < 0
            ? `Down ${deltaPct != null ? `${deltaPct}%` : displayPaise(Math.abs(deltaPaise))} from last week`
            : `Up ${deltaPct != null ? `${deltaPct}%` : displayPaise(deltaPaise)} from last week`,
      metric: displayPaise(wrap.spentPaise),
      detail: `Last week was ${displayPaise(wrap.previousSpentPaise)}.`,
      extra: (
        <div className="story-bars">
          <div className="story-bar-row">
            <span>This week</span>
            <div className="story-bar-track"><i style={{ width: `${Math.max(8, Math.round((wrap.spentPaise / maxBar) * 100))}%` }} /></div>
            <strong>{compact(wrap.spentPaise)}</strong>
          </div>
          <div className="story-bar-row muted">
            <span>Last week</span>
            <div className="story-bar-track"><i style={{ width: `${Math.max(8, Math.round((wrap.previousSpentPaise / maxBar) * 100))}%` }} /></div>
            <strong>{compact(wrap.previousSpentPaise)}</strong>
          </div>
        </div>
      ),
    },
    {
      theme: "story-peri",
      tag: "Money in",
      icon: <ArrowDownLeftIcon size={22} />,
      headline: "Came in over the last 7 days",
      metric: displayPaise(wrap.incomePaise),
      detail:
        netPaise >= 0
          ? `Net positive by ${displayPaise(netPaise)} this week.`
          : `Net outflow of ${displayPaise(Math.abs(netPaise))} after spending.`,
    },
  ];

  const current = slides[Math.min(step, slides.length - 1)];
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      setStep((v) => (v + 1) % slides.length);
    }, 7000);
    return () => window.clearInterval(timer);
  }, [paused, slides.length, step]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") setStep((v) => (v + 1) % slides.length);
      if (event.key === "ArrowLeft") setStep((v) => (v - 1 + slides.length) % slides.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [slides.length]);

  return (
    <div className="sheet" onClick={onClose}>
      <div
        className={`panel story-card ${current.theme}`}
        onClick={(event) => event.stopPropagation()}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        <div className="story-progress" role="tablist" aria-label="Weekly wrap slides">
          {slides.map((item, index) => (
            <button
              key={item.tag}
              type="button"
              aria-label={`Slide ${index + 1}: ${item.tag}`}
              className={`story-seg ${index < step ? "done" : index === step ? "active" : ""} ${paused ? "paused" : ""}`}
              onClick={() => setStep(index)}
            >
              {index === step ? <span key={step} className="story-seg-fill" /> : null}
            </button>
          ))}
        </div>

        <div className="story-top">
          <span className="story-tag">{current.icon} {current.tag}</span>
          <button className="story-close" onClick={onClose} aria-label="Close"><XIcon size={16} /></button>
        </div>

        <div key={step} className="story-body">
          <p className="story-eyebrow">Weekly Wrap · {step + 1} / {slides.length}</p>
          <h2 className="story-headline">{current.headline}</h2>
          <div className="story-metric">{current.metric}</div>
          <p className="story-detail">{current.detail}</p>
          {current.extra ?? null}
        </div>

        <div className="story-carousel">
          <button
            type="button"
            className="story-arrow"
            aria-label="Previous slide"
            onClick={() => setStep((v) => (v - 1 + slides.length) % slides.length)}
          >
            <ChevronLeftIcon size={18} />
          </button>
          <div className="story-dots" role="tablist" aria-label="Slide indicators">
            {slides.map((item, index) => (
              <button
                key={item.tag}
                type="button"
                aria-label={`Go to ${item.tag}`}
                className={`story-dot ${index === step ? "active" : ""}`}
                onClick={() => setStep(index)}
              />
            ))}
          </div>
          <button
            type="button"
            className="story-arrow"
            aria-label="Next slide"
            onClick={() => setStep((v) => (v + 1) % slides.length)}
          >
            <ChevronRightIcon size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}

function DayGroup({ title, rows, session, onOpen }: { title: string; rows: Transaction[]; session: LedgerSession; onOpen?: (id: string) => void }) {
  if (rows.length === 0) return null;
  const total = rows.filter((txn) => txn.flags.countsAsConsumptionExpense).reduce((sum, txn) => sum + txn.amountPaise, 0);
  return (
    <>
      <div className="dayhead"><span>{title}</span><span>{rows.length} payment{rows.length === 1 ? "" : "s"} · {displayPaise(total)}</span></div>
      {rows.map((txn) => {
        const name = session.state.categories.find((item) => item.id === txn.categoryID)?.name ?? txn.categoryID;
        return (
          <button key={txn.id} className="txn" style={{ width: "100%", background: "transparent", borderLeft: 0, borderRight: 0, borderTop: 0, color: "inherit" }} onClick={() => onOpen?.(txn.id)}>
            <span className="cat-badge" style={{ background: colorForCategory(txn.categoryID) }}>
              <CategoryIcon category={`${name} ${txn.categoryID}`} size={16} />
            </span>
            <div className="grow" style={{ textAlign: "left" }}>
              <strong>{txn.merchant}</strong>
              <div className="txn-meta">
                <span className="caption">{name}</span>
                {txn.paymentMethod === "Credit Card" && txn.cardLast4
                  ? <span className="method-tag card-tag"><CardIcon size={11} /> {cardLabel(session, txn.cardLast4)}</span>
                  : txn.paymentMethod ? <span className="method-tag">{txn.paymentMethod}</span> : null}
              </div>
            </div>
            <div className="amount">{displayPaise(txn.amountPaise)}</div>
            {onOpen ? <span className="txn-edit"><EditIcon size={14} /></span> : null}
          </button>
        );
      })}
    </>
  );
}

function groupByDay(rows: Transaction[]): Array<{ title: string; rows: Transaction[] }> {
  const today = indiaParts(nowIso());
  const groups: Array<{ title: string; rows: Transaction[] }> = [];
  for (const txn of rows) {
    const parts = indiaParts(txn.transactionDate);
    const title = parts.day === today.day && parts.month === today.month && parts.year === today.year
      ? "Today"
      : `${WEEKDAYS[new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()]}, ${parts.day} ${MONTHS[parts.month - 1]}`;
    const last = groups[groups.length - 1];
    if (last && last.title === title) last.rows.push(txn);
    else groups.push({ title, rows: [txn] });
  }
  return groups;
}

const INDIA_OFFSET_MS = 330 * 60 * 1000;

function cardCycle(billingDay: number, iso: string): { startMs: number; endMs: number; startLabel: string; dueLabel: string } {
  const day = Math.min(28, Math.max(1, Math.trunc(billingDay) || 1));
  const today = indiaParts(iso);
  let year = today.year;
  let month = today.month;
  if (today.day < day) {
    month -= 1;
    if (month === 0) { month = 12; year -= 1; }
  }
  const startMs = Date.UTC(year, month - 1, day) - INDIA_OFFSET_MS;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const endMs = Date.UTC(nextYear, nextMonth - 1, day) - INDIA_OFFSET_MS - 1;
  return {
    startMs,
    endMs,
    startLabel: `${day} ${MONTHS[month - 1].slice(0, 3)}`,
    dueLabel: `${day} ${MONTHS[nextMonth - 1].slice(0, 3)}`,
  };
}

const CARD_NAME_NOISE = new Set(["card", "credit", "bank", "the", "and", "pay", "cc"]);

function matchCard<T extends { name: string; last4: string }>(text: string, cards: T[]): { card: T; rest: string } | null {
  for (const card of cards) {
    const digits = new RegExp(`\\s*(?:\\b(?:on|via|with|using)\\s+)?(?:card\\s*)?(?:xx|x{2,}|\\*+|··)?\\b${card.last4}\\b`, "i");
    if (!digits.test(text)) continue;
    const rest = text.replace(digits, " ").replace(/\s+/g, " ").trim();
    if (/[0-9]/.test(rest)) return { card, rest };
  }
  for (const card of cards) {
    const words = card.name.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 3 && !CARD_NAME_NOISE.has(word));
    for (const word of words) {
      const phrase = new RegExp(`\\s*\\b(?:on|via|with|using)\\s+(?:my\\s+)?${word}\\b(?:\\s+card)?`, "i");
      if (phrase.test(text)) return { card, rest: text.replace(phrase, " ").replace(/\s+/g, " ").trim() };
    }
  }
  return null;
}

function cardLabel(session: LedgerSession, last4: string | null): string | null {
  if (!last4) return null;
  const card = session.state.creditCards.find((item) => item.last4 === last4);
  return card ? `${card.name} ··${last4}` : `Card ··${last4}`;
}

function MethodSelect({ session, id, method, cardLast4, onChange }: {
  session: LedgerSession;
  id: string;
  method: PaymentMethod;
  cardLast4: string | null;
  onChange: (method: PaymentMethod, cardLast4: string | null) => void;
}) {
  const cards = session.state.creditCards;
  const value = method === "Credit Card" && cardLast4 && cards.some((card) => card.last4 === cardLast4) ? `card:${cardLast4}` : method;
  return (
    <select
      id={id}
      value={value}
      onChange={(event) => {
        const next = event.target.value;
        if (next.startsWith("card:")) onChange("Credit Card", next.slice(5));
        else onChange(next as PaymentMethod, null);
      }}
    >
      {cards.length > 0 ? (
        <optgroup label="Your credit cards">
          {cards.map((card) => <option key={card.id} value={`card:${card.last4}`}>{card.name} ··{card.last4}</option>)}
        </optgroup>
      ) : null}
      <optgroup label="Other methods">
        {METHODS.map((item) => <option key={item} value={item}>{item === "Credit Card" && cards.length > 0 ? "Credit Card (other)" : item}</option>)}
      </optgroup>
    </select>
  );
}

function compact(paise: number): string {
  const rupees = Math.trunc(paise / 100);
  if (rupees >= 1000) return `₹${Math.trunc(rupees / 1000)}K`;
  return displayPaise(paise);
}

function downloadText(filename: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
