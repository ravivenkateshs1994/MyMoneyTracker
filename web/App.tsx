import React, { useEffect, useMemo, useState } from "react";
import { addDays, addMonths, formatIndiaDate, indiaParts, monthOffsetsFromNow, nowIso, startOfIndiaDay, yearMonthContaining, yearMonthContains, yearMonthLabel } from "../src/core/calendar";
import { CategoryCatalog, CategoryID, classifyMerchant } from "../src/core/category";
import { compareTaxRegimes, estimateFixedDeposit, estimateRecurringDeposit } from "../src/core/calculators";
import { parseBankDate } from "../src/core/dateParser";
import { displayPaise, parsePaise } from "../src/core/money";
import { monthPace, spentOnDay, weekDays } from "../src/core/pace";
import { budgetProgress, categoryTotals, detectSubscriptions, summarizeMonth } from "../src/core/planning";
import { equalShares, splitBalances } from "../src/core/splits";
import { parseTypedPayment } from "../src/core/typedEntry";
import { affectsTotals, type PaymentMethod, type Transaction, type TransactionType } from "../src/core/types";
import { methodSpend, weeklyWrap } from "../src/core/wrap";
import { exportTransactionsCSV, readyRowNumbers } from "../src/data/csv";
import { commitStatementFile, previewStatementFile } from "../src/data/statements";
import type { StatementPreview } from "../src/core/types";
import { utf8Bytes, utf8Text } from "../src/data/bytes";
import { LedgerSession, newGoalId } from "../src/client/session";
import { colorForCategory } from "../src/client/theme";
import { disableMfa, enableMfa, localStatus, lockApp, loginUser, registerUser, startMfaSetup, verifyMfaLogin } from "./api";

type Tab = "home" | "payments" | "insights" | "split" | "plan";
type PlanPage = "hub" | "budget" | "subscriptions" | "cards" | "emi" | "income" | "lent" | "days" | "methods" | "trips" | "goals" | "tax" | "deposit" | "import" | "settings";
type PayFilter = "all" | "spent" | "received";

const WEEK = ["M", "T", "W", "T", "F", "S", "S"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const METHODS: PaymentMethod[] = ["UPI", "Debit Card", "Credit Card", "Net Banking", "Cash", "Wallet", "Bank Transfer", "Other"];

export default function App() {
  const [ready, setReady] = useState(false);
  const [userExists, setUserExists] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [session, setSession] = useState<LedgerSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((value) => value + 1);

  useEffect(() => {
    localStatus()
      .then((status) => {
        setUserExists(status.userExists);
        setUnlocked(status.unlocked);
        setReady(true);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "The server is not reachable."));
  }, []);

  useEffect(() => {
    if (!unlocked) return;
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
  return <Shell session={session} tick={tick} refresh={refresh} onLock={async () => { await lockApp(); setUnlocked(false); setSession(null); }} />;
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
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={mfaCode}
          onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          placeholder="6-digit code"
        />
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
      <input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Username" />
      <input type="password" autoComplete={mode === "register" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Password" />
      {mode === "register" ? <input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} placeholder="Repeat password" /> : null}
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
      <input value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="Monthly budget" />
      <input value={income} onChange={(event) => setIncome(event.target.value)} placeholder="Monthly income, optional" />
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

function Shell({ session, tick, refresh, onLock }: { session: LedgerSession; tick: number; refresh: () => void; onLock: () => Promise<void> }) {
  const [tab, setTab] = useState<Tab>("home");
  const [adding, setAdding] = useState(false);
  const [planPage, setPlanPage] = useState<PlanPage>("hub");
  const [wrapOpen, setWrapOpen] = useState(false);
  void tick;
  return (
    <>
      <div className="topline">
        <nav className="brandbar" aria-label="Main navigation">
          <BrandMark />
          <div className="tabs">
            {([["home", "Home"], ["payments", "Payments"], ["insights", "Insights"], ["split", "Split"], ["plan", "Plan"]] as Array<[Tab, string]>).map(([id, label]) => (
              <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => { setTab(id); if (id === "plan") setPlanPage("hub"); }}>{label}</button>
            ))}
          </div>
          <button className="lockpill" onClick={() => setAdding(true)}>Add</button>
          <button className="lockpill quiet" onClick={() => void onLock()}>Lock</button>
        </nav>
      </div>
      <div className="shell">
        {tab === "home" ? <HomeScreen session={session} onAdd={() => setAdding(true)} onOpenPlan={(page) => { setPlanPage(page); setTab("plan"); }} onWrap={() => setWrapOpen(true)} /> : null}
        {tab === "payments" ? <PaymentsScreen session={session} refresh={refresh} /> : null}
        {tab === "insights" ? <InsightsScreen session={session} /> : null}
        {tab === "split" ? <SplitScreen session={session} refresh={refresh} /> : null}
        {tab === "plan" ? <PlanScreen session={session} refresh={refresh} page={planPage} setPage={setPlanPage} onLock={onLock} /> : null}
      </div>
      {adding ? <AddSheet session={session} refresh={refresh} onClose={() => setAdding(false)} /> : null}
      {wrapOpen ? <WrapStory session={session} onClose={() => setWrapOpen(false)} /> : null}
    </>
  );
}

function MonthNav({ offset, setOffset, back = 180, forward = 3 }: { offset: number; setOffset: (value: number) => void; back?: number; forward?: number }) {
  const now = yearMonthContaining(nowIso());
  return (
    <div className="monthnav">
      <button className="iconbtn" type="button" aria-label="Older month" disabled={offset <= -back} onClick={() => setOffset(offset - 1)}>‹</button>
      <select className="monthpick" value={offset} onChange={(event) => setOffset(Number(event.target.value))}>
        {monthOffsetsFromNow(now, back, forward).map((value) => {
          const item = addMonths(now, value);
          return item ? <option key={value} value={value}>{MONTHS[item.month - 1]} {item.year}</option> : null;
        })}
      </select>
      <button className="iconbtn" type="button" aria-label="Newer month" disabled={offset >= forward} onClick={() => setOffset(offset + 1)}>›</button>
    </div>
  );
}

function HomeScreen({ session, onAdd, onOpenPlan, onWrap }: { session: LedgerSession; onAdd: () => void; onOpenPlan: (page: PlanPage) => void; onWrap: () => void }) {
  const today = nowIso();
  const [weekShift, setWeekShift] = useState(0);
  const [selectedIso, setSelectedIso] = useState<string | null>(null);
  const days = weekDays(addDays(today, weekShift * 7));
  const focusIso = selectedIso && days.some((iso) => startOfIndiaDay(iso) === startOfIndiaDay(selectedIso))
    ? selectedIso
    : weekShift === 0
      ? today
      : days[0];
  const parts = indiaParts(focusIso);
  const month = yearMonthContaining(focusIso);
  const viewingToday = startOfIndiaDay(focusIso) === startOfIndiaDay(today);
  const transactions = session.repository.all().filter((txn) => txn.reviewStatus === "confirmed");
  const figures = summarizeMonth(session.repository.all(), month);
  const budget = session.state.budgets.find((item) => item.month.year === month.year && item.month.month === month.month);
  const pace = monthPace(session.repository.all(), month, viewingToday ? today : focusIso, budget?.overallLimitPaise ?? null);
  const daySpend = spentOnDay(session.repository.all(), focusIso);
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
  const subs = detectSubscriptions(session.repository.all());
  const food = categoryTotals(session.repository.all(), month).find((item) => item.categoryID === CategoryID.food);
  return (
    <>
      <div className="topbar">
        <div className="grow kicker">{weekday}, {parts.day} {MONTHS[parts.month - 1]} {parts.year}</div>
        <button className="iconbtn" onClick={onWrap} aria-label="Weekly wrap">↻</button>
        <button className="avatar" onClick={() => onOpenPlan("settings")}>You</button>
      </div>
      <p className="eyebrow">Your money, one ledger</p>
      <div className="weekwrap">
        <button className="iconbtn" type="button" aria-label="Older week" disabled={weekShift <= -800} onClick={() => setWeekShift((value) => Math.max(-800, value - 1))}>‹</button>
        <div className="week">
          {days.map((iso, index) => {
            const day = indiaParts(iso);
            const spent = spentOnDay(session.repository.all(), iso) > 0;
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
        <button className="iconbtn" type="button" aria-label="Newer week" disabled={weekShift >= 0} onClick={() => setWeekShift((value) => Math.min(0, value + 1))}>›</button>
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
        {subs[0] ? (
          <div className="inset split">
            <span>New: {subs[0].name} {displayPaise(subs[0].typicalAmountPaise)} a month</span>
            <button className="ghost" onClick={() => onOpenPlan("subscriptions")}>Review</button>
          </div>
        ) : null}
        {food ? (
          <div className="inset split">
            <span>Food {displayPaise(food.paise)} this month</span>
            <button className="ghost" onClick={() => onOpenPlan("days")}>See</button>
          </div>
        ) : null}
        {visible.length > 0 ? (
          <div className="inset split">
            <span>This week spent {displayPaise(weeklyWrap(session.repository.all(), focusIso).spentPaise)}</span>
            <button className="ghost" onClick={() => onOpenPlan("days")}>See</button>
          </div>
        ) : <p>Add a payment to see this week.</p>}
      </div>
      <div className="wrap">
        {([["all", "All", ""], ["spent", "Spent", "clay"], ["received", "Received", "sage"]] as Array<[PayFilter, string, string]>).map(([item, label, tone]) => (
          <button key={item} className={`pill ${tone} ${filter === item ? "active" : ""}`} onClick={() => setFilter(item)}>{label}</button>
        ))}
      </div>
      <DayGroup title={viewingToday ? "Today" : `${parts.day} ${MONTHS[parts.month - 1]}`} rows={focusRows} session={session} />
      {earlier.length > 0 ? <DayGroup title="This week" rows={earlier} session={session} /> : null}
      {focusRows.length === 0 && earlier.length === 0 ? <button className="primary" onClick={onAdd}>Add a payment</button> : null}
    </>
  );
}

function PaymentsScreen({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState("");
  const [chip, setChip] = useState("All");
  const [openId, setOpenId] = useState<string | null>(null);
  const month = addMonths(yearMonthContaining(nowIso()), offset) ?? yearMonthContaining(nowIso());
  const chips = ["All", "Rent", "Investments", "EMI/Bill", "Grocery", "Food", "Travel"];
  const rows = session.repository.all()
    .filter((txn) => yearMonthContains(month, txn.transactionDate))
    .filter((txn) => `${txn.merchant} ${txn.amountPaise} ${txn.categoryID}`.toLowerCase().includes(query.toLowerCase()) || displayPaise(txn.amountPaise).includes(query))
    .filter((txn) => {
      if (chip === "All") return true;
      const name = session.state.categories.find((item) => item.id === txn.categoryID)?.name ?? "";
      if (chip === "EMI/Bill") return /emi|bill|electric|utilit|rent/i.test(name);
      if (chip === "Grocery") return /grocer/i.test(name);
      return name.toLowerCase().includes(chip.toLowerCase()) || txn.categoryID === chip.toLowerCase();
    })
    .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
  const groups = groupByDay(rows);
  const open = session.repository.all().find((txn) => txn.id === openId) ?? null;
  return (
    <>
      <p className="eyebrow">Every payment, one list</p>
      <div className="split">
        <h1>Payments</h1>
        <MonthNav offset={offset} setOffset={setOffset} />
      </div>
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search a shop, an amount or a category" />
      <div className="wrap">{chips.map((item) => <button key={item} className={`pill ${chip === item ? "active" : ""}`} onClick={() => setChip(item)}>{item}</button>)}</div>
      {groups.map((group) => <DayGroup key={group.title} title={group.title} rows={group.rows} session={session} onOpen={setOpenId} />)}
      {open ? <EditSheet session={session} transaction={open} refresh={refresh} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function InsightsScreen({ session }: { session: LedgerSession }) {
  const [offset, setOffset] = useState(0);
  const month = addMonths(yearMonthContaining(nowIso()), offset) ?? yearMonthContaining(nowIso());
  const figures = summarizeMonth(session.repository.all(), month);
  const budget = session.state.budgets.find((item) => item.month.year === month.year && item.month.month === month.month);
  const pace = monthPace(session.repository.all(), month, nowIso(), budget?.overallLimitPaise ?? null);
  const totals = categoryTotals(session.repository.all(), month);
  const wrap = weeklyWrap(session.repository.all(), nowIso());
  const previous = addMonths(month, -1);
  const previousFigures = previous ? summarizeMonth(session.repository.all(), previous) : null;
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
      <div className="split">
        <h1>Insights</h1>
        <MonthNav offset={offset} setOffset={setOffset} />
      </div>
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
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Goa trip" />
          <input value={members} onChange={(event) => setMembers(event.target.value)} placeholder="You, friend, friend" />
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
            <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Shared expense" />
            <input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Amount" />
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
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Another group" />
            <input value={members} onChange={(event) => setMembers(event.target.value)} placeholder="Members" />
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
  const due = [
    ...session.state.bills.filter((bill) => bill.active).map((bill) => ({ title: bill.name, detail: `Due day ${bill.dueDay}`, amount: bill.amountPaise })),
    ...session.state.emis.map((emi) => ({ title: emi.name, detail: `Due day ${emi.dueDay}`, amount: emi.monthlyPaise })),
    ...detectSubscriptions(session.repository.all()).map((item) => ({ title: item.name, detail: "Subscription", amount: item.typicalAmountPaise })),
  ];
  if (page !== "hub") {
    return (
      <>
        <button className="ghost" onClick={() => setPage("hub")}>‹ Plan</button>
        {page === "budget" ? <BudgetForm session={session} refresh={refresh} /> : null}
        {page === "subscriptions" ? <BillsForm session={session} refresh={refresh} /> : null}
        {page === "cards" ? <CardsForm session={session} refresh={refresh} /> : null}
        {page === "emi" ? <EmiForm session={session} refresh={refresh} /> : null}
        {page === "income" ? <IncomeForm session={session} refresh={refresh} /> : null}
        {page === "lent" ? <LentForm session={session} refresh={refresh} /> : null}
        {page === "days" ? <SpendByDay session={session} /> : null}
        {page === "methods" ? <SpendByMethod session={session} /> : null}
        {page === "trips" ? <TripsForm session={session} refresh={refresh} /> : null}
        {page === "goals" ? <GoalsForm session={session} refresh={refresh} /> : null}
        {page === "tax" ? <TaxForm /> : null}
        {page === "deposit" ? <DepositForm /> : null}
        {page === "import" ? <ImportForm session={session} refresh={refresh} /> : null}
        {page === "settings" ? <SettingsForm session={session} refresh={refresh} onLock={onLock} onImport={() => setPage("import")} /> : null}
      </>
    );
  }
  const income = session.state.incomeSources.reduce((sum, item) => sum + item.monthlyPaise, 0) || summarizeMonth(session.repository.all(), month).incomePaise;
  return (
    <>
      <p className="eyebrow">Budgets, bills, and backups</p>
      <h1>Plan</h1>
      <h2>{due.length === 0 ? "Nothing is due this month." : "Coming up"}</h2>
      {due.slice(0, 4).map((item) => (
        <div key={item.title + item.detail} className="card split">
          <div><strong>{item.title}</strong><p>{item.detail}</p></div>
          <strong>{displayPaise(item.amount)}</strong>
        </div>
      ))}
      <h2>Saving for</h2>
      <button className="card listrow" onClick={() => setPage("goals")}>
        <div>
          <strong>{session.state.goals[0]?.name ?? "Start saving for something"}</strong>
          <p>{session.state.goals[0] ? `${displayPaise(session.state.goals[0].currentSavedPaise)} of ${displayPaise(session.state.goals[0].targetPaise)}` : "A trip, a phone, a cushion for a bad month."}</p>
        </div>
        <span>›</span>
      </button>
      <h2>Manage your money</h2>
      <div className="card">
        <PlanRow label="Monthly budget" value={session.state.budgets.find((item) => item.month.month === month.month)?.overallLimitPaise ?? undefined} onClick={() => setPage("budget")} />
        <PlanRow label="Subscriptions" valueLabel={`${session.state.bills.length} planned`} onClick={() => setPage("subscriptions")} />
        <PlanRow label="Credit cards" valueLabel={session.state.creditCards.length ? `${session.state.creditCards.length} cards` : "Add a card"} onClick={() => setPage("cards")} />
        <PlanRow label="EMIs and loans" valueLabel={`${session.state.emis.length} active`} onClick={() => setPage("emi")} />
        <PlanRow label="Income sources" valueLabel={income ? `${displayPaise(income)} a month` : "None yet"} onClick={() => setPage("income")} />
        <PlanRow label="Lent and borrowed" valueLabel={session.state.lentBorrowed.filter((item) => !item.settled).length ? `${session.state.lentBorrowed.filter((item) => !item.settled).length} open` : "None yet"} onClick={() => setPage("lent")} />
        <PlanRow label="Spending by day" onClick={() => setPage("days")} />
        <PlanRow label="Spending by card" onClick={() => setPage("methods")} />
        <PlanRow label="Trips" valueLabel={session.state.trips[0]?.name ?? "Plan one"} onClick={() => setPage("trips")} />
        <PlanRow label="Tax estimator" onClick={() => setPage("tax")} />
        <PlanRow label="FD and RD" onClick={() => setPage("deposit")} />
        <PlanRow label="Import statement" valueLabel="CSV, Excel, PDF" onClick={() => setPage("import")} />
        <PlanRow label="Settings" onClick={() => setPage("settings")} />
      </div>
    </>
  );
}

function PlanRow({ label, value, valueLabel, onClick }: { label: string; value?: number; valueLabel?: string; onClick: () => void }) {
  return (
    <button className="listrow" onClick={onClick}>
      <span>{label}</span>
      <span className="caption">{valueLabel ?? (value != null ? displayPaise(value) : "›")}</span>
    </button>
  );
}

function AddSheet({ session, refresh, onClose }: { session: LedgerSession; refresh: () => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [manual, setManual] = useState(false);
  const [message, setMessage] = useState("");
  const preview = text.trim() ? parseTypedPayment(text, nowIso(), new CategoryCatalog(session.state.categories)) : null;
  const categoryName = preview ? session.state.categories.find((item) => item.id === preview.categoryID)?.name ?? preview.categoryID : "";
  return (
    <div className="sheet" onClick={onClose}>
      <div className="panel" onClick={(event) => event.stopPropagation()}>
        <div className="handle" />
        <div className="split"><button className="iconbtn" onClick={onClose}>×</button><strong>Add a payment</strong><span /></div>
        {preview ? (
          <div className="inset split">
            <div><strong>{preview.merchant}</strong><p>{categoryName}</p></div>
            <div><strong>{displayPaise(preview.amountPaise)}</strong><p>{preview.dateLabel}</p></div>
          </div>
        ) : null}
        <div className="composer">
          <input value={text} onChange={(event) => setText(event.target.value)} placeholder='Dinner at Toit 1450 yesterday' />
          <button className="send" onClick={async () => {
            if (!preview) { setMessage("Type a shop and an amount, for example uber 340 yesterday."); return; }
            const outcome = session.addManual({
              amountPaise: preview.amountPaise,
              currencyCode: "INR",
              merchant: preview.merchant,
              categoryID: preview.categoryID,
              transactionType: preview.transactionType,
              paymentMethod: preview.paymentMethod,
              transactionDate: preview.transactionDate,
              notes: null,
            });
            if (outcome.kind === "rejected") { setMessage(outcome.reason); return; }
            await session.persist();
            refresh();
            onClose();
          }}>↑</button>
        </div>
        <button className="ghost" onClick={() => setManual((value) => !value)}>{manual ? "Hide details" : "Enter details instead"}</button>
        {manual ? <ManualFields session={session} refresh={refresh} onSaved={onClose} /> : null}
        <p className="caption">Or import a CSV, Excel, or PDF statement. The file is read here and is not uploaded.</p>
        <StatementPicker session={session} refresh={refresh} onImported={onClose} />
        {message ? <p className="warn">{message}</p> : null}
      </div>
    </div>
  );
}

function ManualFields({ session, refresh, onSaved }: { session: LedgerSession; refresh: () => void; onSaved: () => void }) {
  const [type, setType] = useState<TransactionType>("Expense");
  const [method, setMethod] = useState<PaymentMethod>("UPI");
  const [amount, setAmount] = useState("");
  const [merchant, setMerchant] = useState("");
  const [date, setDate] = useState(formatIndiaDate(nowIso()));
  const [categoryID, setCategoryID] = useState<string>(CategoryID.food);
  return (
    <div>
      <div className="wrap">{(["Expense", "Income", "Transfer", "Investment", "Refund"] as TransactionType[]).map((item) => <button key={item} className={`pill ${type === item ? "active" : ""}`} onClick={() => setType(item)}>{item}</button>)}</div>
      <div className="wrap">{METHODS.map((item) => <button key={item} className={`pill ${method === item ? "active" : ""}`} onClick={() => setMethod(item)}>{item}</button>)}</div>
      <input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Amount" />
      <input value={merchant} onChange={(event) => {
        setMerchant(event.target.value);
        const classified = classifyMerchant(event.target.value, new CategoryCatalog(session.state.categories), () => null);
        if (classified.isCertain) setCategoryID(classified.categoryID);
      }} placeholder="Shop" />
      <input value={date} onChange={(event) => setDate(event.target.value)} placeholder="DD-MM-YYYY" />
      <div className="wrap">{session.state.categories.filter((item) => item.group === "consumption" || item.isCustom).map((category) => <button key={category.id} className={`pill ${categoryID === category.id ? "active" : ""}`} onClick={() => setCategoryID(category.id)}>{category.name}</button>)}</div>
      <button className="primary" onClick={async () => {
        const paise = parsePaise(amount);
        const parsed = parseBankDate(date);
        if (paise == null || !parsed) return;
        session.addManual({ amountPaise: paise, currencyCode: "INR", merchant: merchant.trim() || "Payment", categoryID, transactionType: type, paymentMethod: method, transactionDate: parsed, notes: null });
        await session.persist();
        refresh();
        onSaved();
      }}>Save payment</button>
    </div>
  );
}

function EditSheet({ session, transaction, refresh, onClose }: { session: LedgerSession; transaction: Transaction; refresh: () => void; onClose: () => void }) {
  const [amount, setAmount] = useState(String(transaction.amountPaise / 100));
  const [merchant, setMerchant] = useState(transaction.merchant);
  const [date, setDate] = useState(formatIndiaDate(transaction.transactionDate));
  const [categoryID, setCategoryID] = useState(transaction.categoryID);
  return (
    <div className="sheet" onClick={onClose}>
      <div className="panel" onClick={(event) => event.stopPropagation()}>
        <div className="handle" />
        <h2>Edit payment</h2>
        <input value={amount} onChange={(event) => setAmount(event.target.value)} />
        <input value={merchant} onChange={(event) => setMerchant(event.target.value)} />
        <input value={date} onChange={(event) => setDate(event.target.value)} />
        <div className="wrap">{session.state.categories.map((category) => <button key={category.id} className={`pill ${categoryID === category.id ? "active" : ""}`} onClick={() => setCategoryID(category.id)}>{category.name}</button>)}</div>
        <button className="primary" onClick={async () => {
          const paise = parsePaise(amount);
          const parsed = parseBankDate(date);
          if (paise == null || !parsed) return;
          session.updateTransaction(transaction.id, { amountPaise: paise, merchant, categoryID, transactionDate: parsed });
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
  const progress = stored ? budgetProgress(session.repository.all(), stored) : [];
  const figures = summarizeMonth(session.repository.all(), month);
  return (
    <div className="card">
      <h2>Monthly budget</h2>
      <p>{displayPaise(figures.consumptionExpensePaise)} spent{stored?.overallLimitPaise ? ` of ${displayPaise(stored.overallLimitPaise)}` : ""}</p>
      <input value={overall} onChange={(event) => setOverall(event.target.value)} placeholder="Overall limit, rupees" />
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

function BillsForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState("1");
  return (
    <div className="card">
      <h2>Subscriptions and bills</h2>
      <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Spotify" />
      <input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Amount" />
      <input value={day} onChange={(event) => setDay(event.target.value)} placeholder="Due day" />
      <button className="primary" onClick={async () => {
        const paise = parsePaise(amount);
        const dueDay = Number(day);
        if (!name.trim() || paise == null || dueDay < 1 || dueDay > 28) return;
        session.state.bills.push({ id: newGoalId(), name: name.trim(), amountPaise: paise, dueDay, categoryID: CategoryID.subscriptions, active: true });
        await session.persist();
        refresh();
      }}>Add bill</button>
      {session.state.bills.map((bill) => (
        <div key={bill.id} className="split"><span>{bill.name} · {displayPaise(bill.amountPaise)} · day {bill.dueDay}</span><button className="ghost" onClick={async () => { session.state.bills = session.state.bills.filter((item) => item.id !== bill.id); await session.persist(); refresh(); }}>Delete</button></div>
      ))}
    </div>
  );
}

function CardsForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [name, setName] = useState("");
  const [last4, setLast4] = useState("");
  const [limit, setLimit] = useState("");
  const month = yearMonthContaining(nowIso());
  return (
    <div className="card">
      <h2>Credit cards</h2>
      <p>Only the last 4 digits are stored.</p>
      <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Card name" />
      <input value={last4} onChange={(event) => setLast4(event.target.value)} placeholder="Last 4" />
      <input value={limit} onChange={(event) => setLimit(event.target.value)} placeholder="Limit" />
      <button className="primary" onClick={async () => {
        const limitPaise = parsePaise(limit);
        if (!/^[0-9]{4}$/.test(last4) || limitPaise == null) return;
        session.state.creditCards.push({ id: newGoalId(), name: name.trim() || "Card", last4, limitPaise, billingDay: 1 });
        await session.persist();
        refresh();
      }}>Add card</button>
      {session.state.creditCards.map((card) => {
        const spent = session.repository.all()
          .filter((txn) => affectsTotals(txn) && txn.paymentMethod === "Credit Card" && txn.cardLast4 === card.last4 && yearMonthContains(month, txn.transactionDate) && txn.flags.countsAsConsumptionExpense)
          .reduce((sum, txn) => sum + txn.amountPaise, 0);
        return <p key={card.id}>{card.name} · XX{card.last4} · {displayPaise(spent)} of {displayPaise(card.limitPaise)}</p>;
      })}
    </div>
  );
}

function EmiForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [name, setName] = useState("");
  const [monthly, setMonthly] = useState("");
  const [remaining, setRemaining] = useState("");
  const [months, setMonths] = useState("");
  const [due, setDue] = useState("5");
  return (
    <div className="card">
      <h2>EMIs and loans</h2>
      <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Loan name" />
      <input value={monthly} onChange={(event) => setMonthly(event.target.value)} placeholder="Monthly EMI" />
      <input value={due} onChange={(event) => setDue(event.target.value)} placeholder="Due day" />
      <input value={remaining} onChange={(event) => setRemaining(event.target.value)} placeholder="Remaining principal" />
      <input value={months} onChange={(event) => setMonths(event.target.value)} placeholder="Months left" />
      <button className="primary" onClick={async () => {
        const monthlyPaise = parsePaise(monthly);
        const remainingPaise = parsePaise(remaining) ?? 0;
        if (!name.trim() || monthlyPaise == null) return;
        session.state.emis.push({ id: newGoalId(), name: name.trim(), principalPaise: remainingPaise, remainingPaise, monthlyPaise, dueDay: Number(due) || 5, remainingMonths: Number(months) || 0 });
        await session.persist();
        refresh();
      }}>Add EMI</button>
      {session.state.emis.map((emi) => <p key={emi.id}>{emi.name} · {displayPaise(emi.monthlyPaise)} · day {emi.dueDay} · {emi.remainingMonths} months left</p>)}
    </div>
  );
}

function IncomeForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  return (
    <div className="card">
      <h2>Income sources</h2>
      <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Salary" />
      <input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Monthly amount" />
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
      <input value={person} onChange={(event) => setPerson(event.target.value)} placeholder="Person" />
      <input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Amount" />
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
  const pace = monthPace(session.repository.all(), month, nowIso(), null);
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
  const methods = methodSpend(session.repository.all(), (iso) => yearMonthContains(month, iso));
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
      <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Goa trip" />
      <input value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="Trip budget" />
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
      <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Goal" />
      <input value={target} onChange={(event) => setTarget(event.target.value)} placeholder="Target" />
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
          <input value={saved} onChange={(event) => setSaved(event.target.value)} placeholder="Add saved amount" />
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
      <input value={salary} onChange={(event) => setSalary(event.target.value)} placeholder="Annual salary" />
      <input value={d80c} onChange={(event) => setD80c(event.target.value)} placeholder="80C, old regime" />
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
      <input value={principal} onChange={(event) => setPrincipal(event.target.value)} placeholder="FD principal" />
      <input value={monthly} onChange={(event) => setMonthly(event.target.value)} placeholder="RD monthly" />
      <input value={rate} onChange={(event) => setRate(event.target.value)} placeholder="Annual rate %" />
      <input value={months} onChange={(event) => setMonths(event.target.value)} placeholder="Months" />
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
  const month = yearMonthContaining(nowIso());
  return (
    <div className="settings-stack">
      <div className="card">
        <h2>Settings</h2>
        <p className="settings-hint">Your account is signed in and your ledger syncs to Supabase.</p>
        <label className="settings-toggle">
          <div>
            <strong>Show sample data</strong>
            <span>Include built-in demo transactions alongside your own entries.</span>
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
      </div>

      <div className="card">
        <h3 className="settings-section-title">Import &amp; Export</h3>
        <p className="settings-hint">Import a bank statement or export {yearMonthLabel(month)} as a CSV spreadsheet.</p>
        <div className="settings-grid-2">
          <button className="primary" onClick={onImport}>Import CSV, Excel, or PDF</button>
          <button
            className="btn-secondary"
            onClick={() => downloadText(`MyMoneyTracker-${yearMonthLabel(month)}.csv`, exportTransactionsCSV(session.repository.all().filter((txn) => yearMonthContains(month, txn.transactionDate))), "text/csv")}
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
              autoComplete="one-time-code"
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
            autoComplete="one-time-code"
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
  const wrap = weeklyWrap(session.repository.all(), nowIso());
  const [step, setStep] = useState(0);
  const slides = [
    `This week you spent ${displayPaise(wrap.spentPaise)}.`,
    wrap.topCategoryName ? `${wrap.topCategoryName} led the week at ${displayPaise(wrap.topCategoryPaise)}.` : "No category led the week yet.",
    `Last week you spent ${displayPaise(wrap.previousSpentPaise)}.`,
    `${displayPaise(wrap.incomePaise)} came in over the last 7 days.`,
  ];
  return (
    <div className="sheet" onClick={onClose}>
      <div className="panel story" onClick={(event) => { event.stopPropagation(); setStep((value) => value + 1); }}>
        <p className="kicker">Weekly wrap</p>
        <h1>{slides[Math.min(step, slides.length - 1)]}</h1>
        {step >= slides.length - 1 ? <button className="primary" onClick={onClose}>Done</button> : <p>Tap for the next card</p>}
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
            <div className="dot" style={{ background: colorForCategory(txn.categoryID) }} />
            <div className="grow" style={{ textAlign: "left" }}>
              <strong>{txn.merchant}</strong>
              <div className="caption">{name}</div>
            </div>
            <div className="amount">{displayPaise(txn.amountPaise)}</div>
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
