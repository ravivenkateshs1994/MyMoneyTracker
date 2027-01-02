import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { addDays, addMonths, formatIndiaDate, formatYmdLabel, indiaDateString, indiaParts, monthOffsetsFromNow, nowIso, startOfIndiaDay, yearMonthContaining, yearMonthContains, yearMonthLabel } from "../src/core/calendar";
import { CategoryCatalog, CategoryID, classifyMerchant } from "../src/core/category";
import { compareTaxRegimes, estimateFixedDeposit, estimateRecurringDeposit } from "../src/core/calculators";
import { parseBankDate } from "../src/core/dateParser";
import { displayPaise, parsePaise } from "../src/core/money";
import { monthPace, weekDays } from "../src/core/pace";
import { budgetProgress, buildSalaryCycleHistory, cashFlowPoints, cashWalletSummary, categoryTotals, categoryTotalsInDateRange, computeSalaryRunway, summarizeMonth } from "../src/core/planning";
import { equalShares, splitBalances } from "../src/core/splits";
import { parseTypedPayment } from "../src/core/typedEntry";
import { affectsTotals, type CreditCardAccount, type PaymentMethod, type PersonalLedgerState, type Transaction, type TransactionType } from "../src/core/types";
import { methodSpend, weeklyWrap } from "../src/core/wrap";
import { exportTransactionsCSV, readyRowNumbers } from "../src/data/csv";
import { commitStatementFile, detectCardStatementInfo, previewStatementFile, type CardStatementInfo } from "../src/data/statements";
import type { StatementPreview } from "../src/core/types";
import { utf8Bytes, utf8Text } from "../src/data/bytes";
import { LedgerSession, newGoalId } from "../src/client/session";
import { LIQUID_GLASS_PREF_KEY } from "../src/client/storage";
import { colorForCategory } from "../src/client/theme";
import { disableMfa, enableMfa, localStatus, lockApp, loginUser, setupPin, verifyPin, pushStatus, registerUser, resetPasswordWithMfa, startMfaSetup, subscribePush, unsubscribePush, verifyMfaLogin, type MfaSetupResult } from "./api";
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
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

type Tab = "home" | "payments" | "cards" | "insights" | "plan";
type PlanPage = "hub" | "budget" | "import" | "settings";
type PayFilter = "all" | "spent" | "received";

const PLAN_SUBPAGES = new Set<PlanPage>(["budget", "import", "settings"]);

function restorePinUnlockAfterReload(): boolean {
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const isReload = navigation?.type === "reload";
  if (!isReload) {
    window.localStorage.removeItem("mmt-pin-unlocked");
    return false;
  }
  return window.localStorage.getItem("mmt-pin-unlocked") === "1";
}

function routeFromPath(pathname: string): { tab: Tab; planPage: PlanPage } {
  const parts = pathname.replace(/^\/+|\/+$/g, "").toLowerCase().split("/").filter(Boolean);
  const head = parts[0] ?? "";
  if (head === "savings" || head === "payments") return { tab: "payments", planPage: "hub" };
  if (head === "cards") return { tab: "cards", planPage: "hub" };
  if (head === "insights") return { tab: "insights", planPage: "hub" };
  if (head === "manage" || head === "plan") {
    const sub = parts[1] as PlanPage | undefined;
    return { tab: "plan", planPage: sub && PLAN_SUBPAGES.has(sub) ? sub : "hub" };
  }
  return { tab: "home", planPage: "hub" };
}

function pathForRoute(tab: Tab, planPage: PlanPage = "hub"): string {
  if (tab === "home") return "/";
  if (tab === "payments") return "/savings";
  if (tab === "plan") return planPage === "hub" ? "/manage" : `/manage/${planPage}`;
  return `/${tab}`;
}

const WEEK = ["S", "M", "T", "W", "T", "F", "S"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const METHODS: PaymentMethod[] = ["UPI", "Debit Card", "Credit Card", "Net Banking", "Cash", "Wallet", "Bank Transfer", "Other"];

export default function App() {
  const [ready, setReady] = useState(false);
  const [userExists, setUserExists] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [pinConfigured, setPinConfigured] = useState(false);
  // Keep the PIN unlock across a page refresh in the current browser session.
  // Explicit lock, sign-out, and inactivity timeout still clear this marker.
  const [pinPassed, setPinPassed] = useState(restorePinUnlockAfterReload);
  const [session, setSession] = useState<LedgerSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [idleLockMs, setIdleLockMs] = useState(() => Number(window.localStorage.getItem("mmt-idle-lock-ms") ?? 30000));
  const refresh = () => setTick((value) => value + 1);

  useEffect(() => {
    const onDemoModeChange = (event: Event) => {
      const enabled = (event as CustomEvent<boolean>).detail;
      if (enabled) setPinPassed(true);
      else setPinPassed(false);
    };
    window.addEventListener("mmt-demo-mode-change", onDemoModeChange);
    return () => window.removeEventListener("mmt-demo-mode-change", onDemoModeChange);
  }, []);

  useEffect(() => {
    localStatus()
      .then((status) => {
        setUserExists(status.userExists);
        setUnlocked(status.unlocked);
        setUsername(status.username);
        setPinConfigured(Boolean(status.pinConfigured));
        setPinPassed(status.unlocked && (window.localStorage.getItem("mmt-demo-mode") === "1" || (Boolean(status.pinConfigured) && restorePinUnlockAfterReload())));
        setReady(true);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "The server is not reachable."));
  }, []);

  useEffect(() => {
    // Load the authenticated ledger behind the blurred PIN overlay. The overlay
    // keeps its contents obscured until the user unlocks the app.
    if (!unlocked || session) return;
    LedgerSession.open()
      .then((opened) => {
        setSession(opened);
        if (opened.isDemo) {
          window.localStorage.setItem("mmt-demo-mode", "1");
          setPinPassed(true);
        } else if (window.localStorage.getItem("mmt-demo-mode") === "1") {
          window.localStorage.removeItem("mmt-demo-mode");
          setPinPassed(false);
        }
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "MoneyTracker could not be opened."));
  }, [unlocked, session]);

  useEffect(() => {
    if (!unlocked || !pinPassed || session?.isDemo) return;
    let timer = 0;
    let hiddenTimer = 0;
    let lastActivity = Date.now();
    const lock = () => {
      window.clearTimeout(timer);
      window.clearTimeout(hiddenTimer);
      window.localStorage.removeItem("mmt-pin-unlocked");
      setPinPassed(false);
    };
    const schedule = () => {
      window.clearTimeout(timer);
      lastActivity = Date.now();
      if (idleLockMs === 0) return;
      timer = window.setTimeout(lock, idleLockMs);
    };
    const check = () => {
      if (idleLockMs === 0 || Date.now() - lastActivity >= idleLockMs) lock();
    };
    const onSettingsChange = (event: Event) => {
      const value = (event as CustomEvent<number>).detail;
      if (typeof value === "number" && Number.isFinite(value)) { setIdleLockMs(value); lastActivity = Date.now(); }
    };
    const activityEvents = ["pointerdown", "keydown", "touchstart", "scroll"] as const;
    activityEvents.forEach((name) => window.addEventListener(name, schedule, { passive: true }));
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        // Defer briefly: browsers also emit "hidden" as part of a reload.
        // pagehide cancels this pending lock during navigation; backgrounding
        // a tab does not, so the immediate-lock setting still takes effect.
        window.clearTimeout(hiddenTimer);
        hiddenTimer = window.setTimeout(check, 250);
      } else {
        window.clearTimeout(hiddenTimer);
      }
    };
    const onPageHide = () => window.clearTimeout(hiddenTimer);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("mmt-idle-lock-change", onSettingsChange);
    schedule();
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(hiddenTimer);
      activityEvents.forEach((name) => window.removeEventListener(name, schedule));
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("mmt-idle-lock-change", onSettingsChange);
    };
  }, [unlocked, pinPassed, idleLockMs, session?.isDemo]);

  if (error) return <Gate><h1>App unavailable</h1><p>{error}</p></Gate>;
  // Resolve the persisted auth/PIN state before choosing a gate. Rendering the PIN screen
  // as a loading placeholder causes a visible lock-screen flash on every hard refresh.
  if (!ready) return <><LedgerSkeleton label="Checking secure access" /><PinLockScreen configured={false} username={null} loading onUnlock={() => undefined} onSetup={() => undefined} onSignOut={async () => undefined} /></>;;
  if (!userExists) return <AuthScreen mode="register" onDone={() => { setUserExists(true); setUnlocked(true); setPinPassed(false); }} />;
  if (!unlocked) return <AuthScreen mode="login" onDone={() => { setUnlocked(true); setPinPassed(false); }} />;
  const reloadLedger = async () => {
    const fresh = await LedgerSession.open(true);
    setSession(fresh);
    refresh();
  };
  const pinScreen = <PinLockScreen configured={pinConfigured} username={username} onUnlock={(state) => { setSession(new LedgerSession(state)); window.localStorage.setItem("mmt-pin-unlocked", "1"); setPinPassed(true); }} onSetup={() => { window.localStorage.setItem("mmt-pin-unlocked", "1"); setPinConfigured(true); setPinPassed(true); }} onSignOut={async () => { window.localStorage.removeItem("mmt-pin-unlocked"); await lockApp(true); setUnlocked(false); setPinPassed(false); setSession(null); }} />;
  if (!pinPassed) return session ? <><Shell session={session} username={username} tick={tick} refresh={refresh} onReload={reloadLedger} onLock={async () => { if (session.isDemo) return; window.localStorage.removeItem("mmt-pin-unlocked"); await lockApp(); setPinPassed(false); }} />{pinScreen}</> : <><LedgerSkeleton label="Securing your session" />{pinScreen}</>;
  if (!session) return <LedgerSkeleton label="Syncing MoneyTracker" />;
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
  return <Shell session={session} username={username} tick={tick} refresh={refresh} onReload={reloadLedger} onLock={async () => { if (session.isDemo) return; window.localStorage.removeItem("mmt-pin-unlocked"); await lockApp(); setPinPassed(false); }} />;
}


function PinLockScreen({ configured, username, loading = false, onUnlock, onSetup, onSignOut }: { configured: boolean; username: string | null; loading?: boolean; onUnlock: (state: PersonalLedgerState) => void; onSetup: () => void; onSignOut: () => Promise<void> }) {
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(loading);
  useEffect(() => { if (!loading) setBusy(false); }, [loading]);
  const submit = async (value: string) => {
    setPin(value);
    if (value.length !== 6 || busy) return;
    setBusy(true); setError("");
    try { if (configured) { const ledger = await verifyPin(value); onUnlock(ledger); } else if (!confirm) { setConfirm(value); setPin(""); setError("Enter the PIN again to confirm."); } else if (confirm !== value) { setConfirm(""); setPin(""); setError("PINs did not match. Start again."); } else { await setupPin(value); onSetup(); } }
    catch (e) { setPin(""); setError(e instanceof Error ? e.message : "PIN verification failed."); }
    finally { setBusy(false); }
  };
  return <main className="pin-lock-screen">
    <section className="pin-lock-panel" aria-labelledby="pin-lock-title">
      <div className="pin-lock-brand"><span className="pin-lock-appmark">MM</span><span>MyMoneyTracker</span></div>
      <p className="pin-lock-eyebrow">{configured ? "PRIVATE FINANCE SPACE" : "SECURE YOUR ACCOUNT"}</p>
      <h1 id="pin-lock-title">{loading ? "Securing your session" : configured ? "Welcome back" : confirm ? "Confirm your PIN" : "Create your PIN"}</h1>
      <p className="pin-lock-user">{username ?? "Your money, organised"}</p>
      <div className="pin-dots" aria-label={`${pin.length} of 6 digits entered`}>{Array.from({length:6},(_,i)=><span key={i} className={i<pin.length?"filled":""}/>)}</div>
      {error ? <p className="pin-lock-error" role="alert">{error}</p> : <p className="pin-lock-hint">{loading ? "Preparing secure access…" : configured ? "Enter your 6-digit PIN to continue" : "Choose a 6-digit PIN for quick, secure access"}</p>}
      <div className="pin-keypad" aria-label="PIN keypad">{["1","2","3","4","5","6","7","8","9","", "0", "⌫"].map((key,i)=><button key={i} type="button" aria-label={key==="⌫"?"Delete last digit":key?key:undefined} disabled={!key || busy} onClick={()=>key==="⌫"?setPin(v=>v.slice(0,-1)):submit(pin+key)}>{key==="⌫"?"⌫":key}</button>)}</div>
      {!loading && <button className="pin-lock-signout" type="button" onClick={onSignOut}>Sign out</button>}
    </section>
  </main>;
}

function BrandMark() {
  return (
    <div className="brand">
      <span className="mark">MM</span>
      <div className="brand-name">MyMoneyTracker</div>
    </div>
  );
}

const NAV_ITEMS: Array<[Tab, string, string, React.ReactNode]> = [
  ["home", "Home", "Home", <HomeIcon size={16} key="home" />],
  ["payments", "Savings Account", "Savings", <ReceiptIcon size={16} key="payments" />],
  ["cards", "Cards", "Cards", <CardIcon size={16} key="cards" />],
  ["insights", "Insights", "Insights", <ChartIcon size={16} key="insights" />],
  ["plan", "Manage", "Manage", <CompassIcon size={16} key="plan" />],
];

function LedgerSkeleton({ label }: { label: string }) {
  const route = routeFromPath(window.location.pathname);
  return (
    <div className="skel-page" role="status" aria-live="polite" aria-label={label}>
      <div className="topline">
        <nav className="brandbar" aria-label="Main navigation">
          <BrandMark />
          <div className="tabs">
            {NAV_ITEMS.map(([id, text, , icon]) => (
              <button key={id} type="button" className={`tab ${route.tab === id ? "active" : ""}`} disabled>
                {icon}
                <span>{text}</span>
              </button>
            ))}
          </div>
          <button type="button" className="mobile-wrap-btn" aria-label="Weekly wrap" disabled>
            <SparklesIcon size={16} />
          </button>
        </nav>
      </div>

      <div className="shell" aria-hidden="true">
        {route.tab === "home" ? <HomeSkeleton /> : null}
        {route.tab === "payments" ? <SavingsSkeleton /> : null}
        {route.tab === "cards" ? <CardsSkeleton /> : null}
        {route.tab === "insights" ? <InsightsSkeleton /> : null}
        {route.tab === "plan" ? <PlanSkeleton page={route.planPage} /> : null}
      </div>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {NAV_ITEMS.map(([id, , shortLabel, icon]) => (
          <button key={id} type="button" className={route.tab === id ? "active" : ""} disabled>
            {icon}
            <span>{shortLabel}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

function SkLine({ w, h = 14, dark = false, style }: { w: number | string; h?: number; dark?: boolean; style?: React.CSSProperties }) {
  return <span className={`skel skel-line ${dark ? "dark" : ""}`} style={{ width: w, height: h, ...style }} />;
}

function SkHead({ eyebrow = 130, title = 210, right }: { eyebrow?: number; title?: number; right?: React.ReactNode }) {
  return (
    <div className="skel-head">
      <div>
        <SkLine w={eyebrow} h={11} style={{ marginBottom: 10 }} />
        <SkLine w={title} h={30} />
      </div>
      {right}
    </div>
  );
}

function SkMonthNav() {
  return <span className="skel skel-pill" style={{ width: 150, height: 36 }} />;
}

function SkTxnRows({ count = 4 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, row) => (
        <div key={row} className="skel-txn">
          <span className="skel skel-avatar" />
          <span className="skel-txn-text">
            <SkLine w={`${50 + (row % 3) * 14}%`} />
            <SkLine w="34%" h={11} />
          </span>
          <SkLine w={64 + (row % 2) * 12} h={15} />
        </div>
      ))}
    </>
  );
}

function SkDayGroup({ rows }: { rows: number }) {
  return (
    <div className="card skel-list">
      <SkLine w={96} h={12} style={{ marginBottom: 14 }} />
      <SkTxnRows count={rows} />
    </div>
  );
}

function SkPills({ widths }: { widths: number[] }) {
  return (
    <div className="skel-pills">
      {widths.map((w, i) => <span key={i} className="skel skel-pill" style={{ width: w, height: 30 }} />)}
    </div>
  );
}

function HomeSkeleton() {
  return (
    <>
      <div className="skel-row-between" style={{ marginBottom: 10 }}>
        <div>
          <SkLine w={90} h={11} style={{ marginBottom: 8 }} />
          <SkLine w={120} h={22} />
        </div>
      </div>
      <SkLine w={140} h={11} style={{ marginBottom: 14 }} />
      <div className="skel-grid">
        <div className="skel-col">
          <div className="skel-balance">
            <SkLine w={130} h={11} dark />
            <SkLine w={210} h={34} dark style={{ margin: "10px 0 14px" }} />
            <div className="skel-balance-chips">
              <span className="skel dark" />
              <span className="skel dark" />
            </div>
            <SkLine w="100%" h={8} dark style={{ marginTop: 16 }} />
            <div className="skel-row-between" style={{ marginTop: 8 }}>
              <SkLine w={90} h={10} dark />
              <SkLine w={120} h={10} dark />
            </div>
          </div>
          <div className="skel-week">
            {Array.from({ length: 7 }, (_, i) => (
              <div key={i} className="skel-week-day">
                <SkLine w={10} h={9} />
                <span className="skel skel-circle" style={{ width: 38, height: 38 }} />
              </div>
            ))}
          </div>
          <div style={{ display: "grid", gap: 10, margin: "8px 0 4px" }}>
            <SkLine w={160} h={30} />
            <SkLine w={230} h={42} />
          </div>
          <span className="skel skel-pill" style={{ width: 170, height: 34 }} />
          <div className="card">
            <SkLine w={100} h={16} style={{ marginBottom: 14 }} />
            <div className="skel-inset"><SkLine w="62%" /></div>
          </div>
        </div>
        <div className="skel-col">
          <SkPills widths={[52, 70, 92]} />
          <SkDayGroup rows={3} />
          <SkDayGroup rows={4} />
        </div>
      </div>
    </>
  );
}

function SavingsSkeleton() {
  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">Bank account transactions</p>
          <h1>Savings Account</h1>
        </div>
        <SkMonthNav />
      </div>
      <div className="card savings-balance-card" style={{ marginBottom: 14 }}>
        <div className="skel-row-between" style={{ marginBottom: 12 }}>
          <SkLine w={140} h={16} />
          <SkLine w={110} h={22} />
        </div>
        <SkLine w={160} h={11} style={{ marginBottom: 6 }} />
        <SkLine w={96} h={16} />
      </div>
      <div className="skel-grid filters">
        <div className="skel-col">
          <span className="skel skel-search" />
          <SkPills widths={[44, 56, 96, 82, 74, 56, 62]} />
          <SkPills widths={[92, 52, 92, 56, 100]} />
        </div>
        <div className="skel-col">
          <span className="skel skel-pill" style={{ width: "100%", height: 38, marginBottom: 8 }} />
          <SkDayGroup rows={3} />
          <SkDayGroup rows={4} />
          <SkLine w="64%" h={12} style={{ marginTop: 10 }} />
        </div>
      </div>
    </>
  );
}

function SkCreditCard({ theme }: { theme: number }) {
  return (
    <div className={`skel-cc theme-${theme}`}>
      <div className="skel-row-between">
        <SkLine w={120} h={13} dark />
        <span className="skel-chip" />
      </div>
      <SkLine w={170} h={15} dark style={{ marginTop: 22 }} />
      <div className="skel-row-between" style={{ marginTop: 22 }}>
        <div style={{ display: "grid", gap: 6 }}>
          <SkLine w={86} h={10} dark />
          <SkLine w={104} h={20} dark />
        </div>
        <div style={{ display: "grid", gap: 6, justifyItems: "end" }}>
          <SkLine w={58} h={10} dark />
          <SkLine w={72} h={20} dark />
        </div>
      </div>
      <div className="skel skel-bar dark" style={{ marginTop: 16 }} />
      <div className="skel-row-between" style={{ marginTop: 10 }}>
        <SkLine w={90} h={10} dark />
        <SkLine w={110} h={10} dark />
      </div>
    </div>
  );
}

function CardsSkeleton() {
  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">Credit limits, billing cycles &amp; dues</p>
          <h1>Cards</h1>
        </div>
      </div>
      <div className="card">
        <SkLine w="62%" h={12} />
        <div className="skel-tiles">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skel-tile">
              <SkLine w={80} h={10} />
              <SkLine w={100} h={18} />
            </div>
          ))}
        </div>
        <div className="skel-cc-grid">
          <SkCreditCard theme={0} />
          <SkCreditCard theme={1} />
        </div>
      </div>
    </>
  );
}

function InsightsSkeleton() {
  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">Savings account pace, not just a score</p>
          <h1>Insights</h1>
        </div>
        <SkMonthNav />
      </div>
      <div className="ins-kpis" style={{ marginBottom: 14 }}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="ins-kpi">
            <SkLine w={68} h={10} />
            <SkLine w={96} h={20} style={{ margin: "6px 0" }} />
            <SkLine w={76} h={10} />
          </div>
        ))}
      </div>
      <div className="card ins-card ins-salary-card">
        <div className="skel-row-between" style={{ marginBottom: 12 }}>
          <div><SkLine w={140} h={16} style={{ marginBottom: 6 }} /><SkLine w={180} h={11} /></div>
          <span className="skel skel-pill" style={{ width: 112, height: 24 }} />
        </div>
        <div className="ins-salary-stats">
          {[0, 1, 2].map((i) => (
            <div key={i} className="ins-salary-stat">
              <SkLine w={80} h={10} />
              <SkLine w={92} h={16} />
            </div>
          ))}
        </div>
        <SkLine w="100%" h={8} />
      </div>
      <div className="skel-grid">
        <div className="skel-col">
          <div className="card skel-chart">
            <SkLine w={120} h={16} style={{ marginBottom: 6 }} />
            <SkLine w={200} h={11} style={{ marginBottom: 12 }} />
            <svg viewBox="0 0 320 140" preserveAspectRatio="none">
              <line x1="0" y1="42" x2="320" y2="42" className="skel-chart-budget" />
              <polyline className="skel-chart-line" points="0,130 40,122 80,112 120,104 160,86 200,72" />
              <line x1="200" y1="72" x2="320" y2="30" className="skel-chart-proj" />
            </svg>
          </div>
        </div>
        <div className="skel-col">
          <div className="card">
            <SkLine w={120} h={16} style={{ marginBottom: 12 }} />
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 6 }}>
              {Array.from({ length: 28 }, (_, i) => (
                <span key={i} className="skel" style={{ height: 28, borderRadius: 8 }} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}


function SkFormBody({ fields = 3 }: { fields?: number }) {
  return (
    <div className="skel-form">
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} className="skel-field">
          <SkLine w={90 + ((i * 37) % 60)} h={11} />
          <span className="skel skel-input" />
        </div>
      ))}
      <span className="skel skel-pill" style={{ width: 140, height: 40 }} />
    </div>
  );
}

function SkSettingsAccordion() {
  return (
    <div className="skel-acc-list">
      {[150, 110, 170, 190, 140, 130].map((w, i) => (
        <div key={i} className="card skel-acc">
          <div className="skel-row-between">
            <div>
              <SkLine w={w} h={14} style={{ marginBottom: 8 }} />
              <SkLine w={w + 80} h={11} />
            </div>
            <SkLine w={10} h={14} />
          </div>
          {i === 0 ? <div className="skel-acc-body"><SkFormBody fields={2} /></div> : null}
        </div>
      ))}
    </div>
  );
}

function PlanSkeleton({ page }: { page: PlanPage }) {
  const isSettings = page === "settings" || page === "hub";
  return (
    <>
      <div className="skel-desktop-only">
        <p className="eyebrow">Budgets and backups</p>
        <h1>Manage</h1>
        <div className="skel-manage-layout">
          <div className="skel-manage-nav">
            {[90, 120, 130].map((w, i) => (
              <React.Fragment key={i}>
                <div className={`skel-manage-nav-item ${i === 0 && isSettings ? "active" : ""}`}>
                  <span className="skel skel-avatar" style={{ width: 28, height: 28, borderRadius: 8 }} />
                  <div>
                    <SkLine w={w} h={13} style={{ marginBottom: 6 }} />
                    <SkLine w={w - 20} h={10} />
                  </div>
                </div>
                {i === 0 && isSettings ? (
                  <div className="skel-manage-subnav">
                    {[130, 110, 80, 150, 120, 100].map((sw, j) => <SkLine key={j} w={sw} h={11} />)}
                  </div>
                ) : null}
              </React.Fragment>
            ))}
          </div>
          <div className="card skel-manage-panel">
            <SkLine w={isSettings ? 170 : 150} h={20} style={{ marginBottom: 8 }} />
            <SkLine w={280} h={12} />
            <div className="skel-manage-divider" />
            <SkFormBody fields={isSettings ? 2 : 1} />
          </div>
        </div>
      </div>

      <div className="skel-mobile-only">
        {page === "hub" ? (
          <>
            <p className="eyebrow">Budgets and backups</p>
            <h1>Manage</h1>
            <div className="skel-tile-list">
              {[90, 120, 130].map((w, i) => (
                <div key={i} className="card skel-tile">
                  <div className="skel-row-between">
                    <span className="skel skel-avatar" style={{ width: 32, height: 32, borderRadius: 10 }} />
                    <SkLine w={8} h={12} />
                  </div>
                  <SkLine w={w} h={15} style={{ marginTop: 14, marginBottom: 8 }} />
                  <SkLine w="78%" h={11} />
                  <div className="skel-manage-divider" />
                  <SkLine w={90} h={11} />
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <SkLine w={80} h={14} style={{ marginBottom: 14 }} />
            {isSettings ? (
              <>
                <SkLine w={120} h={24} style={{ marginBottom: 14 }} />
                <SkSettingsAccordion />
              </>
            ) : (
              <div className="card skel-manage-panel">
                <SkLine w={160} h={20} style={{ marginBottom: 16 }} />
                <SkFormBody fields={2} />
              </div>
            )}
          </>
        )}
      </div>
    </>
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
  const [resetting, setResetting] = useState(false);
  const [notice, setNotice] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const otpRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mfaToken) otpRef.current?.focus();
  }, [mfaToken]);

  const submitMfa = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!mfaToken || busy) return;
    setBusy(true);
    try {
      setMessage("");
      await verifyMfaLogin(mfaToken, mfaCode);
      onDone();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Verification failed.");
      otpRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const submitAuth = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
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
    } finally {
      setBusy(false);
    }
  };

  if (mfaToken) {
    return (
      <Gate>
        <h1>Two-factor verification.</h1>
        <p>Enter the 6-digit code from your authenticator app.</p>
        <form
          onSubmit={(event) => void submitMfa(event)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setMfaToken(null);
              setMfaCode("");
              setMessage("");
            }
          }}
        >
          <Field label="Authenticator code">
            <input
              ref={otpRef}
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={mfaCode}
              onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="6-digit code"
            />
          </Field>
          {message ? <p className="warn" role="alert">{message}</p> : null}
          <button type="submit" className="primary" disabled={busy}>Verify &amp; sign in</button>
          <button
            type="button"
            className="btn-secondary"
            style={{ marginTop: 8 }}
            onClick={() => { setMfaToken(null); setMfaCode(""); setMessage(""); }}
          >
            Back to sign in
          </button>
        </form>
      </Gate>
    );
  }

  const submitReset = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setMessage("");
    if (password !== confirm) { setMessage("The two passwords do not match."); return; }
    setBusy(true);
    try {
      await resetPasswordWithMfa(username, mfaCode, password);
      setResetting(false);
      setPassword("");
      setConfirm("");
      setMfaCode("");
      setNotice("Password updated. Sign in with your new password.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Password reset failed.");
    } finally {
      setBusy(false);
    }
  };

  if (resetting) {
    return (
      <Gate>
        <h1>Reset password.</h1>
        <p>Enter your username, your 6-digit MFA authenticator code, and a new password.</p>
        <form onSubmit={(event) => void submitReset(event)}>
          <Field label="Username">
            <input autoFocus autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Username" />
          </Field>
          <Field label="Authenticator code (MFA required)">
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={mfaCode}
              onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="6-digit code"
            />
          </Field>
          <Field label="New password">
            <input type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 10 characters" />
          </Field>
          <Field label="Repeat new password">
            <input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} placeholder="Repeat new password" />
          </Field>
          {message ? <p className="warn" role="alert">{message}</p> : null}
          <button type="submit" className="primary" disabled={busy}>Update password</button>
          <button
            type="button"
            className="btn-secondary"
            style={{ marginTop: 8 }}
            onClick={() => { setResetting(false); setPassword(""); setConfirm(""); setMfaCode(""); setMessage(""); }}
          >
            Back to sign in
          </button>
        </form>
      </Gate>
    );
  }

  return (
    <Gate>
      <h1>{mode === "register" ? "Create your login." : "Sign in."}</h1>
      {notice ? <p className="settings-msg" style={{ marginTop: 0, marginBottom: 12 }}>{notice}</p> : null}
      <form onSubmit={(event) => void submitAuth(event)}>
        <Field label="Username">
          <input autoFocus autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Username" />
        </Field>
        <Field label="Password">
          <input type="password" autoComplete={mode === "register" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Password" />
        </Field>
        {mode === "register" ? (
          <Field label="Repeat password">
            <input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} placeholder="Repeat password" />
          </Field>
        ) : null}
        {message ? <p className="warn" role="alert">{message}</p> : null}
        <button type="submit" className="primary" disabled={busy}>
          {mode === "register" ? "Create user and continue" : "Sign in"}
        </button>
        {mode === "login" ? (
          <div style={{ marginTop: 12, textAlign: "center" }}>
            <button
              type="button"
              className="cash-time-link"
              onClick={() => { setResetting(true); setPassword(""); setConfirm(""); setMfaCode(""); setMessage(""); setNotice(""); }}
            >
              Forgot password?
            </button>
          </div>
        ) : null}
      </form>
    </Gate>
  );
}

function Onboarding({ session, onDone }: { session: LedgerSession; onDone: () => Promise<void> }) {
  const [budget, setBudget] = useState("60000");
  return (
    <Gate>
      <h1>See where the month is headed.</h1>
      <p>Type a payment, set a monthly budget, and import a bank statement. Your MoneyTracker data is stored in your Supabase project.</p>
      <Field label="Monthly budget (₹)">
        <input value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="60000" />
      </Field>
      <button className="primary" onClick={async () => {
        const budgetPaise = parsePaise(budget);
        const month = yearMonthContaining(nowIso());
        if (budgetPaise && budgetPaise > 0) {
          session.state.budgets = [{ month, currencyCode: "INR", overallLimitPaise: budgetPaise, categories: [] }];
        }
        await session.persist();
        await onDone();
      }}>Continue</button>
    </Gate>
  );
}

const DARK_SURFACES = ".balance-card, .cc-face, .story-navy, .skel-balance, .skel-cc";
const GLASS_LAYERS = ".topline, .mobile-nav, .fab, .toast";

function glassTintFor(layer: HTMLElement): "dark" | "light" {
  const rect = layer.getBoundingClientRect();
  if (!rect.width || !rect.height) return "light";
  const y = rect.top + rect.height / 2;
  let darkHits = 0;
  for (const fraction of [0.15, 0.5, 0.85]) {
    const below = document
      .elementsFromPoint(rect.left + rect.width * fraction, y)
      .find((node) => !layer.contains(node) && !node.closest(GLASS_LAYERS));
    if (below?.closest(DARK_SURFACES)) darkHits += 1;
  }
  return darkHits >= 2 ? "dark" : "light";
}

function Shell({ session, username, tick, refresh, onReload, onLock }: { session: LedgerSession; username: string | null; tick: number; refresh: () => void; onReload: () => Promise<void>; onLock: () => Promise<void> }) {
  const initial = routeFromPath(window.location.pathname);
  const [tab, setTab] = useState<Tab>(initial.tab);
  // Keep navigation feedback urgent; defer mounting data-heavy screen content.
  const renderedTab = useDeferredValue(tab);
  const [adding, setAdding] = useState(false);
  const [addPresetCash, setAddPresetCash] = useState(false);
  const openAdd = (cashPreset = false) => {
    setAddPresetCash(cashPreset);
    setAdding(true);
  };
  const closeAdd = () => {
    setAdding(false);
    setAddPresetCash(false);
  };
  const [planPage, setPlanPage] = useState<PlanPage>(initial.planPage);
  const renderedPlanPage = useDeferredValue(planPage);
  const [wrapOpen, setWrapOpen] = useState(false);
  const [wrapWeekStartIso, setWrapWeekStartIso] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [searchFocusTick, setSearchFocusTick] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const [drill, setDrill] = useState<PaymentsDrill | null>(null);
  void tick;

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 64);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Deep link from the cash-reminder push notification: /savings?add=cash
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("add") === "cash") {
      openAdd(true);
      params.delete("add");
      const query = params.toString();
      window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    }
    // Runs once on mount; openAdd is stable enough for this one-shot check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const liquidGlass = session.state.settings.liquidGlassEnabled ?? true;
  useEffect(() => {
    if (liquidGlass) document.documentElement.dataset.glass = "true";
    else delete document.documentElement.dataset.glass;
    try {
      localStorage.setItem(LIQUID_GLASS_PREF_KEY, liquidGlass ? "1" : "0");
    } catch {
      // Storage unavailable; the in-memory setting still applies for this session.
    }
  }, [liquidGlass]);

  useEffect(() => {
    if (!liquidGlass) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      document.querySelectorAll<HTMLElement>(".brandbar, .mobile-nav, .fab").forEach((layer) => {
        const tint = glassTintFor(layer);
        if (layer.dataset.glassTint !== tint) layer.dataset.glassTint = tint;
      });
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    schedule();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      document.querySelectorAll<HTMLElement>("[data-glass-tint]").forEach((layer) => delete layer.dataset.glassTint);
    };
  }, [liquidGlass]);

  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tabs = tabsRef.current;
    if (!tabs) return;
    const measure = () => {
      const active = tabs.querySelector<HTMLElement>(".tab.active");
      if (!active) {
        delete tabs.dataset.indicator;
        return;
      }
      const tabsRect = tabs.getBoundingClientRect();
      const activeRect = active.getBoundingClientRect();
      tabs.style.setProperty("--tab-x", `${activeRect.left - tabsRect.left}px`);
      tabs.style.setProperty("--tab-w", `${activeRect.width}px`);
      if (!tabs.dataset.indicator) {
        tabs.dataset.indicator = "init";
        window.requestAnimationFrame(() => {
          if (tabs.dataset.indicator) tabs.dataset.indicator = "true";
        });
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(tabs);
    tabs.querySelectorAll(".tab").forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [tab]);

  const navigate = (nextTab: Tab, nextPlanPage: PlanPage = "hub") => {
    setDrill(null);
    setTab(nextTab);
    setPlanPage(nextPlanPage);
    const nextPath = pathForRoute(nextTab, nextPlanPage);
    if (window.location.pathname !== nextPath) {
      window.history.pushState(null, "", nextPath);
    }
  };

  useEffect(() => {
    const onPopState = () => {
      const next = routeFromPath(window.location.pathname);
      setTab(next.tab);
      setPlanPage(next.planPage);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const notify = (msg: string) => {
    setToast(msg);
  };
  const openWeeklyWrap = (weekStartIso = weekDays(nowIso())[0]) => {
    setWrapWeekStartIso(weekStartIso);
    setWrapOpen(true);
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeAdd();
        setWrapOpen(false);
        return;
      }
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        openAdd();
      } else if (event.key === "/") {
        event.preventDefault();
        navigate("payments");
        setSearchFocusTick((n) => n + 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const navItems: Array<[Tab, string, string, React.ReactNode]> = [
    ["home", "Home", "Home", <HomeIcon size={16} key="home" />],
    ["payments", "Savings Account", "Savings", <ReceiptIcon size={16} key="payments" />],
    ["cards", "Cards", "Cards", <CardIcon size={16} key="cards" />],
    ["insights", "Insights", "Insights", <ChartIcon size={16} key="insights" />],
    ["plan", "Manage", "Manage", <CompassIcon size={16} key="plan" />],
  ];

  return (
    <>
      <div className="topline">
        <nav className="brandbar" aria-label="Main navigation">
          <BrandMark />
          <div className="tabs" ref={tabsRef}>
            {navItems.map(([id, label, , icon]) => (
              <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => navigate(id, "hub")}>
                {icon}
                <span>{label}</span>
              </button>
            ))}
          </div>
          <button
            className="mobile-wrap-btn"
            onClick={() => openWeeklyWrap(tab === "home" && wrapWeekStartIso ? wrapWeekStartIso : undefined)}
            aria-label="Weekly wrap"
            title="Weekly wrap"
          >
            <SparklesIcon size={16} />
          </button>
        </nav>
      </div>
      <div className="shell">
        {session.isDemo ? (
          <div className="demo-banner" role="status">
            <div>
              <strong>Demo mode</strong>
              <span>You're viewing sample data. Changes here aren't saved, and your real MoneyTracker data is untouched.</span>
            </div>
            <button
              type="button"
              onClick={async () => {
                session.setDemoMode(false);
                window.localStorage.removeItem("mmt-demo-mode");
                window.dispatchEvent(new CustomEvent("mmt-demo-mode-change", { detail: false }));
                await session.persist();
                refresh();
                notify("Demo mode off · showing your MoneyTracker data");
              }}
            >
              Exit demo
            </button>
          </div>
        ) : null}
        {renderedTab === "home" ? (
          <HomeScreen
            session={session}
            username={username}
            refresh={refresh}
            onReload={onReload}
            onNotify={notify}
            onAdd={() => openAdd()}
            onOpenPlan={(page) => navigate("plan", page)}
            onWrap={openWeeklyWrap}
            onWeekStartChange={setWrapWeekStartIso}
          />
        ) : null}
        {renderedTab === "payments" ? (
          <PaymentsScreen
            key={drill ? JSON.stringify(drill) : "all"}
            session={session}
            refresh={refresh}
            onNotify={notify}
            onAdd={() => openAdd()}
            searchFocusTick={searchFocusTick}
            drill={drill}
          />
        ) : null}
        {renderedTab === "cards" ? <CardsScreen session={session} refresh={refresh} /> : null}
        {renderedTab === "insights" ? <InsightsScreen session={session} onAddCash={() => openAdd(true)} /> : null}
        {renderedTab === "plan" ? <PlanScreen session={session} refresh={refresh} page={renderedPlanPage} setPage={(next) => navigate("plan", next)} onLock={onLock} /> : null}
      </div>
      <nav className={`mobile-nav ${scrolled ? "show-tablet" : ""}`} aria-label="Mobile navigation">
        {navItems.map(([id, , shortLabel, icon]) => (
          <button key={id} className={tab === id ? "active" : ""} onClick={() => navigate(id, "hub")}>
            {icon}
            <span>{shortLabel}</span>
          </button>
        ))}
      </nav>
      {tab === "payments" ? (
        <button className="fab" onClick={() => openAdd()} aria-label="Add payment" title="Add payment (Shortcut: N)">
          <PlusIcon size={20} />
          <span>Add</span>
          <span className="kbd">N</span>
        </button>
      ) : null}
      {adding ? (
        <AddSheet
          key={addPresetCash ? "add-cash" : "add-std"}
          session={session}
          refresh={() => { refresh(); notify("Payment saved"); }}
          onClose={closeAdd}
          initialMode={addPresetCash ? "manual" : undefined}
          initialMethod={addPresetCash ? "Cash" : undefined}
        />
      ) : null}
      {wrapOpen ? <WrapStory session={session} weekStartIso={wrapWeekStartIso ?? weekDays(nowIso())[0]} onClose={() => setWrapOpen(false)} /> : null}
      {toast ? (
        <div className="toast" role="status" aria-live="polite">
          <CheckIcon size={15} />
          <span>{toast}</span>
        </div>
      ) : null}
    </>
  );
}

function MonthNav({ offset, setOffset, back = 180, forward = 0 }: { offset: number; setOffset: React.Dispatch<React.SetStateAction<number>>; back?: number; forward?: number }) {
  const now = yearMonthContaining(nowIso());
  const current = addMonths(now, offset) ?? now;
  const minMonth = addMonths(now, -back) ?? now;
  const maxMonth = addMonths(now, forward) ?? now;
  const fmt = (ym: { year: number; month: number }) => `${ym.year}-${String(ym.month).padStart(2, "0")}`;
  return (
    <div className="monthnav">
      <button className="iconbtn" type="button" aria-label="Older month" disabled={offset <= -back} onClick={() => setOffset((value) => Math.max(-back, value - 1))}><ChevronLeftIcon size={18} /></button>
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
      <button className="iconbtn" type="button" aria-label="Newer month" disabled={offset >= forward} onClick={() => setOffset((value) => Math.min(forward, value + 1))}><ChevronRightIcon size={18} /></button>
    </div>
  );
}

function savingsViewTransactions(rows: Transaction[]): Transaction[] {
  return rows
    .filter((txn) => txn.paymentMethod !== "Credit Card" && (txn.cardLast4 == null || txn.flags.isLiabilitySettlement))
    .map((txn) =>
      txn.flags.isLiabilitySettlement
        ? { ...txn, flags: { ...txn.flags, countsAsConsumptionExpense: true } }
        : txn,
    );
}

function HomeScreen({ session, username, refresh, onReload, onNotify, onAdd, onOpenPlan, onWrap, onWeekStartChange }: { session: LedgerSession; username: string | null; refresh: () => void; onReload: () => Promise<void>; onNotify: (msg: string) => void; onAdd: () => void; onOpenPlan: (page: PlanPage) => void; onWrap: (weekStartIso: string) => void; onWeekStartChange: (weekStartIso: string) => void }) {
  const today = nowIso();
  const [weekShift, setWeekShift] = useState(0);
  const [selectedIso, setSelectedIso] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const days = weekDays(addDays(today, weekShift * 7));
  useEffect(() => onWeekStartChange(days[0]), [days[0], onWeekStartChange]);
  const focusIso = selectedIso && days.some((iso) => startOfIndiaDay(iso) === startOfIndiaDay(selectedIso))
    ? selectedIso
    : weekShift === 0
      ? today
      : days[0];
  const parts = indiaParts(focusIso);
  const month = yearMonthContaining(focusIso);
  const viewingToday = startOfIndiaDay(focusIso) === startOfIndiaDay(today);
  const savingsTransactions = useMemo(
    () => savingsViewTransactions(session.visibleTransactions()),
    [session, session.state.transactions],
  );
  // Aggregate gross daily spending once for the headline, week total, and markers.
  const dailyGrossSpend = useMemo(() => {
    const totals = new Map<number, number>();
    for (const txn of savingsTransactions) {
      if (!affectsTotals(txn)) continue;
      if (!txn.flags.countsAsConsumptionExpense && txn.transactionType !== "Expense") continue;
      const day = startOfIndiaDay(txn.transactionDate);
      totals.set(day, (totals.get(day) ?? 0) + Math.abs(txn.amountPaise));
    }
    return totals;
  }, [savingsTransactions]);
  const transactions = useMemo(
    () => savingsTransactions.filter((txn) => txn.reviewStatus === "confirmed"),
    [savingsTransactions],
  );
  const figures = useMemo(() => summarizeMonth(savingsTransactions, month), [savingsTransactions, month.year, month.month]);
  const budget = useMemo(
    () => session.state.budgets.find((item) => item.month.year === month.year && item.month.month === month.month),
    [session.state.budgets, month.year, month.month],
  );
  const budgetLimitPaise = budget?.overallLimitPaise ?? null;
  const todayDay = startOfIndiaDay(today);
  const pace = useMemo(
    () => monthPace(savingsTransactions, month, viewingToday ? today : focusIso, budgetLimitPaise),
    [savingsTransactions, month.year, month.month, viewingToday, todayDay, focusIso, budgetLimitPaise],
  );
  // The "You spent" headline is gross spending; refunds are shown separately
  // and must not cancel today's purchase total.
  const daySpend = dailyGrossSpend.get(startOfIndiaDay(focusIso)) ?? 0;
  const sbBalance = useMemo(() => session.savingsBalanceAvailable(), [session, session.state.transactions, session.state.savingsStartingBalance]);
  const incomeLeftPaise = figures.incomePaise - figures.consumptionExpensePaise;
  const incomeDailyAllowancePaise = figures.incomePaise > 0
    ? Math.trunc(Math.max(0, incomeLeftPaise) / Math.max(1, pace.remainingDays))
    : null;
  const budgetCrossedByPaise = budget?.overallLimitPaise != null && figures.consumptionExpensePaise > budget.overallLimitPaise
    ? figures.consumptionExpensePaise - budget.overallLimitPaise
    : null;
  const [filter, setFilter] = useState<PayFilter>("all");
  const weekday = WEEKDAYS[new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()];
  const visible = useMemo(() => transactions
    .filter((txn) => {
      if (filter === "spent") return txn.flags.countsAsConsumptionExpense;
      if (filter === "received") return txn.flags.countsAsIncome || txn.transactionType === "Refund";
      return true;
    })
    .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate)), [transactions, filter]);
  const focusDay = startOfIndiaDay(focusIso);
  const weekDayKeys = useMemo(() => new Set(days.map((day) => startOfIndiaDay(day))), [days.join("|")]);
  const { focusRows, earlier } = useMemo(() => {
    const selected: Transaction[] = [];
    const previous: Transaction[] = [];
    for (const txn of visible) {
      const txnDay = startOfIndiaDay(txn.transactionDate);
      if (txnDay === focusDay) selected.push(txn);
      else if (weekDayKeys.has(txnDay)) previous.push(txn);
    }
    return { focusRows: selected, earlier: previous };
  }, [visible, focusDay, weekDayKeys]);
  const weekSpentPaise = useMemo(() => {
    let total = 0;
    for (const day of weekDayKeys) total += dailyGrossSpend.get(day) ?? 0;
    return total;
  }, [dailyGrossSpend, weekDayKeys]);
  const istHour = new Date(Date.now() + 5.5 * 60 * 60 * 1000).getUTCHours();
  const greeting = istHour < 5 ? "Good night" : istHour < 12 ? "Good morning" : istHour < 17 ? "Good afternoon" : "Good evening";
  const rawName = session.state.settings.displayName?.trim() || username?.trim() || "";
  const displayName = rawName ? rawName.charAt(0).toUpperCase() + rawName.slice(1) : "there";
  const balanceRupees = sbBalance ? displayPaise(sbBalance.availablePaise) : null;
  const [balanceMain, balanceFraction] = balanceRupees ? balanceRupees.split(".") : [null, null];
  const budgetLimit = budget?.overallLimitPaise ?? null;
  const budgetPct = budgetLimit ? Math.trunc((figures.consumptionExpensePaise * 100) / budgetLimit) : 0;
  const monthShort = MONTHS[month.month - 1].slice(0, 3);
  return (
    <>
      <div className="greet-row">
        <div className="greet">
          <small>{greeting}</small>
          <strong>{displayName}</strong>
        </div>
        <div className="greet-actions">
          <button className="iconbtn desktop-wrap-btn" onClick={() => onWrap(days[0])} aria-label="Weekly wrap" title="Weekly wrap">
            <SparklesIcon size={16} />
          </button>
        </div>
      </div>
      <div className="kicker date-row">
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
      <div className="screen-grid home-grid">
      <section className="col-main">
      <div className="balance-card">
        <small className="balance-label">
          Savings balance
          {session.state.savingsAccount ? ` · ${session.state.savingsAccount.bankName}${session.state.savingsAccount.last4 ? ` ••${session.state.savingsAccount.last4}` : ""}` : ""}
        </small>
        {balanceMain ? (
          <div className="balance-big">{balanceMain}<em>.{balanceFraction}</em></div>
        ) : (
          <button type="button" className="balance-setup" onClick={() => onOpenPlan("settings")}>Set your starting balance ›</button>
        )}
        <div className="balance-chips">
          <div className="balance-chip up">
            <small>Income · {monthShort}</small>
            <strong>+{compact(figures.incomePaise)}</strong>
          </div>
          <div className="balance-chip">
            <small>Spent · {monthShort}</small>
            <strong>{displayPaise(figures.consumptionExpensePaise).replace(/\.\d+$/, "")}</strong>
          </div>
        </div>
        <div className={`balance-bar ${budgetLimit && budgetPct > 100 ? "over" : ""}`}>
          <i style={{ width: `${Math.min(100, budgetPct)}%` }} />
        </div>
        <div className="balance-cap">
          {budgetLimit ? (
            <>
              <span>Budget {displayPaise(budgetLimit).replace(/\.00$/, "")}</span>
              <span>{budgetPct}% used · {pace.remainingDays} {pace.remainingDays === 1 ? "day" : "days"} left</span>
            </>
          ) : (
            <>
              <span>No monthly budget</span>
              <button type="button" className="balance-link" onClick={() => onOpenPlan("budget")}>Set budget ›</button>
            </>
          )}
        </div>
      </div>
      <div className="weekwrap">
        <button className="iconbtn" type="button" aria-label="Older week" disabled={weekShift <= -800} onClick={() => setWeekShift((value) => Math.max(-800, value - 1))}><ChevronLeftIcon size={18} /></button>
        <div className="week">
          {days.map((iso, index) => {
            const day = indiaParts(iso);
            const dayStart = startOfIndiaDay(iso);
            const todayStart = startOfIndiaDay(today);
            const isFuture = dayStart > todayStart;
            const spent = !isFuture && (dailyGrossSpend.get(dayStart) ?? 0) > 0;
            const isToday = dayStart === todayStart;
            const isFocus = dayStart === startOfIndiaDay(focusIso);
            return (
              <button
                key={iso}
                type="button"
                disabled={isFuture}
                onClick={() => { if (!isFuture) setSelectedIso(iso); }}
                style={{ background: "transparent", border: 0, padding: 0 }}
              >
                <span>{WEEK[index]}</span>
                <div className={`day ${spent ? "spent" : ""} ${isToday ? "today" : ""} ${isFocus && !isToday ? "focus" : ""} ${isFuture ? "future" : ""}`}>{day.day}</div>
              </button>
            );
          })}
        </div>
        <button className="iconbtn" type="button" aria-label="Newer week" disabled={weekShift >= 0} onClick={() => setWeekShift((value) => Math.min(0, value + 1))}><ChevronRightIcon size={18} /></button>
      </div>
      <div className="hero">You spent<br /><em>{displayPaise(daySpend)}</em> {viewingToday ? "today." : `on ${parts.day} ${MONTHS[parts.month - 1]}.`}</div>
      {figures.incomePaise > 0 ? (
        <p className="green">
          {displayPaise(figures.incomePaise)} came in · {displayPaise(figures.consumptionExpensePaise)} spent ·{" "}
        </p>
      ) : null}
      <div className="card sage">
        <h2>This week</h2>
        {visible.length > 0 ? (
          <div className="inset split">
            <span>This week spent {displayPaise(weekSpentPaise)}</span>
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

function defaultStartingDate(): string {
  const parts = indiaParts(nowIso());
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-28`;
}

function SavingsBalanceCard({ session }: { session: LedgerSession }) {
  const bal = session.savingsBalanceAvailable();
  if (!bal) return null;
  const parts = indiaParts(nowIso());
  const monthStartDate = `${parts.year}-${String(parts.month).padStart(2, "0")}-01`;
  const preMonthFlow = bal.asOfDate < monthStartDate
    ? session.savingsTransactions()
      .filter((txn) => {
        if (!affectsTotals(txn)) return false;
        const d = indiaDateString(txn.transactionDate);
        return d >= bal.asOfDate && d < monthStartDate;
      })
      .reduce((sum, txn) => sum + txn.flags.householdCashFlowPaise, 0)
    : 0;
  const monthStartPaise = bal.startingBalancePaise + preMonthFlow;
  return (
    <div className="card savings-balance-card">
      <div className="split">
        <h2>SB balance available</h2>
        <strong className="sb-available-amt">{displayPaise(bal.availablePaise)}</strong>
      </div>
      <div className="savings-balance-stats">
        <div><p>Starting balance ({formatYmdLabel(monthStartDate)})</p><strong>{displayPaise(monthStartPaise)}</strong></div>
      </div>
    </div>
  );
}

function PaymentsScreen({ session, refresh, onNotify, onAdd, searchFocusTick, drill = null }: { session: LedgerSession; refresh: () => void; onNotify: (msg: string) => void; onAdd: () => void; searchFocusTick: number; drill?: PaymentsDrill | null }) {
  const [offset, setOffsetState] = useState(drill?.offset ?? 0);
  const [query, setQuery] = useState("");
  const [chip, setChip] = useState("All");
  const [payFilter, setPayFilter] = useState<PayFilter>("all");
  const [method, setMethod] = useState<string>("All");
  const [categoryFilter, setCategoryFilter] = useState<{ id: string; name: string } | null>(
    drill?.categoryID ? { id: drill.categoryID, name: drill.categoryName ?? drill.categoryID } : null,
  );
  const [dayFilter, setDayFilter] = useState<number | null>(drill?.day ?? null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const setOffset: React.Dispatch<React.SetStateAction<number>> = (value) => {
    setOffsetState(value);
    setDayFilter(null);
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reviewID = params.get("review");
    if (!reviewID) return;
    if (session.visibleTransactions().some((txn) => txn.id === reviewID)) setOpenId(reviewID);
    params.delete("review");
    const query = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }, [session]);

  useEffect(() => {
    if (searchFocusTick > 0) searchRef.current?.focus();
  }, [searchFocusTick]);

  const todayIso = nowIso();
  // Keep month controls responsive; expensive transaction filtering follows the latest settled offset.
  const deferredOffset = useDeferredValue(offset);
  const month = useMemo(() => addMonths(yearMonthContaining(todayIso), deferredOffset) ?? yearMonthContaining(todayIso), [todayIso.slice(0, 10), deferredOffset]);
  const allCategories = session.state.categories.length > 0 ? session.state.categories : CategoryCatalog.standard().categories;
  const methodChips: string[] = ["All", "UPI", "Debit Card", "Net Banking", "Bank Transfer", "Cash", "Wallet", "Other"];
  const visibleTransactions = useMemo(() => session.visibleTransactions(), [session, session.state.transactions]);
  const filteredPayments = useMemo(() => {
    const result: Transaction[] = [];
    let spentTotal = 0;
    let receivedTotal = 0;
    const normalizedQuery = query.toLowerCase();

    // Apply all filters in one pass and calculate footer totals as rows are
    // accepted, avoiding temporary arrays and two additional ledger scans.
    for (const txn of visibleTransactions) {
      if (txn.paymentMethod === "Credit Card" || !yearMonthContains(month, txn.transactionDate)) continue;
      const searchable = `${txn.merchant} ${txn.amountPaise} ${txn.categoryID} ${txn.paymentMethod}`.toLowerCase();
      if (normalizedQuery && !searchable.includes(normalizedQuery) && !displayPaise(txn.amountPaise).includes(query)) continue;
      if (chip !== "All" && txn.categoryID !== chip) continue;
      if (method !== "All" && !(method.startsWith("card:") ? txn.cardLast4 === method.slice(5) : txn.paymentMethod === method)) continue;
      const kind = paymentKind(txn);
      if (payFilter !== "all" && kind !== payFilter) continue;
      if (categoryFilter && txn.categoryID !== categoryFilter.id) continue;
      if (dayFilter != null && indiaParts(txn.transactionDate).day !== dayFilter) continue;

      result.push(txn);
      if (kind === "spent") spentTotal += Math.abs(txn.amountPaise);
      if (kind === "received") receivedTotal += Math.abs(txn.amountPaise);
    }
    result.sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
    return { rows: result, spentTotal, receivedTotal };
  }, [visibleTransactions, month.year, month.month, query, chip, method, payFilter, categoryFilter, dayFilter]);
  const { rows, spentTotal, receivedTotal } = filteredPayments;
  const groups = groupByDay(rows);
  const open = visibleTransactions.find((txn) => txn.id === openId) ?? null;
  const activeSheetFilters = (chip !== "All" ? 1 : 0) + (method !== "All" ? 1 : 0);
  const activeCategoryName = chip === "All" ? null : (allCategories.find((item) => item.id === chip)?.name ?? chip);
  const hasFilters = Boolean(query.trim()) || chip !== "All" || payFilter !== "all" || method !== "All" || categoryFilter != null || dayFilter != null;
  const clearFilters = () => {
    setQuery("");
    setChip("All");
    setPayFilter("all");
    setMethod("All");
    setCategoryFilter(null);
    setDayFilter(null);
  };
  return (
    <>
      <p className="eyebrow">Bank account transactions</p>
      <div className="split page-head">
        <h1>Savings Account</h1>
        <MonthNav offset={offset} setOffset={setOffset} />
      </div>
      <SavingsBalanceCard session={session} />
      <div className="screen-grid payments-grid">
      <aside className="col-filters">
      <div className="pay-search-row">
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
        {!isDesktop ? (
          <button
            type="button"
            className={`pay-filter-btn ${activeSheetFilters > 0 ? "active" : ""}`}
            onClick={() => setFiltersOpen(true)}
          >
            <SlidersIcon size={15} />
            <span>Filters</span>
            {activeSheetFilters > 0 ? <span className="pay-filter-badge">{activeSheetFilters}</span> : null}
          </button>
        ) : null}
      </div>
      {isDesktop ? (
        <>
          <p className="pay-filter-label">Categories</p>
          <div className="wrap">
            <button type="button" className={`pill ${chip === "All" ? "active" : ""}`} onClick={() => setChip("All")}>All</button>
            {allCategories.map((item) => (
              <button key={item.id} type="button" className={`pill ${chip === item.id ? "active" : ""}`} onClick={() => setChip(item.id)}>{item.name}</button>
            ))}
          </div>
          <p className="pay-filter-label" style={{ marginTop: 10 }}>Payment methods</p>
          <div className="wrap">
            {methodChips.map((item) => (
              <button key={item} type="button" className={`pill ${method === item ? "active" : ""}`} onClick={() => setMethod(item)}>{item === "All" ? "All methods" : item}</button>
            ))}
          </div>
        </>
      ) : null}
      {(!isDesktop && (activeCategoryName || method !== "All")) || categoryFilter || dayFilter != null ? (
        <div className="wrap" style={{ marginTop: 8 }}>
          {!isDesktop && activeCategoryName ? (
            <span className="removable-chip">
              {activeCategoryName}
              <button type="button" aria-label={`Remove ${activeCategoryName} filter`} onClick={() => setChip("All")}><XIcon size={12} /></button>
            </span>
          ) : null}
          {!isDesktop && method !== "All" ? (
            <span className="removable-chip">
              {method}
              <button type="button" aria-label={`Remove ${method} filter`} onClick={() => setMethod("All")}><XIcon size={12} /></button>
            </span>
          ) : null}
          {categoryFilter ? (
            <span className="removable-chip">
              {categoryFilter.name}
              <button type="button" aria-label={`Remove ${categoryFilter.name} filter`} onClick={() => setCategoryFilter(null)}><XIcon size={12} /></button>
            </span>
          ) : null}
          {dayFilter != null ? (
            <span className="removable-chip">
              {dayFilter} {MONTHS[month.month - 1].slice(0, 3)}
              <button type="button" aria-label="Remove day filter" onClick={() => setDayFilter(null)}><XIcon size={12} /></button>
            </span>
          ) : null}
        </div>
      ) : null}
      </aside>
      <section className="col-list">
      <div className="segmented pay-direction" role="group" aria-label="Show spent, received, or all payments">
        {([["all", "All"], ["spent", "Spent"], ["received", "Received"]] as Array<[PayFilter, string]>).map(([item, label]) => (
          <button key={item} type="button" className={payFilter === item ? "active" : ""} aria-pressed={payFilter === item} onClick={() => setPayFilter(item)}>{label}</button>
        ))}
      </div>
      {groups.length > 0 ? (
        groups.map((group) => <DayGroup key={group.title} title={group.title} rows={group.rows} session={session} onOpen={setOpenId} />)
      ) : (
        <div className="card empty-state">
          <span className="empty-ico"><ReceiptIcon size={22} /></span>
          <strong>{hasFilters ? "No matching payments" : "No payments in this month"}</strong>
          <p>{hasFilters ? "Try clearing your search or category/method filters." : "Add a payment or import a bank statement to populate this month."}</p>
          {hasFilters ? (
            <button className="btn-secondary" style={{ maxWidth: 180, marginTop: 4 }} onClick={clearFilters}>Clear filters</button>
          ) : (
            <p style={{ marginTop: 4 }}>Tap the floating + Add button below to add one.</p>
          )}
        </div>
      )}
      <div className="filter-summary">
        <span>
          {rows.length} payment{rows.length === 1 ? "" : "s"}
          {" · "}<span className="sum-spent">Spent {spentTotal > 0 ? `-${displayPaise(spentTotal)}` : displayPaise(0)}</span>
          {" · "}<span className="sum-received">Received {receivedTotal > 0 ? `+${displayPaise(receivedTotal)}` : displayPaise(0)}</span>
        </span>
        {hasFilters ? (
          <button className="ghost" onClick={clearFilters}>Clear filters</button>
        ) : null}
      </div>
      </section>
      </div>
      {open ? <EditSheet session={session} transaction={open} refresh={() => { refresh(); onNotify("Payment updated"); }} onClose={() => setOpenId(null)} /> : null}
      {filtersOpen ? (
        <div className="sheet" onClick={() => setFiltersOpen(false)}>
          <div className="panel" onClick={(event) => event.stopPropagation()}>
            <div className="handle" />
            <div className="sheet-head">
              <h2>Filters</h2>
              <button className="iconbtn" type="button" onClick={() => setFiltersOpen(false)} aria-label="Close"><XIcon size={16} /></button>
            </div>
            <p className="pay-filter-label">Categories</p>
            <div className="wrap">
              <button type="button" className={`pill ${chip === "All" ? "active" : ""}`} onClick={() => setChip("All")}>All</button>
              {allCategories.map((item) => (
                <button key={item.id} type="button" className={`pill ${chip === item.id ? "active" : ""}`} onClick={() => setChip(item.id)}>{item.name}</button>
              ))}
            </div>
            <p className="pay-filter-label" style={{ marginTop: 14 }}>Payment methods</p>
            <div className="wrap">
              {methodChips.map((item) => (
                <button key={item} type="button" className={`pill ${method === item ? "active" : ""}`} onClick={() => setMethod(item)}>{item === "All" ? "All methods" : item}</button>
              ))}
            </div>
            <div className="pay-sheet-foot">
              <button type="button" className="btn-secondary" onClick={() => { setChip("All"); setMethod("All"); setFiltersOpen(false); }}>Reset</button>
              <button type="button" className="primary" style={{ marginTop: 0 }} onClick={() => setFiltersOpen(false)}>
                Show {rows.length} payment{rows.length === 1 ? "" : "s"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function CashSplitBar({
  cashInPaise,
  loggedPaise,
  unaccountedPaise,
  loggedPct,
}: {
  cashInPaise: number;
  loggedPaise: number;
  unaccountedPaise: number;
  loggedPct: number;
}) {
  const allLogged = unaccountedPaise <= 0;
  const noWithdrawals = cashInPaise <= 0;
  // Keep a sliver of a non-zero segment visible so a small share never disappears.
  const loggedWidth = allLogged ? 100 : loggedPaise > 0 ? Math.max(4, Math.min(96, loggedPct)) : 0;
  const status = noWithdrawals
    ? `${displayPaise(loggedPaise)} spent from cash on hand — no withdrawals tracked`
    : allLogged
      ? "Every rupee withdrawn is accounted for"
      : loggedPaise <= 0
        ? `Nothing logged yet — where did ${displayPaise(unaccountedPaise)} go?`
        : loggedPct >= 75
          ? `Almost there — just ${displayPaise(unaccountedPaise)} left to log`
          : `${loggedPct}% logged · ${displayPaise(unaccountedPaise)} still in your pocket?`;

  return (
    <div className="cash-split">
      <div
        className="cash-split-bar"
        role="img"
        aria-label={`Of ${displayPaise(cashInPaise)} withdrawn, ${displayPaise(loggedPaise)} logged and ${displayPaise(unaccountedPaise)} unaccounted`}
      >
        {loggedWidth > 0 ? <span className="cash-split-logged" style={{ width: `${loggedWidth}%` }} /> : null}
        {!allLogged ? <span className="cash-split-open" style={{ width: `${100 - loggedWidth}%` }} /> : null}
      </div>
      <div className="cash-split-legend">
        <span><i className="dot logged" /> Logged</span>
        <span><i className="dot open" /> Unaccounted</span>
      </div>
      <p className={`cash-split-status ${allLogged ? "done" : loggedPaise <= 0 ? "idle" : ""}`}>{status}</p>
    </div>
  );
}

function InsightsScreen({ session, onAddCash }: { session: LedgerSession; onAddCash: () => void }) {
  const [offset, setOffset] = useState(0);
  const [expandedSalaryCycle, setExpandedSalaryCycle] = useState<string | null>(null);
  const todayIso = nowIso();
  // Keep month controls responsive; expensive transaction filtering follows the latest settled offset.
  const deferredOffset = useDeferredValue(offset);
  const month = useMemo(() => addMonths(yearMonthContaining(todayIso), deferredOffset) ?? yearMonthContaining(todayIso), [todayIso.slice(0, 10), deferredOffset]);
  // Insights covers the savings account only; credit card spends and bill payments live on the Cards page.
  const savingsTransactions = useMemo(
    () => savingsViewTransactions(session.visibleTransactions()),
    [session, session.state.transactions],
  );
  const salaryDay = session.state.settings.salaryDay ?? 28;
  const savingsAsOfDate = session.state.savingsStartingBalance?.asOfDate ?? null;
  const cardBills = useMemo(() => session.state.creditCards.reduce((sum, card) => {
    const st = session.cardStatus(card);
    return sum + (st.outstandingPaise ?? 0);
  }, 0), [session, session.state.creditCards, session.state.transactions]);

  const dateIndependent = useMemo(() => ({
    wrap: weeklyWrap(savingsTransactions, todayIso),
    salaryCycles: buildSalaryCycleHistory(savingsTransactions, todayIso, salaryDay, 4),
    cashWallet: cashWalletSummary(savingsTransactions, savingsAsOfDate),
    savingsBal: session.savingsBalanceAvailable(),
  }), [savingsTransactions, todayIso.slice(0, 10), salaryDay, savingsAsOfDate, session]);

  const monthData = useMemo(() => {
    const figures = summarizeMonth(savingsTransactions, month);
    const budget = session.state.budgets.find((item) => item.month.year === month.year && item.month.month === month.month);
    const pace = monthPace(savingsTransactions, month, todayIso, budget?.overallLimitPaise ?? null);
    const totals = categoryTotals(savingsTransactions, month);
    const previous = addMonths(month, -1);
    const previousFigures = previous ? summarizeMonth(savingsTransactions, previous) : null;
    const trendMonths = [-5, -4, -3, -2, -1, 0].flatMap((step) => {
      const item = addMonths(month, step);
      return item ? [item] : [];
    });
    const trend = cashFlowPoints(savingsTransactions, trendMonths);
    const methods = methodSpend(savingsTransactions, (iso) => yearMonthContains(month, iso));
    const progress = budget ? budgetProgress(savingsTransactions, budget) : [];
    const daily = pace.cumulative.map((value, index) => value - (index > 0 ? pace.cumulative[index - 1] : 0));
    return { figures, budget, pace, totals, previousFigures, trend, methods, progress, daily };
  }, [savingsTransactions, month.year, month.month, todayIso.slice(0, 10), session.state.budgets]);

  const { figures, budget, pace, totals, previousFigures, trend, methods, progress, daily } = monthData;
  const { wrap, salaryCycles, cashWallet, savingsBal } = dateIndependent;
  const previous = addMonths(month, -1);
  const previousLabel = previous ? MONTHS[previous.month - 1].slice(0, 3) : "Previous";
  const monthShort = MONTHS[month.month - 1].slice(0, 3);
  const inProgress = offset === 0;
  const kept = figures.incomePaise - figures.consumptionExpensePaise;
  const weekChange = wrap.previousSpentPaise > 0 ? Math.round(((wrap.spentPaise - wrap.previousSpentPaise) / wrap.previousSpentPaise) * 100) : null;
  const activeCycle = salaryCycles[0] ?? null;
  const upcomingCardBillsPaise = cardBills;
  const runway =
    inProgress && savingsBal != null
      ? computeSalaryRunway({
          availableBalancePaise: savingsBal.availablePaise,
          transactions: savingsTransactions,
          asOfIso: todayIso,
          upcomingBillsPaise: upcomingCardBillsPaise,
          fallbackSalaryDay: salaryDay,
        })
      : null;
  return (
    <>
      <p className="eyebrow">Savings account pace, not just a score</p>
      <div className="split page-head">
        <h1>Insights</h1>
        <MonthNav offset={offset} setOffset={setOffset} />
      </div>
      <div className="ins-kpis">
        <div className="ins-kpi">
          <small>Came in</small>
          <strong>{displayPaise(figures.incomePaise)}</strong>
          <em>{previousLabel} {compact(previousFigures?.incomePaise ?? 0)}</em>
        </div>
        <div className="ins-kpi">
          <small>Went out</small>
          <strong>{displayPaise(figures.consumptionExpensePaise)}</strong>
          <em>{previousLabel} {compact(previousFigures?.consumptionExpensePaise ?? 0)}</em>
        </div>
        <div className="ins-kpi">
          <small>Savings rate</small>
          <strong>{figures.savingsRateMilli != null && figures.incomePaise > 0 ? `${Math.round(figures.savingsRateMilli / 10)}%` : "—"}</strong>
          <em className={kept >= 0 ? "good" : "bad"}>{compact(Math.abs(kept))} {kept >= 0 ? "kept" : "overspent"}</em>
        </div>
        <div className="ins-kpi">
          <small>Last 7 days</small>
          <strong>{displayPaise(wrap.spentPaise)}</strong>
          {weekChange != null ? (
            <em className={weekChange > 0 ? "bad" : "good"}>{weekChange > 0 ? "▲" : "▼"} {Math.abs(weekChange)}% vs prior week</em>
          ) : (
            <em>No spend the week before</em>
          )}
        </div>
      </div>
      {activeCycle ? (
        <div className="card ins-card ins-salary-card">
          <div className="split ins-salary-head">
            <div>
              <h2>Since salary credit</h2>
              <p className="ins-sub" style={{ marginBottom: 0 }}>
                {activeCycle.autoDetected ? `Auto-detected · ${activeCycle.label} (tentative next payday)` : `Salary cycle · ${activeCycle.label}`}
              </p>
            </div>
            <span className={`ins-cycle-badge ${activeCycle.excessFromPrevPaise > 0 ? "clay" : "sage"}`}>
              {activeCycle.excessFromPrevPaise > 0
                ? `Excess -${displayPaise(activeCycle.excessFromPrevPaise)} from prev`
                : `Saved +${displayPaise(activeCycle.savedPaise)}`}
            </span>
          </div>
          <div className="ins-salary-stats">
            <div className="ins-salary-stat">
              <small>Salary credited ({formatYmdLabel(activeCycle.startDate)})</small>
              <strong>{displayPaise(activeCycle.salaryPaise)}</strong>
            </div>
            <div className="ins-salary-stat">
              <small>Spent since salary</small>
              <strong>{activeCycle.spentPaise > 0 ? `-${displayPaise(activeCycle.spentPaise)}` : displayPaise(0)}</strong>
            </div>
            <div className={`ins-salary-stat ${activeCycle.excessFromPrevPaise > 0 ? "clay" : "sage"}`}>
              <small>{activeCycle.excessFromPrevPaise > 0 ? "Excess used from prev" : "Saved this cycle"}</small>
              <strong>
                {activeCycle.excessFromPrevPaise > 0
                  ? `-${displayPaise(activeCycle.excessFromPrevPaise)}`
                  : `+${displayPaise(activeCycle.savedPaise)}`}
              </strong>
            </div>
          </div>
          <div className="ins-salary-bar-wrap">
            <div className="ins-salary-bar">
              <span
                className={activeCycle.excessFromPrevPaise > 0 ? "over" : ""}
                style={{ width: `${Math.min(100, activeCycle.salaryPaise > 0 ? activeCycle.spentPct : activeCycle.spentPaise > 0 ? 100 : 0)}%` }}
              />
            </div>
            <div className="ins-salary-bar-meta">
              <span>
                {activeCycle.salaryPaise > 0
                  ? `${activeCycle.spentPct}% of salary spent${activeCycle.excessFromPrevPaise > 0 ? " · dipped into previous savings" : ""}`
                  : "No salary credit recorded yet in this cycle"}
              </span>
            </div>
          </div>
          {salaryCycles.length > 0 ? (
            <div className="ins-salary-history">
              <p className="ins-salary-history-title">Monthly savings by salary cycle</p>
              {salaryCycles.map((cycle, index) => (
                <div key={cycle.startDate} className="ins-salary-cycle-item">
                  <button
                    type="button"
                    className="ins-salary-row"
                    disabled={index === 0}
                    aria-expanded={index === 0 || expandedSalaryCycle === cycle.startDate}
                    aria-controls={`salary-cycle-categories-${cycle.startDate}`}
                    onClick={() => setExpandedSalaryCycle((current) => current === cycle.startDate ? null : cycle.startDate)}
                  >
                    <div>
                      <strong>{cycle.label}</strong>
                      <small>{index === 0 ? "Current cycle · always open" : "Completed · tap to view categories"}</small>
                    </div>
                    <div className="ins-salary-mid"><small>Salary</small><span>{displayPaise(cycle.salaryPaise)}</span></div>
                    <div className="ins-salary-mid"><small>Spent</small><span>{displayPaise(cycle.spentPaise)}</span></div>
                    <span className={`ins-cycle-badge ${cycle.excessFromPrevPaise > 0 ? "clay" : "sage"}`}>
                      {cycle.excessFromPrevPaise > 0
                        ? `Excess -${displayPaise(cycle.excessFromPrevPaise)} from prev`
                        : `Saved +${displayPaise(cycle.savedPaise)}`}
                    </span>
                  </button>
                  {index === 0 || expandedSalaryCycle === cycle.startDate ? (
                    <div id={`salary-cycle-categories-${cycle.startDate}`} className="ins-salary-cycle-categories">
                      <p>Spending by category</p>
                      <CategoryDonut
                        items={categoryTotalsInDateRange(savingsTransactions, cycle.startDate, cycle.endDate)}
                        emptyMessage="No spending recorded this salary cycle yet."
                      />
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {runway ? (
        <div className="card ins-card">
          <div className="split ins-salary-head">
            <div>
              <h2>Runway to salary day</h2>
              <p className="ins-sub" style={{ marginBottom: 0 }}>
                {runway.daysLeft} {runway.daysLeft === 1 ? "day" : "days"} until {runway.nextSalaryDate}
                {runway.upcomingBillsPaise > 0 ? ` · includes ${displayPaise(runway.upcomingBillsPaise)} in card bills` : ""}
              </p>
            </div>
            <span className={`pill ${runway.status === "shortfall" ? "clay" : runway.status === "tight" ? "amber" : "sage"}`}>
              {runway.status === "shortfall"
                ? runway.daysUntilZero != null
                  ? `Runs low in ${runway.daysUntilZero}d`
                  : "Shortfall"
                : runway.status === "tight"
                  ? "Tight buffer"
                  : "On track"}
            </span>
          </div>
          <div className="ins-salary-stats">
            <div className="ins-salary-stat">
              <small>Safe / day</small>
              <strong>{displayPaise(runway.safeDailyPaise)}</strong>
            </div>
            <div className="ins-salary-stat">
              <small>Current pace</small>
              <strong>{displayPaise(runway.dailyPacePaise)}/d</strong>
            </div>
            <div className={`ins-salary-stat ${runway.projectedEndBalancePaise < 0 ? "amber" : "sage"}`}>
              <small>Projected on payday</small>
              <strong>
                {runway.projectedEndBalancePaise < 0 ? "−" : ""}
                {displayPaise(Math.abs(runway.projectedEndBalancePaise))}
              </strong>
            </div>
          </div>
          <p className="ins-sub" style={{ margin: "10px 0 0" }}>
            {runway.status === "shortfall"
              ? `At ${displayPaise(runway.dailyPacePaise)}/day, you'd be short by ${displayPaise(Math.abs(runway.projectedEndBalancePaise))} before payday. Trim ~${displayPaise(Math.max(0, runway.dailyPacePaise - runway.safeDailyPaise))}/day to stay positive.`
              : `Keeping daily spends under ${displayPaise(runway.safeDailyPaise)}/day leaves you positive through ${runway.nextSalaryDate}.`}
          </p>
        </div>
      ) : null}
      {cashWallet.hasCash ? (
        <div className="card ins-card ins-cash-card">
          <div className="split ins-salary-head">
            <div>
              <h2>Untracked cash</h2>
              <p className="ins-sub" style={{ marginBottom: 0 }}>ATM withdrawals vs logged cash spends</p>
            </div>
            <button type="button" className="btn-secondary" onClick={onAddCash}>+ Log cash</button>
          </div>
          <div className="ins-salary-stats">
            <div className="ins-salary-stat">
              <small>Withdrawn</small>
              <strong>{displayPaise(cashWallet.cashInPaise)}</strong>
            </div>
            <div className="ins-salary-stat sage">
              <small>Logged</small>
              <strong>{displayPaise(cashWallet.loggedPaise)}</strong>
            </div>
            <div className="ins-salary-stat amber">
              <small>Unaccounted</small>
              <strong>{displayPaise(cashWallet.unaccountedPaise)}</strong>
            </div>
          </div>
          <CashSplitBar
            cashInPaise={cashWallet.cashInPaise}
            loggedPaise={cashWallet.loggedPaise}
            unaccountedPaise={cashWallet.unaccountedPaise}
            loggedPct={cashWallet.loggedPct}
          />
        </div>
      ) : null}
      <div className="screen-grid insights-grid">
      <section className="col-main">
        <div className="card ins-card">
          <h2>Spending pace</h2>
          <p className="ins-sub">
            {inProgress ? `At this pace, ${MONTHS[month.month - 1]} ends near ${displayPaise(pace.projectedPaise)}` : `${MONTHS[month.month - 1]} closed at ${displayPaise(pace.spentPaise)}`}
            {pace.underBudgetPaise != null ? (
              <b className={pace.underBudgetPaise >= 0 ? "green" : "warn"}>
                {" · "}{displayPaise(Math.abs(pace.underBudgetPaise))} {pace.underBudgetPaise >= 0 ? "under" : "over"} budget
              </b>
            ) : null}
          </p>
          <PaceChart pace={pace} budgetPaise={budget?.overallLimitPaise ?? null} monthShort={monthShort} inProgress={inProgress} />
          <div className="ins-legend">
            <span><i style={{ background: "var(--brand)" }} />Spent so far</span>
            {inProgress ? <span><i className="dash" style={{ borderColor: "var(--coral)" }} />Projection</span> : null}
            {budget?.overallLimitPaise ? <span><i className="dash" style={{ borderColor: "var(--navy)" }} />Budget</span> : <span className="caption">Set a budget in Manage to compare pace</span>}
          </div>
        </div>

        <div className="card ins-card">
          <h2>Last 6 months</h2>
          <p className="ins-sub">Money in versus money out</p>
          <TrendChart points={trend} inProgress={inProgress} />
          <div className="ins-legend">
            <span><i style={{ background: "#9fd9c6" }} />Came in</span>
            <span><i style={{ background: "var(--navy)" }} />Went out</span>
          </div>
        </div>

        <div className="card ins-card">
          <h2>Daily spending</h2>
          <p className="ins-sub">Darker days cost more · tap a day to see how much was spent</p>
          <SpendCalendar
            month={month}
            daily={daily}
            lastDay={inProgress ? pace.todayDay : pace.daysInMonth}
            todayDay={inProgress ? pace.todayDay : null}
          />
        </div>
      </section>

      <section className="col-side">
        <div className="card ins-card">
          <h2>Where it went</h2>
          <p className="ins-sub">By category · tap to highlight</p>
          <CategoryDonut items={totals} />
        </div>

        <div className="card ins-card">
          <h2>How you paid</h2>
          <p className="ins-sub">Payment method split</p>
          <MethodSplit items={methods} />
        </div>

        {progress.length > 0 ? (
          <div className="card ins-card">
            <h2>Budgets</h2>
            <p className="ins-sub">Overall and category limits</p>
            <div className="ins-budgets">
              {progress.map((item) => {
                const ratio = item.limitPaise > 0 ? item.spentPaise / item.limitPaise : 0;
                const tone = ratio > 1 ? "over" : ratio >= 0.85 ? "near" : "";
                return (
                  <div key={item.categoryID ?? "overall"} className="ins-budget">
                    <div className="split">
                      <strong>{item.name}</strong>
                      <span>{displayPaise(item.spentPaise)} of {displayPaise(item.limitPaise)}</span>
                    </div>
                    <div className="ins-track" role="progressbar" aria-label={`${item.name} budget used`} aria-valuenow={Math.round(ratio * 100)} aria-valuemin={0} aria-valuemax={100}>
                      <i className={tone} style={{ width: `${Math.min(100, Math.round(ratio * 100))}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>
      </div>
    </>
  );
}

interface PaymentsDrill {
  offset: number;
  categoryID?: string;
  categoryName?: string;
  day?: number;
}

function useMeasuredWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function niceTicks(max: number, count = 3): number[] {
  if (!Number.isFinite(max) || max <= 0) return [0];
  const raw = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const found = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((value) => value >= raw) ?? raw;
  const step = Math.max(100, Math.ceil(found));
  const ticks = [0];
  while (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

function PaceChart({ pace, budgetPaise, monthShort, inProgress }: { pace: ReturnType<typeof monthPace>; budgetPaise: number | null; monthShort: string; inProgress: boolean }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>();
  const height = 200;
  const m = { t: 12, r: 12, b: 26, l: 48 };
  const lastDay = inProgress ? pace.todayDay : pace.daysInMonth;
  const ticks = niceTicks(Math.max(pace.projectedPaise, budgetPaise ?? 0, ...pace.cumulative, 1));
  const top = ticks[ticks.length - 1];
  const x = (day: number) => m.l + ((day - 1) / Math.max(1, pace.daysInMonth - 1)) * (width - m.l - m.r);
  const y = (value: number) => height - m.b - (value / top) * (height - m.t - m.b);
  const spent = pace.cumulative.slice(0, lastDay).map((value, index) => [x(index + 1), y(value)] as const);
  const line = spent.map(([px, py], index) => `${index === 0 ? "M" : "L"}${px},${py}`).join("");
  const area = spent.length > 0 ? `${line}L${spent[spent.length - 1][0]},${y(0)}L${spent[0][0]},${y(0)}Z` : "";
  const todayValue = pace.cumulative[lastDay - 1] ?? 0;
  const dayTicks = [1, 8, 15, 22, pace.daysInMonth];
  return (
    <div ref={ref} className="ins-chart">
      {width > 0 ? (
        <svg width={width} height={height} role="img" aria-label={`Cumulative spending for ${monthShort}${budgetPaise ? ` against a ${displayPaise(budgetPaise)} budget` : ""}`}>
          {ticks.map((tick) => (
            <g key={tick} className="ins-axis">
              <line x1={m.l} x2={width - m.r} y1={y(tick)} y2={y(tick)} />
              <text x={m.l - 8} y={y(tick) + 3.5} textAnchor="end">{compact(tick)}</text>
            </g>
          ))}
          {dayTicks.map((day, index) => (
            <text key={day} className="ins-axis-label" x={x(day)} y={height - 6} textAnchor={index === 0 ? "start" : index === dayTicks.length - 1 ? "end" : "middle"}>
              {day} {monthShort}
            </text>
          ))}
          {area ? <path d={area} fill="var(--brand)" fillOpacity={0.12} /> : null}
          {line ? <path d={line} fill="none" stroke="var(--brand)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" /> : null}
          {inProgress && lastDay < pace.daysInMonth ? (
            <line x1={x(lastDay)} y1={y(todayValue)} x2={x(pace.daysInMonth)} y2={y(pace.projectedPaise)} stroke="var(--coral)" strokeWidth={2} strokeDasharray="5 5" />
          ) : null}
          {budgetPaise ? <line x1={m.l} x2={width - m.r} y1={y(budgetPaise)} y2={y(budgetPaise)} stroke="var(--navy)" strokeWidth={1.5} strokeDasharray="4 4" /> : null}
          {inProgress ? (
            <>
              <circle cx={x(lastDay)} cy={y(todayValue)} r={4.5} fill="#fff" stroke="var(--brand)" strokeWidth={2.5}>
                <title>Today · {displayPaise(todayValue)} spent</title>
              </circle>
              {lastDay < pace.daysInMonth ? (
                <circle cx={x(pace.daysInMonth)} cy={y(pace.projectedPaise)} r={4} fill="var(--coral)">
                  <title>Projected · {displayPaise(pace.projectedPaise)}</title>
                </circle>
              ) : null}
            </>
          ) : null}
        </svg>
      ) : null}
    </div>
  );
}

function TrendChart({ points, inProgress }: { points: Array<{ month: { year: number; month: number }; incomePaise: number; expensePaise: number }>; inProgress: boolean }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>();
  const height = 180;
  const m = { t: 8, r: 6, b: 24, l: 48 };
  const ticks = niceTicks(Math.max(1, ...points.map((point) => Math.max(point.incomePaise, point.expensePaise))));
  const top = ticks[ticks.length - 1];
  const y = (value: number) => height - m.b - (value / top) * (height - m.t - m.b);
  const band = (width - m.l - m.r) / Math.max(1, points.length);
  const bar = Math.max(4, Math.min(16, (band * 0.6 - 3) / 2));
  return (
    <div ref={ref} className="ins-chart">
      {width > 0 ? (
        <svg width={width} height={height} role="img" aria-label="Money in and money out for the last six months">
          {ticks.map((tick) => (
            <g key={tick} className="ins-axis">
              <line x1={m.l} x2={width - m.r} y1={y(tick)} y2={y(tick)} />
              <text x={m.l - 8} y={y(tick) + 3.5} textAnchor="end">{compact(tick)}</text>
            </g>
          ))}
          {points.map((point, index) => {
            const cx = m.l + band * index + band / 2;
            const label = `${MONTHS[point.month.month - 1].slice(0, 3)}`;
            const partial = inProgress && index === points.length - 1;
            return (
              <g key={`${point.month.year}-${point.month.month}`}>
                <rect x={cx - bar - 1.5} y={y(point.incomePaise)} width={bar} height={y(0) - y(point.incomePaise)} rx={4} fill="#9fd9c6">
                  <title>{label} came in · {displayPaise(point.incomePaise)}</title>
                </rect>
                <rect x={cx + 1.5} y={y(point.expensePaise)} width={bar} height={y(0) - y(point.expensePaise)} rx={4} fill="var(--navy)" opacity={partial ? 0.55 : 1}>
                  <title>{label} went out · {displayPaise(point.expensePaise)}{partial ? " so far" : ""}</title>
                </rect>
                <text className="ins-axis-label" x={cx} y={height - 6} textAnchor="middle">{label}</text>
              </g>
            );
          })}
        </svg>
      ) : null}
    </div>
  );
}

function donutArc(cx: number, cy: number, inner: number, outer: number, start: number, end: number): string {
  const point = (radius: number, angle: number) => `${cx + radius * Math.sin(angle)},${cy - radius * Math.cos(angle)}`;
  const large = end - start > Math.PI ? 1 : 0;
  return `M${point(outer, start)}A${outer},${outer} 0 ${large} 1 ${point(outer, end)}L${point(inner, end)}A${inner},${inner} 0 ${large} 0 ${point(inner, start)}Z`;
}

function CategoryDonut({
  items,
  emptyMessage = "No spending recorded this month yet.",
}: {
  items: Array<{ categoryID: string; name: string; paise: number }>;
  emptyMessage?: string;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const total = items.reduce((sum, item) => sum + item.paise, 0);
  if (total <= 0) {
    return <p className="caption">{emptyMessage}</p>;
  }
  const sorted = [...items].sort((a, b) => b.paise - a.paise);
  const top = sorted.slice(0, 6);
  const rest = sorted.slice(6).reduce((sum, item) => sum + item.paise, 0);
  const slices = [
    ...top.map((item) => ({ ...item, color: colorForCategory(item.categoryID) })),
    ...(rest > 0 ? [{ categoryID: "__others", name: "Others", paise: rest, color: "#8aa0ac" }] : []),
  ];
  const active = slices.find((slice) => slice.categoryID === selectedId) ?? null;
  const toggle = (id: string) => setSelectedId((prev) => (prev === id ? null : id));
  const size = 150;
  const gap = slices.length > 1 ? 0.025 : 0;
  let angle = 0;
  return (
    <div className="ins-donut-row">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Share of spending by category">
        {slices.map((slice) => {
          const sweep = Math.min((slice.paise / total) * Math.PI * 2, Math.PI * 2 - 0.0001);
          const start = angle + gap / 2;
          const end = angle + sweep - gap / 2;
          angle += sweep;
          const dimmed = active != null && active.categoryID !== slice.categoryID;
          return (
            <path
              key={slice.categoryID}
              className="ins-slice"
              d={donutArc(size / 2, size / 2, size * 0.31, size / 2, start, Math.max(start + 0.001, end))}
              fill={slice.color}
              opacity={dimmed ? 0.3 : 1}
              onClick={() => toggle(slice.categoryID)}
            >
              <title>{slice.name} · {displayPaise(slice.paise)}</title>
            </path>
          );
        })}
        <text x={size / 2} y={size / 2 - 2} textAnchor="middle" className="ins-donut-total">
          {compact(active ? active.paise : total)}
        </text>
        <text x={size / 2} y={size / 2 + 15} textAnchor="middle" className="ins-axis-label">
          {active ? active.name.slice(0, 12) : "spent"}
        </text>
      </svg>
      <div className="ins-list">
        {slices.map((slice) => {
          const isSelected = active?.categoryID === slice.categoryID;
          const isDim = active != null && !isSelected;
          return (
            <button
              key={slice.categoryID}
              type="button"
              className={`ins-row ${isSelected ? "active" : ""} ${isDim ? "dim" : ""}`}
              aria-pressed={isSelected}
              onClick={() => toggle(slice.categoryID)}
            >
              <i style={{ background: slice.color }} />
              <span>{slice.name}</span>
              <strong>{displayPaise(slice.paise)}<small>{Math.round((slice.paise / total) * 100)}%</small></strong>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const METHOD_COLORS: Record<string, string> = {
  UPI: "var(--brand)",
  "Net Banking": "var(--navy)",
  "Debit Card": "var(--coral)",
  Cash: "#8aa0ac",
};

function MethodSplit({ items }: { items: Array<{ method: string; paise: number }> }) {
  const total = items.reduce((sum, item) => sum + item.paise, 0);
  if (total <= 0) return <p className="caption">No payments recorded this month yet.</p>;
  return (
    <>
      <div className="ins-stack" aria-hidden="true">
        {items.map((item) => (
          <span key={item.method} style={{ width: `${(item.paise / total) * 100}%`, background: METHOD_COLORS[item.method] ?? "#b9c8d0" }} />
        ))}
      </div>
      <div className="ins-list">
        {items.map((item) => (
          <div key={item.method} className="ins-row">
            <i style={{ background: METHOD_COLORS[item.method] ?? "#b9c8d0" }} />
            <span>{item.method}</span>
            <strong>{displayPaise(item.paise)}<small>{Math.round((item.paise / total) * 100)}%</small></strong>
          </div>
        ))}
      </div>
    </>
  );
}

function SpendCalendar({ month, daily, lastDay, todayDay }: { month: { year: number; month: number }; daily: number[]; lastDay: number; todayDay: number | null }) {
  const [selectedDay, setSelectedDay] = useState<number | null>(todayDay);
  useEffect(() => {
    setSelectedDay(todayDay);
  }, [month.year, month.month, todayDay]);
  const lead = (new Date(Date.UTC(month.year, month.month - 1, 1)).getUTCDay() + 6) % 7;
  const spent = daily.slice(0, lastDay).filter((value) => value > 0).sort((a, b) => a - b);
  const cap = Math.max(1, spent[Math.floor((spent.length - 1) * 0.9)] ?? 1);
  const monthShort = MONTHS[month.month - 1].slice(0, 3);
  const selectedPaise = selectedDay != null ? (daily[selectedDay - 1] ?? 0) : null;
  return (
    <>
      <div className="ins-cal" role="group" aria-label={`Daily spending for ${MONTHS[month.month - 1]}`}>
        {["M", "T", "W", "T", "F", "S", "S"].map((label, index) => <b key={index} aria-hidden="true">{label}</b>)}
        {Array.from({ length: lead }, (_, index) => <span key={`lead-${index}`} />)}
        {daily.map((value, index) => {
          const day = index + 1;
          if (day > lastDay) return <span key={day} className="ins-day future">{day}</span>;
          const strength = value > 0 ? 0.15 + 0.85 * Math.sqrt(Math.min(value, cap) / cap) : 0;
          const label = `${day} ${monthShort} · ${displayPaise(value)}`;
          const isSelected = selectedDay === day;
          return (
            <button
              key={day}
              type="button"
              className={`ins-day ${day === todayDay ? "today" : ""} ${isSelected ? "selected" : ""}`}
              style={value > 0 ? { background: `rgba(11, 138, 149, ${strength.toFixed(2)})`, color: strength > 0.55 ? "#fff" : undefined } : undefined}
              title={label}
              aria-label={label}
              aria-pressed={isSelected}
              onClick={() => setSelectedDay((prev) => (prev === day ? todayDay : day))}
            >
              {day}
            </button>
          );
        })}
      </div>
      {selectedDay != null && selectedPaise != null ? (
        <div className="ins-day-detail" role="status" aria-live="polite">
          <span>{selectedDay} {MONTHS[month.month - 1]}</span>
          <strong>{selectedPaise > 0 ? `${displayPaise(selectedPaise)} spent` : "No spending"}</strong>
        </div>
      ) : null}
      <div className="ins-scale" aria-hidden="true">
        <span>Less</span>
        {[0, 0.3, 0.55, 0.8, 1].map((level) => <i key={level} style={{ background: level === 0 ? "var(--surface-muted)" : `rgba(11, 138, 149, ${level})` }} />)}
        <span>More</span>
      </div>
    </>
  );
}


interface ConfirmConfig {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  requireMfa?: boolean;
  onConfirm: () => void | Promise<void>;
}

function ConfirmDialog({ config, onClose }: { config: ConfirmConfig | null; onClose: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCode("");
    setError("");
    setBusy(false);
  }, [config]);

  useEffect(() => {
    if (!config) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [config, busy, onClose]);

  if (!config) return null;
  const needsMfa = Boolean(config.requireMfa);
  const canConfirm = !busy && (!needsMfa || code.length === 6);

  return (
    <div className="sheet confirm-sheet" onClick={() => { if (!busy) onClose(); }}>
      <div className="panel confirm-panel" role="dialog" aria-modal="true" aria-labelledby="confirm-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="confirm-title">{config.title}</h2>
          <button className="iconbtn" type="button" onClick={() => { if (!busy) onClose(); }} aria-label="Close">
            <XIcon size={16} />
          </button>
        </div>
        <p className="confirm-message">{config.message}</p>
        {needsMfa ? (
          <input
            className="confirm-input"
            autoFocus
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="Enter 6-digit MFA code"
            value={code}
            onChange={(event) => {
              setCode(event.target.value.replace(/\D/g, "").slice(0, 6));
              if (error) setError("");
            }}
          />
        ) : null}
        {error ? <p className="warn" style={{ margin: "10px 0 0" }}>{error}</p> : null}
        <div className="confirm-actions">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={config.danger ? "primary danger" : "primary"}
            disabled={!canConfirm}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                if (needsMfa) {
                  const res = await fetch("/api/mfa/confirm", {
                    method: "POST",
                    credentials: "same-origin",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ code }),
                  });
                  const body = (await res.json().catch(() => ({}))) as { error?: string };
                  if (!res.ok) {
                    setError(body.error ?? "Invalid 6-digit authenticator code.");
                    return;
                  }
                }
                await config.onConfirm();
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Verifying…" : (config.confirmLabel ?? "Confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = () => setMatches(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

const DESKTOP_QUERY = "(min-width: 900px)";

function PlanScreen({ session, refresh, page, setPage, onLock }: { session: LedgerSession; refresh: () => void; page: PlanPage; setPage: (page: PlanPage) => void; onLock: () => Promise<void> }) {
  const month = yearMonthContaining(nowIso());
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId | null>("general");
  const budgetLimit = session.state.budgets.find((item) => item.month.year === month.year && item.month.month === month.month)?.overallLimitPaise ?? null;
  const renderPage = (current: PlanPage, embedded: boolean) => (
    <>
      {current === "budget" ? <BudgetForm session={session} refresh={refresh} /> : null}
      {current === "import" ? <ImportForm session={session} refresh={refresh} /> : null}
      {current === "settings" ? (
        <SettingsForm
          session={session}
          refresh={refresh}
          onImport={() => setPage("import")}
          embedded={embedded}
          section={embedded ? settingsSection ?? "general" : undefined}
          onSection={embedded ? setSettingsSection : undefined}
        />
      ) : null}
    </>
  );

  if (isDesktop) {
    const current: PlanPage = page === "hub" ? "settings" : page;
    const navItems: Array<{ id: PlanPage; title: string; foot: string; icon: React.ReactNode }> = [
      { id: "settings", title: "Settings", foot: "Balance, backup & security", icon: <SlidersIcon size={16} /> },
      { id: "budget", title: "Monthly budget", foot: budgetLimit != null ? `${displayPaise(budgetLimit)} limit` : "Not set", icon: <WalletIcon size={16} /> },
      { id: "import", title: "Import bank statement", foot: "CSV · Excel · PDF", icon: <UploadIcon size={16} /> },
    ];
    return (
      <div className="manage-hub">
        <div className="manage-head">
          <div>
            <p className="eyebrow">Budgets and backups</p>
            <h1>Manage</h1>
          </div>
          <button type="button" className="manage-signout-btn" onClick={() => void onLock()}>Sign out</button>
        </div>
        <div className="settings-layout manage-layout">
          <nav className="settings-nav manage-nav" aria-label="Manage sections">
            {navItems.map((item) => (
              <React.Fragment key={item.id}>
                <button
                  type="button"
                  className={`settings-nav-item manage-nav-item ${current === item.id ? "active" : ""}`}
                  onClick={() => setPage(item.id)}
                >
                  <span className="manage-nav-ico">{item.icon}</span>
                  <span className="manage-nav-text">
                    <strong>{item.title}</strong>
                    <span>{item.foot}</span>
                  </span>
                </button>
                {item.id === "settings" && current === "settings" ? (
                  <div className="manage-subnav">
                    {SETTINGS_SECTIONS.map((section) => (
                      <button
                        key={section.id}
                        type="button"
                        className={`manage-subnav-item ${(settingsSection ?? "general") === section.id ? "active" : ""}`}
                        onClick={() => setSettingsSection(section.id)}
                      >
                        {section.title}
                      </button>
                    ))}
                  </div>
                ) : null}
              </React.Fragment>
            ))}
          </nav>
          <div className="manage-panel">{renderPage(current, true)}</div>
        </div>
      </div>
    );
  }

  if (page !== "hub") {
    return (
      <>
        <button className="ghost back-link" onClick={() => setPage("hub")}>‹ Manage</button>
        {renderPage(page, false)}
      </>
    );
  }

  return (
    <div className="manage-hub">
      <div className="manage-head">
        <div>
          <p className="eyebrow">Budgets and backups</p>
          <h1>Manage</h1>
        </div>
        <button type="button" className="manage-signout-btn" onClick={() => void onLock()}>Sign out</button>
      </div>

      <div className="manage-tiles">
        <button className="card manage-tile" onClick={() => setPage("settings")}>
          <div className="manage-tile-head">
            <span className="manage-tile-ico"><SlidersIcon size={18} /></span>
            <ChevronRightIcon size={16} />
          </div>
          <div className="manage-tile-body">
            <strong>Settings</strong>
            <p>Display name, demo mode, starting balance, backups &amp; security.</p>
          </div>
          <div className="manage-tile-foot">
            <span className="muted">Configure</span>
          </div>
        </button>

        <button className="card manage-tile" onClick={() => setPage("budget")}>
          <div className="manage-tile-head">
            <span className="manage-tile-ico"><WalletIcon size={18} /></span>
            <ChevronRightIcon size={16} />
          </div>
          <div className="manage-tile-body">
            <strong>Monthly budget</strong>
            <p>Set an overall monthly spend cap and category limits.</p>
          </div>
          <div className="manage-tile-foot">
            <span className={budgetLimit != null ? "" : "muted"}>
              {budgetLimit != null ? `${displayPaise(budgetLimit)} limit` : "Not set"}
            </span>
          </div>
        </button>

        <button className="card manage-tile" onClick={() => setPage("import")}>
          <div className="manage-tile-head">
            <span className="manage-tile-ico"><UploadIcon size={18} /></span>
            <ChevronRightIcon size={16} />
          </div>
          <div className="manage-tile-body">
            <strong>Import bank statement</strong>
            <p>Upload savings statements to auto-categorize payments.</p>
          </div>
          <div className="manage-tile-foot">
            <span className="muted">CSV · Excel · PDF</span>
          </div>
        </button>
      </div>
    </div>
  );
}

function AddSheet({ session, refresh, onClose, initialMode, initialMethod, scope = "savings" }: { session: LedgerSession; refresh: () => void; onClose: () => void; initialMode?: "quick" | "manual" | "import"; initialMethod?: PaymentMethod; scope?: "savings" | "card" }) {
  const [mode, setMode] = useState<"quick" | "manual" | "import">(initialMode ?? "quick");
  const [importKind, setImportKind] = useState<"account" | "card">("account");
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");
  const cards = scope === "card" ? session.state.creditCards : [];
  const cardMatch = scope === "card" && text.trim() ? matchCard(text, cards) : null;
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
      paymentMethod: scope === "card" ? "Credit Card" : (preview.paymentMethod === "Credit Card" ? "UPI" : preview.paymentMethod),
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

        {mode === "manual" ? <ManualFields session={session} refresh={refresh} onSaved={onClose} defaultMethod={initialMethod} scope={scope} /> : null}

        {mode === "import" ? (
          <div>
            <div className="wrap" aria-label="Statement type" style={{ marginBottom: 10 }}>
              <button type="button" className={`pill ${importKind === "account" ? "active" : ""}`} onClick={() => setImportKind("account")}>Bank account</button>
              <button type="button" className={`pill ${importKind === "card" ? "active" : ""}`} onClick={() => setImportKind("card")}>Credit card</button>
            </div>
            <p className="caption">
              {importKind === "account"
                ? "Savings or current account statement. Card bill payments are kept out of spending."
                : "Credit card statement. Every row goes on the chosen card and updates its balance."}
            </p>
            <StatementPicker key={importKind} session={session} refresh={refresh} onImported={onClose} kind={importKind} />
          </div>
        ) : null}

        {message ? <p className="warn">{message}</p> : null}
      </div>
    </div>
  );
}

function ManualFields({ session, refresh, onSaved, defaultMethod, scope = "savings" }: { session: LedgerSession; refresh: () => void; onSaved: () => void; defaultMethod?: PaymentMethod; scope?: "savings" | "card" }) {
  const [type, setType] = useState<TransactionType>("Expense");
  const [method, setMethod] = useState<PaymentMethod>(defaultMethod ?? (scope === "card" ? "Credit Card" : "UPI"));
  const [cardLast4, setCardLast4] = useState<string | null>(scope === "card" ? session.state.creditCards[0]?.last4 ?? null : null);
  const [amount, setAmount] = useState("");
  const [merchant, setMerchant] = useState("");
  const todayParts = indiaParts(nowIso());
  const defaultDate = `${todayParts.year}-${String(todayParts.month).padStart(2, "0")}-${String(todayParts.day).padStart(2, "0")}`;
  const [date, setDate] = useState(defaultDate);
  const [categoryID, setCategoryID] = useState<string>(CategoryID.food);
  const [transferSubtype, setTransferSubtype] = useState<"ownAccount" | "creditCardPayment" | "cashWithdrawal">("ownAccount");
  const [error, setError] = useState("");
  const categories = session.state.categories.filter((item) => item.group === "consumption");
  const isCardPayment = type === "Transfer" && transferSubtype === "creditCardPayment";

  const save = async () => {
    const paise = parsePaise(amount);
    if (paise == null || paise <= 0) { setError("Enter a valid amount greater than 0."); return; }
    const [yyyy, mm, dd] = date.split("-");
    const parsed = yyyy && mm && dd ? parseBankDate(`${dd}-${mm}-${yyyy}`) : parseBankDate(date);
    if (!parsed) { setError("Pick a valid date."); return; }
    setError("");
    const isWithdrawal = type === "Transfer" && transferSubtype === "cashWithdrawal";
    const isBillPayment = type === "Transfer" && transferSubtype === "creditCardPayment";
    const selectedCardLast4 =
      method === "Credit Card" && !cardLast4 && session.state.creditCards.length === 1
        ? session.state.creditCards[0].last4
        : cardLast4;
    if (method === "Credit Card" && !selectedCardLast4 && session.state.creditCards.length > 1) {
      setError("Choose the specific credit card used for this expense.");
      return;
    }
    if (isBillPayment && (method !== "Credit Card" || !selectedCardLast4)) {
      setError("Choose the credit card whose bill you are paying.");
      return;
    }
    const outcome = session.addManual({
      amountPaise: paise,
      currencyCode: "INR",
      merchant: merchant.trim() || (isWithdrawal ? "ATM withdrawal" : isBillPayment ? "Credit card bill payment" : "Payment"),
      categoryID: type === "Expense" ? categoryID : null,
      transactionType: type,
      transferSubtype: type === "Transfer" ? transferSubtype : null,
      paymentMethod: method,
      cardLast4: method === "Credit Card" ? selectedCardLast4 : null,
      transactionDate: parsed,
      notes: null,
    });
    if (outcome.kind === "rejected") { setError(outcome.reason); return; }
    await session.persist();
    refresh();
    onSaved();
  };

  return (
    <div className="manual-form">
      {<div className="settings-field">
        <label>Type</label>
        <div className="wrap">
          {(["Expense", "Income", "Transfer", "Investment", "Refund"] as TransactionType[]).map((item) => (
            <button key={item} type="button" className={`pill ${type === item ? "active" : ""}`} onClick={() => setType(item)}>{item}</button>
          ))}
        </div>
      </div> }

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
        <div className="settings-field manual-date-field">
          <label htmlFor="manual-date">Date</label>
          <input
            id="manual-date"
            className="manual-date-input"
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
            if (type === "Expense" && classified.isCertain) setCategoryID(classified.categoryID);
          }}
          placeholder="e.g. Swiggy, Uber, Electricity bill"
        />
      </div>

      <div className="settings-grid-2">
        <div className="settings-field">
          <label htmlFor="manual-method">Paid with</label>
          <MethodSelect
            session={session}
            scope={scope}
            id="manual-method"
            method={method}
            cardLast4={cardLast4}
            onChange={(nextMethod, nextCard) => { setMethod(nextMethod); setCardLast4(nextCard); }}
          />
        </div>
        {type === "Expense" ? <div className="settings-field">
          <label htmlFor="manual-category">Expense category</label>
          <select id="manual-category" value={categoryID} onChange={(event) => setCategoryID(event.target.value)}>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </div> : type === "Transfer" ? <div className="settings-field">
          <label htmlFor="manual-transfer-subtype">Transfer type</label>
          <select id="manual-transfer-subtype" value={transferSubtype} onChange={(event) => setTransferSubtype(event.target.value as typeof transferSubtype)}>
            <option value="ownAccount">Own-account transfer</option>
            <option value="creditCardPayment">Credit-card payment</option>
            <option value="cashWithdrawal">Cash withdrawal</option>
          </select>
        </div> : <div className="settings-field"><label>Category</label><p className="caption">No expense category applies to {type.toLowerCase()} transactions.</p></div>}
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
  const [type, setType] = useState<TransactionType>(transaction.transactionType);
  const [categoryID, setCategoryID] = useState<string>(transaction.categoryID ?? CategoryID.food);
  const [transferSubtype, setTransferSubtype] = useState<NonNullable<Transaction['transferSubtype']>>(transaction.transferSubtype ?? 'ownAccount');
  const [method, setMethod] = useState<PaymentMethod>(transaction.paymentMethod);
  const [cardLast4, setCardLast4] = useState<string | null>(transaction.cardLast4);
  const [confirmDelete, setConfirmDelete] = useState(false);
  return (
    <div className="sheet" onClick={onClose}>
      <div className="panel" onClick={(event) => event.stopPropagation()}>
        <div className="handle" />
        <div className="split" style={{ alignItems: "center", marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Edit payment</h2>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Dismiss edit payment" title="Dismiss">
            <XIcon size={16} />
          </button>
        </div>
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
        <Field label="Transaction type"><select value={type} onChange={(event) => setType(event.target.value as TransactionType)}>{(["Expense", "Income", "Investment", "Transfer", "Refund", "Reversal"] as TransactionType[]).map((item) => <option key={item} value={item}>{item}</option>)}</select></Field>{type === "Expense" ? <Field label="Expense category"><select value={categoryID} onChange={(event) => setCategoryID(event.target.value)}>{session.state.categories.filter((item) => item.group === "consumption").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field> : type === "Transfer" ? <Field label="Transfer type"><select value={transferSubtype} onChange={(event) => setTransferSubtype(event.target.value as typeof transferSubtype)}><option value="ownAccount">Own-account transfer</option><option value="creditCardPayment">Credit-card payment</option><option value="cashWithdrawal">Cash withdrawal</option></select></Field> : null}
        <button className="primary" onClick={async () => {
          const paise = parsePaise(amount);
          const parsed = parseBankDate(date);
          if (paise == null || !parsed) return;
          session.updateTransaction(transaction.id, {
            amountPaise: paise,
            merchant,
            categoryID: type === 'Expense' ? categoryID : null,
            transactionType: type,
            transferSubtype: type === 'Transfer' ? transferSubtype : null,
            transactionDate: parsed,
            paymentMethod: method,
            cardLast4: method === "Credit Card" ? cardLast4 : method === transaction.paymentMethod ? transaction.cardLast4 : null,
          });
          await session.persist();
          refresh();
          onClose();
        }}>Save changes</button>
        <button className="primary danger" onClick={() => setConfirmDelete(true)}>Delete</button>
      </div>
      <ConfirmDialog
        config={
          confirmDelete
            ? {
                title: "Delete payment?",
                message: `Delete ${transaction.merchant} (${displayPaise(transaction.amountPaise)})? This cannot be undone.`,
                confirmLabel: "Delete",
                danger: true,
                onConfirm: async () => {
                  session.deleteTransaction(transaction.id);
                  await session.persist();
                  refresh();
                  onClose();
                },
              }
            : null
        }
        onClose={() => setConfirmDelete(false)}
      />
    </div>
  );
}

function BudgetForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const month = yearMonthContaining(nowIso());
  const stored = session.state.budgets.find((item) => item.month.year === month.year && item.month.month === month.month);
  const [overall, setOverall] = useState(stored?.overallLimitPaise != null ? String(Math.trunc(stored.overallLimitPaise / 100)) : "");
  const savingsTransactions = savingsViewTransactions(session.visibleTransactions());
  const progress = stored ? budgetProgress(savingsTransactions, stored) : [];
  const figures = summarizeMonth(savingsTransactions, month);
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

type CardDraft = {
  name: string;
  last4: string;
  limit: string;
  billingDay: string;
  statementDate: string;
  statementDue: string;
  dueDate: string;
};

function validateCardDraft(draft: CardDraft, cards: CreditCardAccount[], editingId: string | null): string | null {
  if (!/^[0-9]{4}$/.test(draft.last4.trim())) return "Enter exactly 4 digits for the card number.";
  const limitPaise = parsePaise(draft.limit);
  if (limitPaise == null || limitPaise <= 0) return "Enter a credit limit greater than 0.";
  const day = Number(draft.billingDay);
  if (!Number.isInteger(day) || day < 1 || day > 28) return "Bill date must be a day between 1 and 28.";
  if (cards.some((card) => card.last4 === draft.last4.trim() && card.id !== editingId)) return "A card ending in these digits already exists.";
  return null;
}

function CardDraftFields({ idPrefix, draft, setDraft, showStatement = false }: {
  idPrefix: string;
  draft: CardDraft;
  setDraft: (draft: CardDraft) => void;
  showStatement?: boolean;
}) {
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
      {showStatement ? (
        <>
          <div className="settings-grid-2">
            <div className="settings-field">
              <label htmlFor={`${idPrefix}-stmt-due`}>Statement total due (₹)</label>
              <input id={`${idPrefix}-stmt-due`} inputMode="decimal" value={draft.statementDue} onChange={(event) => setDraft({ ...draft, statementDue: event.target.value })} placeholder="From latest statement" />
            </div>
            <div className="settings-field">
              <label htmlFor={`${idPrefix}-stmt-date`}>Statement date</label>
              <input
                id={`${idPrefix}-stmt-date`}
                type="date"
                value={draft.statementDate}
                onChange={(event) => {
                  const nextDate = event.target.value;
                  const match = nextDate.match(/^\d{4}-\d{2}-(\d{2})$/);
                  const syncedDay = match ? String(Math.min(28, Math.max(1, Number(match[1])))) : draft.billingDay;
                  setDraft({ ...draft, statementDate: nextDate, billingDay: syncedDay });
                }}
              />
            </div>
          </div>
          <div className="settings-field">
            <label htmlFor={`${idPrefix}-due-date`}>Payment due date</label>
            <input id={`${idPrefix}-due-date`} type="date" value={draft.dueDate} onChange={(event) => setDraft({ ...draft, dueDate: event.target.value })} />
          </div>
        </>
      ) : null}
    </>
  );
}

function CardsScreen({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const emptyDraft: CardDraft = { name: "", last4: "", limit: "", billingDay: "1", statementDate: "", statementDue: "", dueDate: "" };
  const [adding, setAdding] = useState(session.state.creditCards.length === 0);
  const [draft, setDraft] = useState<CardDraft>(emptyDraft);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<CardDraft>(emptyDraft);
  const [editError, setEditError] = useState("");
  const [editTxnId, setEditTxnId] = useState<string | null>(null);
  const [addingCardPayment, setAddingCardPayment] = useState(false);
  // undefined = closed, null = auto-detect the card, string = that card's id.
  const [importingFor, setImportingFor] = useState<string | null | undefined>(undefined);
  const [confirmState, setConfirmState] = useState<ConfirmConfig | null>(null);
  const [statementView, setStatementView] = useState<string>("all");

  const cards = session.state.creditCards;
  const now = nowIso();
  // Card fields are edited in place, so use a compact value key rather than
  // the array identity when memoizing card-derived calculations.
  const cardConfigKey = cards.map((card) => [
    card.id, card.name, card.last4, card.limitPaise, card.billingDay,
    card.statementDate, card.statementDuePaise, card.dueDate,
  ].join(":")).join("|");
  const knownLast4 = useMemo(() => new Set(cards.map((card) => card.last4)), [cardConfigKey]);
  const visible = useMemo(() => session.visibleTransactions(), [session, session.state.transactions]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reviewID = params.get("review");
    if (!reviewID) return;
    if (visible.some((txn) => txn.id === reviewID)) setEditTxnId(reviewID);
    params.delete("review");
    const query = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }, [session, visible]);
  const untagged = useMemo(() => visible
    .filter((txn) => (txn.paymentMethod === "Credit Card" || txn.cardLast4 != null) && (!txn.cardLast4 || !knownLast4.has(txn.cardLast4)))
    .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate)),
  [visible, knownLast4]);

  const cycles = useMemo(() => cards.map((card) => {
    const effectiveBillingDay = card.statementDate
      ? Math.min(28, Math.max(1, indiaParts(card.statementDate).day))
      : card.billingDay;
    const cycle = cardCycle(effectiveBillingDay, now);
    return { card, cycle, status: session.cardStatus(card) };
  }), [cardConfigKey, now.slice(0, 10), session, session.state.transactions]);
  const totalLimit = cards.reduce((sum, card) => sum + card.limitPaise, 0);
  const totalBalance = cycles.reduce((sum, item) => sum + item.status.currentBalancePaise, 0);
  const totalOutstanding = cycles.reduce((sum, item) => sum + (item.status.outstandingPaise ?? 0), 0);
  const totalAvailable = Math.max(0, totalLimit - totalBalance);
  const selected = useMemo(() => cycles.find((item) => item.card.id === openId) ?? null, [cycles, openId]);
  const cardTransactionsByLast4 = useMemo(() => {
    const grouped = new Map<string, Transaction[]>();
    for (const txn of visible) {
      if (!txn.cardLast4) continue;
      const group = grouped.get(txn.cardLast4) ?? [];
      group.push(txn);
      grouped.set(txn.cardLast4, group);
    }
    for (const group of grouped.values()) group.sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
    return grouped;
  }, [visible]);
  const totalUtil = totalLimit > 0 ? Math.round((totalBalance / totalLimit) * 100) : 0;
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

  const requestAddCard = () => {
    const problem = validateCardDraft(draft, cards, null);
    if (problem) { setError(problem); return; }
    setError("");
    setConfirmState({
      title: "Add card?",
      message: `Add ${draft.name.trim() || "Card"} ending ${draft.last4.trim()}? Enter your 6-digit MFA code to confirm.`,
      confirmLabel: "Add card",
      requireMfa: true,
      onConfirm: async () => { await addCard(); },
    });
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
    const nextStmtDate = editDraft.statementDate ? parseBankDate(editDraft.statementDate) : null;
    const nextStmtDue = editDraft.statementDue.trim() ? parsePaise(editDraft.statementDue) : null;
    const nextDueDate = editDraft.dueDate ? parseBankDate(editDraft.dueDate) : null;
    if (nextStmtDate && nextStmtDue != null) {
      card.statementDate = nextStmtDate;
      card.statementDuePaise = nextStmtDue;
      card.statementDueEstimated = false;
      card.dueDate = nextDueDate;
    } else if (!editDraft.statementDate && !editDraft.statementDue.trim()) {
      card.statementDate = null;
      card.statementDuePaise = null;
      card.statementDueEstimated = false;
      card.dueDate = null;
    } else {
      card.dueDate = nextDueDate;
    }
    await session.persist();
    setEditingId(null);
    setEditError("");
    refresh();
  };

  const removeCard = (card: CreditCardAccount) => {
    setConfirmState({
      title: `Remove ${card.name} ··${card.last4}?`,
      message: "Its payments stay in MoneyTracker, but the card tile and statement summary will be removed.",
      confirmLabel: "Remove card",
      danger: true,
      requireMfa: true,
      onConfirm: async () => {
        session.state.creditCards = session.state.creditCards.filter((item) => item.id !== card.id);
        await session.persist();
        setOpenId(null);
        refresh();
      },
    });
  };

  const tagPayment = async (txnId: string, last4: string) => {
    session.updateTransaction(txnId, { paymentMethod: "Credit Card", cardLast4: last4 });
    await session.persist();
    refresh();
  };

  return (
    <div className="cc-page">
      <p className="eyebrow">Limits, bills, and card spends</p>
      <div className="split page-head">
        <h1>Credit cards</h1>
        <div className="wrap" style={{ gap: 8 }}>
          <button className="ghost-btn" onClick={() => setImportingFor(importingFor === undefined ? null : undefined)}>
            {importingFor !== undefined ? <><XIcon size={14} /> Close import</> : <><UploadIcon size={14} /> Import statement</>}
          </button>
          <button className={adding ? "ghost-btn" : "primary small"} onClick={() => { setAdding(!adding); setError(""); }}>
            {adding ? <><XIcon size={14} /> Cancel</> : <><PlusIcon size={14} /> Add card</>}
          </button>
        </div>
      </div>

      {importingFor !== undefined ? (
        <div className="card">
          <h2>Import a credit card statement</h2>
          <p className="caption">
            Spends go on the card, "payment received" lines count as bill payments, and refunds or surcharge reversals lower spending.
            The card is picked from the number printed on the statement.
          </p>
          <StatementPicker
            key={importingFor ?? "auto"}
            session={session}
            refresh={refresh}
            kind="card"
            cardId={importingFor}
          />
        </div>
      ) : null}

      <div className="card">
        <p className="caption" style={{ marginTop: 0 }}>Card spends and bill payments are tracked here separately from your general Payments list.</p>

        {cards.length > 0 ? (
          <div className="cc-summary">
            <div><span>Current bill due</span><strong>{displayPaise(totalBalance)}</strong></div>
            {cycles.some((item) => item.status.hasStatement) && totalOutstanding !== totalBalance ? (
              <div><span>Bill outstanding</span><strong>{displayPaise(totalOutstanding)}</strong></div>
            ) : null}
            <div><span>Current balance</span><strong>{compact(totalAvailable)}</strong></div>
            <div><span>Used</span><strong className={utilClass(totalUtil)}>{totalUtil}%</strong></div>
          </div>
        ) : null}

        {adding ? (
          <div className="cc-form">
            <CardDraftFields idPrefix="cc-new" draft={draft} setDraft={setDraft} />
            {error ? <p className="warn" style={{ margin: 0 }}>{error}</p> : null}
            <button className="primary" onClick={requestAddCard}>Save card</button>
          </div>
        ) : null}

        {cards.length === 0 && !adding ? <p className="caption">No cards yet. Add one to track its bill, balance, and available limit.</p> : null}

        <div className="cc-grid">
          {cycles.map(({ card, cycle, status }, index) => {
            const balancePaise = status.currentBalancePaise;
            const pct = card.limitPaise > 0 ? Math.min(100, Math.round((balancePaise / card.limitPaise) * 100)) : 0;
            const availablePaise = status.availablePaise;
            const billLabel = card.dueDate
              ? `${status.outstandingPaise ? compact(status.outstandingPaise) : "Paid"} · due ${formatIndiaDate(card.dueDate)}`
              : `Next bill date ${cycle.dueLabel}`;
            const open = openId === card.id;
            return (
              <div key={card.id} className={`cc-item ${open ? "open" : ""}`}>
                <button
                  type="button"
                  className={`cc-face cc-theme-${index % 4}`}
                  aria-expanded={open}
                  onClick={() => {
                    setOpenId(open ? null : card.id);
                    setEditingId(null);
                    setStatementView("all");
                    if (!open) window.setTimeout(() => document.querySelector(".cc-detail-card")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
                  }}
                >
                  <div className="cc-top">
                    <span className="cc-name">{card.name}</span>
                    <span className="cc-chip" aria-hidden="true" />
                  </div>
                  <div className="cc-number">•••• •••• •••• {card.last4}</div>
                  <div className="cc-spend">
                    <div>
                      <span className="cc-label">Current bill due</span>
                      <strong>{displayPaise(balancePaise)}</strong>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <span className="cc-label">Current balance</span>
                      <strong>{compact(availablePaise)}</strong>
                    </div>
                  </div>
                  <div className="cc-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${pct}% of limit used`}>
                    <span className={utilClass(pct)} style={{ width: `${Math.max(pct, balancePaise > 0 ? 2 : 0)}%` }} />
                  </div>
                  <div className="cc-foot">
                    <span>{pct}% of {compact(card.limitPaise)}</span>
                    <span>{billLabel}</span>
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {selected ? (() => {
        const { card, cycle, status } = selected;
        const cardTxns = cardTransactionsByLast4.get(card.last4) ?? [];
        const statementHistory = (() => {
          const list = [...(card.statements ?? [])];
          if (card.statementDate && card.statementDuePaise != null && !list.some((item) => item.statementDate === card.statementDate)) {
            list.push({
              statementDate: card.statementDate,
              dueDate: card.dueDate ?? null,
              totalDuePaise: card.statementDuePaise,
              estimated: Boolean(card.statementDueEstimated),
            });
          }
          return list.sort((a, b) => Date.parse(b.statementDate) - Date.parse(a.statementDate));
        })();
        const selectedStatement =
          statementView !== "all" && statementView !== "since"
            ? statementHistory.find((item) => item.statementDate === statementView) ?? null
            : null;
        const shownTxns = (() => {
          if (statementView === "all") return cardTxns;
          if (statementView === "since" && card.statementDate) {
            const sinceMs = Date.parse(card.statementDate) + 12 * 3_600_000;
            return cardTxns.filter((txn) => Date.parse(txn.transactionDate) > sinceMs);
          }
          if (selectedStatement) {
            const endMs = Date.parse(selectedStatement.statementDate) + 12 * 3_600_000;
            const endParts = indiaParts(selectedStatement.statementDate);
            const prevMonth = endParts.month === 1 ? 12 : endParts.month - 1;
            const prevYear = endParts.month === 1 ? endParts.year - 1 : endParts.year;
            const startMs = Date.UTC(prevYear, prevMonth - 1, endParts.day) - INDIA_OFFSET_MS + 24 * 3_600_000;
            return cardTxns.filter((txn) => {
              const ms = Date.parse(txn.transactionDate);
              return ms >= startMs && ms <= endMs;
            });
          }
          return cardTxns;
        })();
        const isCreditTxn = (txn: Transaction) =>
          txn.direction === "credit" || txn.transactionType === "Refund" || txn.transactionType === "Income" || txn.flags.isLiabilitySettlement;
        const totalDebit = shownTxns.filter((txn) => !isCreditTxn(txn)).reduce((sum, txn) => sum + txn.amountPaise, 0);
        const totalCredit = shownTxns.filter(isCreditTxn).reduce((sum, txn) => sum + txn.amountPaise, 0);
        const displayStmtDate = selectedStatement?.statementDate ?? card.statementDate ?? null;
        const displayDueDate = selectedStatement ? selectedStatement.dueDate : (card.dueDate ?? null);
        return (
          <div className="card cc-detail-card">
            <div className="split">
              <h2 style={{ margin: 0 }}>{card.name} ··{card.last4}</h2>
              <button className="iconbtn" onClick={() => { setOpenId(null); setEditingId(null); }} aria-label="Close statement"><XIcon size={16} /></button>
            </div>
                    {editingId === card.id ? (
                      <div className="cc-form">
                        <CardDraftFields idPrefix={`cc-edit-${card.id}`} draft={editDraft} setDraft={setEditDraft} showStatement />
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
                            setEditDraft({
                              name: card.name,
                              last4: card.last4,
                              limit: String(card.limitPaise / 100),
                              billingDay: card.statementDate ? String(Math.min(28, Math.max(1, indiaParts(card.statementDate).day))) : String(card.billingDay),
                              statementDate: dateInputValue(card.statementDate),
                              statementDue: card.statementDuePaise != null ? String(card.statementDuePaise / 100) : "",
                              dueDate: dateInputValue(card.dueDate),
                            });
                          }}><EditIcon size={14} /> Edit</button>
                          <button className="ghost-btn" onClick={() => { setImportingFor(card.id); window.scrollTo({ top: 0, behavior: "smooth" }); }}><UploadIcon size={14} /> Import statement</button>
                          <button className="ghost-btn danger-text" onClick={() => void removeCard(card)}><XIcon size={14} /> Remove</button>
                        </div>
                        {status.hasStatement ? (
                          <div className="cc-statement">
                            <div>
                              <span>Statement {formatIndiaDate(card.statementDate as string)}</span>
                              <strong>{displayPaise(status.statementDuePaise ?? 0)}{card.statementDueEstimated ? " (est.)" : ""}</strong>
                            </div>
                            <div>
                              <span>Outstanding{card.dueDate ? ` · due ${formatIndiaDate(card.dueDate)}` : ""}</span>
                              <strong>{displayPaise(status.outstandingPaise ?? 0)}</strong>
                            </div>
                            <div>
                              <span>Since statement</span>
                              <strong>+{displayPaise(status.spentSincePaise)} / −{displayPaise(status.paidSincePaise)}</strong>
                            </div>
                          </div>
                        ) : (
                          <p className="cc-subhead">
                            No statement imported yet — balance is the total of payments recorded on this card. Import a statement to set the bill amount.
                          </p>
                        )}
                        {cardTxns.length === 0 ? (
                          <p className="caption">No transactions on this card yet. Import a statement or choose this card under "Paid with" when adding a payment.</p>
                        ) : (
                          <>
                            <div className="cc-table-bar">
                              <div className="cc-table-meta">
                                <span>Statement date: <strong>{displayStmtDate ? formatIndiaDate(displayStmtDate) : "Not set"}</strong></span>
                                <span>Due date: <strong>{displayDueDate ? formatIndiaDate(displayDueDate) : "Not set"}</strong></span>
                                <span>Next bill date: <strong>{cycle.dueLabel}</strong></span>
                              </div>
                              <select
                                className="cc-table-select"
                                aria-label="Statement period"
                                value={statementView}
                                onChange={(event) => setStatementView(event.target.value)}
                              >
                                <option value="all">All transactions ({cardTxns.length})</option>
                                {card.statementDate ? (
                                  <option value="since">Since {formatIndiaDate(card.statementDate)}</option>
                                ) : null}
                                {statementHistory.map((stmt, idx) => (
                                  <option key={stmt.statementDate} value={stmt.statementDate}>
                                    Statement {formatIndiaDate(stmt.statementDate)}{idx === 0 ? " (Current)" : ""}
                                  </option>
                                ))}
                              </select>
                            </div>
                            {shownTxns.length === 0 ? (
                              <p className="caption">No transactions in this statement period.</p>
                            ) : (
                          <div className="cc-table-wrap">
                            <table className="cc-table">
                              <thead>
                                <tr>
                                  <th>Date</th>
                                  <th>Description</th>
                                  <th>Category</th>
                                  <th className="num">Debit</th>
                                  <th className="num">Credit</th>
                                </tr>
                              </thead>
                              <tbody>
                                {shownTxns.map((txn) => {
                                  const isCredit = isCreditTxn(txn);
                                  return (
                                    <tr key={txn.id} onClick={() => setEditTxnId(txn.id)} className={txn.reviewStatus === "pendingReview" ? "review" : ""}>
                                      <td className="nowrap">{formatIndiaDate(txn.transactionDate)}</td>
                                      <td>{txn.merchant}</td>
                                      <td className="muted">{session.state.categories.find((item) => item.id === txn.categoryID)?.name ?? txn.categoryID}</td>
                                      <td className="num">{isCredit ? "" : displayPaise(txn.amountPaise)}</td>
                                      <td className="num pos">{isCredit ? displayPaise(txn.amountPaise) : ""}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                              <tfoot>
                                <tr>
                                  <td colSpan={3}>{cardTxns.length} transaction{cardTxns.length === 1 ? "" : "s"}</td>
                                  <td className="num">{displayPaise(totalDebit)}</td>
                                  <td className="num pos">{displayPaise(totalCredit)}</td>
                                </tr>
                              </tfoot>
                            </table>
                          </div>
                            )}
                          </>
                        )}
                      </>
                    )}
          </div>
        );
      })() : null}

      {cards.length > 0 && untagged.length > 0 ? (
        <div className="card">
          <h2>Unassigned card payments</h2>
          <p className="caption">{untagged.length} credit card payment{untagged.length === 1 ? "" : "s"} aren't linked to a card yet. Pick a card to update its balance and limit.</p>
          <div className="cc-txns">
            {untagged.map((txn) => (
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

      <button className="fab" onClick={() => setAddingCardPayment(true)} aria-label="Add card payment" title="Add card payment">
        <PlusIcon size={20} />
        <span>Add</span>
      </button>
      {addingCardPayment ? (
        <AddSheet
          session={session}
          refresh={refresh}
          onClose={() => setAddingCardPayment(false)}
          initialMode="manual"
          initialMethod="Credit Card"
          scope="card"
        />
      ) : null}
      {editTxn ? <EditSheet session={session} transaction={editTxn} refresh={refresh} onClose={() => setEditTxnId(null)} /> : null}
      <ConfirmDialog config={confirmState} onClose={() => setConfirmState(null)} />
    </div>
  );
}

function utilClass(pct: number): string {
  if (pct >= 75) return "util-high";
  if (pct >= 30) return "util-mid";
  return "util-low";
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


function dateInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const parts = indiaParts(iso);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function StatementPicker({ session, refresh, onImported, kind = "account", cardId }: {
  session: LedgerSession;
  refresh: () => void;
  onImported?: () => void;
  kind?: "account" | "card";
  cardId?: string | null;
}) {
  const [fileName, setFileName] = useState("");
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [included, setIncluded] = useState<Set<number>>(new Set());
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<StatementPreview | null>(null);
  const [info, setInfo] = useState<CardStatementInfo | null>(null);
  const [selectedCardId, setSelectedCardId] = useState<string>(cardId ?? "");
  const [statementDate, setStatementDate] = useState("");
  const [dueInput, setDueInput] = useState("");
  const [dueDateInput, setDueDateInput] = useState("");
  const [confirmAddCard, setConfirmAddCard] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isCard = kind === "card";
  const cards = session.state.creditCards;
  const selectedCard = cards.find((card) => card.id === selectedCardId) ?? null;

  const runPreview = (name: string, buffer: Uint8Array, card: CreditCardAccount | null) => {
    if (isCard && !card) {
      setPreview(null);
      setIncluded(new Set());
      setMessage("Choose which card this statement belongs to.");
      return;
    }
    try {
      const next = previewStatementFile(name, buffer, session.pipeline, card ? { cardLast4: card.last4 } : null);
      setPreview(next);
      setIncluded(new Set(readyRowNumbers(next)));
      setMessage(next.fileIssues[0] ?? `${next.rows.length} row(s) found in ${name}.`);
    } catch (reason) {
      setPreview(null);
      setIncluded(new Set());
      setMessage(reason instanceof Error ? reason.message : "This statement could not be read.");
    }
  };

  const estimatedDuePaise = useMemo(() => {
    if (!preview) return 0;
    let total = 0;
    for (const row of preview.rows) {
      if (!included.has(row.rowNumber) || !row.statementRow || row.suggestedMerchant === "Credit card payment") continue;
      total += (row.statementRow.debitPaise ?? 0) - (row.statementRow.creditPaise ?? 0);
    }
    return Math.max(0, total);
  }, [preview, included]);

  const addDetectedCard = async () => {
    if (!info?.last4 || !bytes) return;
    const card: CreditCardAccount = {
      id: newGoalId(),
      name: "Credit card",
      last4: info.last4,
      limitPaise: 0,
      billingDay: info.periodEnd ? indiaParts(info.periodEnd).day : 1,
    };
    session.state.creditCards.push(card);
    await session.persist();
    setSelectedCardId(card.id);
    runPreview(fileName, bytes, card);
    refresh();
  };

  const mismatch = isCard && info?.last4 && selectedCard && selectedCard.last4 !== info.last4;
  const detectedUnknown = isCard && info?.last4 && !cards.some((card) => card.last4 === info.last4);

  return (
    <div>
      <div className="dropzone">
        <strong>{isCard ? "Credit card statement" : "Bank account statement"} · CSV, Excel, or PDF</strong>
        <span className="caption">Read on this computer. Scanned image PDFs need a CSV or Excel export instead.</span>
        <input ref={fileInputRef} type="file" accept=".csv,.txt,.xlsx,.html,.htm,.pdf,text/csv,text/plain,text/html,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={async (event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          const buffer = new Uint8Array(await file.arrayBuffer());
          setFileName(file.name);
          setBytes(buffer);
          if (!isCard) {
            runPreview(file.name, buffer, null);
            return;
          }
          const detected = detectCardStatementInfo(file.name, buffer);
          setInfo(detected);
          setStatementDate(dateInputValue(detected.periodEnd));
          setDueInput(detected.totalDuePaise != null ? String(detected.totalDuePaise / 100) : "");
          setDueDateInput(dateInputValue(detected.dueDate));
          const card =
            cards.find((item) => item.id === cardId) ??
            cards.find((item) => item.last4 === detected.last4) ??
            (cards.length === 1 && !detected.last4 ? cards[0] : null);
          setSelectedCardId(card?.id ?? "");
          runPreview(file.name, buffer, card);
        }} />
      </div>
      {isCard && bytes ? (
        <div className="import-card-meta">
          <label className="field">
            <span>Card</span>
            <select
              value={selectedCardId}
              onChange={(event) => {
                setSelectedCardId(event.target.value);
                runPreview(fileName, bytes, cards.find((card) => card.id === event.target.value) ?? null);
              }}
            >
              <option value="">Choose a card</option>
              {cards.map((card) => <option key={card.id} value={card.id}>{card.name} ··{card.last4}</option>)}
            </select>
          </label>
          {detectedUnknown ? (
            <div className="import-note">
              <span>This statement is for card ··{info!.last4}, which isn't added yet.</span>
              <button type="button" className="ghost-btn" onClick={() => setConfirmAddCard(true)}><PlusIcon size={14} /> Add card ··{info!.last4}</button>
            </div>
          ) : null}
          <ConfirmDialog
            config={
              confirmAddCard && info?.last4
                ? {
                    title: `Add card ··${info.last4}?`,
                    message: "Enter your 6-digit MFA code to confirm adding this card.",
                    confirmLabel: "Add card",
                    requireMfa: true,
                    onConfirm: async () => { await addDetectedCard(); },
                  }
                : null
            }
            onClose={() => setConfirmAddCard(false)}
          />
          {mismatch ? <p className="warn" style={{ margin: 0 }}>The statement shows card ··{info!.last4}, but ··{selectedCard!.last4} is selected.</p> : null}
          <div className="import-card-fields">
            <label className="field">
              <span>Statement date</span>
              <input type="date" value={statementDate} onChange={(event) => setStatementDate(event.target.value)} />
            </label>
            <label className="field">
              <span>Total amount due (₹)</span>
              <input
                inputMode="decimal"
                value={dueInput}
                placeholder={preview ? `${(estimatedDuePaise / 100).toFixed(2)} (estimated)` : ""}
                onChange={(event) => setDueInput(event.target.value)}
              />
            </label>
            <label className="field">
              <span>Payment due date</span>
              <input type="date" value={dueDateInput} onChange={(event) => setDueDateInput(event.target.value)} />
            </label>
          </div>
          <p className="caption" style={{ margin: 0 }}>
            Copy "Total amount due" from the statement's summary box. If left empty, it is estimated as this statement's spends minus refunds.
          </p>
        </div>
      ) : null}
      {preview && preview.rows.length > 0 ? (
        <div className="import-preview">
          <div className="import-head">
            <span className="caption">
              <strong>{included.size}</strong> of {preview.rows.length} selected
            </span>
            <div className="wrap" style={{ gap: 8 }}>
              <button
                type="button"
                className="ghost"
                onClick={() => setIncluded(new Set(preview.rows.filter((r) => r.duplicateOf == null && r.statementRow != null).map((r) => r.rowNumber)))}
              >
                Select all
              </button>
              <button type="button" className="ghost" onClick={() => setIncluded(new Set())}>Clear</button>
            </div>
          </div>
          <div className="import-list">
            {preview.rows.map((row) => {
              const isCredit = (row.statementRow?.creditPaise ?? 0) > 0 && !(row.statementRow?.debitPaise ?? 0);
              const catName = row.suggestedCategoryID
                ? session.state.categories.find((c) => c.id === row.suggestedCategoryID)?.name ?? row.suggestedCategoryID
                : null;
              const disabled = row.duplicateOf != null || row.statementRow == null;
              return (
                <label key={row.rowNumber} className={`import-row ${disabled ? "disabled" : ""}`}>
                  <input
                    type="checkbox"
                    className="import-check"
                    checked={included.has(row.rowNumber)}
                    disabled={disabled}
                    onChange={() => {
                      const next = new Set(included);
                      if (next.has(row.rowNumber)) next.delete(row.rowNumber); else next.add(row.rowNumber);
                      setIncluded(next);
                    }}
                  />
                  <div className="import-info">
                    <strong>{row.suggestedMerchant ?? `Row ${row.rowNumber}`}</strong>
                    <div className="import-meta">
                      {row.statementRow?.date ? <span>{formatIndiaDate(row.statementRow.date)}</span> : null}
                      {catName ? <span className="method-tag">{catName}</span> : null}
                      {row.duplicateOf ? <span className="import-badge dup">Already saved</span> : null}
                      {!row.duplicateOf && row.needsConfirmation ? <span className="import-badge review">Review</span> : null}
                    </div>
                  </div>
                  <div className={`import-amt ${isCredit ? "pos" : ""}`}>
                    {row.amountPaise != null ? `${isCredit ? "+" : ""}${displayPaise(row.amountPaise)}` : "—"}
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      ) : null}
      {preview?.mapping ? (
        <button
          className="primary"
          disabled={included.size === 0}
          onClick={async () => {
            if (!bytes) return;
            if (isCard && !selectedCard) { setMessage("Choose which card this statement belongs to."); return; }
            const context = isCard && selectedCard ? { cardLast4: selectedCard.last4 } : null;
            const outcomes = commitStatementFile(fileName, bytes, preview.mapping!, included, session.pipeline, context);
            const periodEnd = statementDate ? parseBankDate(statementDate) : null;
            const typedDue = dueInput.trim() ? parsePaise(dueInput) : null;
            if (isCard && selectedCard && periodEnd) {
              session.recordCardStatement(selectedCard.id, {
                periodEnd,
                duePaise: typedDue ?? estimatedDuePaise,
                estimated: typedDue == null,
                dueDate: dueDateInput ? parseBankDate(dueDateInput) : null,
              });
            }
            await session.persist();
            refresh();
            const savedCount = outcomes.filter((item) => item.kind === "confirmed" || item.kind === "needsReview").length;
            const target = isCard && selectedCard ? ` to ${selectedCard.name} ··${selectedCard.last4}` : "";
            setFileName("");
            setBytes(null);
            setPreview(null);
            setIncluded(new Set());
            setInfo(null);
            setSelectedCardId(cardId ?? "");
            setStatementDate("");
            setDueInput("");
            setDueDateInput("");
            if (fileInputRef.current) fileInputRef.current.value = "";
            setMessage(`Saved ${savedCount} payment${savedCount === 1 ? "" : "s"}${target}.${isCard && !periodEnd ? " Add the statement date to update the balance." : ""}`);
            onImported?.();
          }}
        >
          Save {included.size} payment{included.size === 1 ? "" : "s"}
        </button>
      ) : null}
      {message ? <p className="caption" style={{ marginTop: 8 }}>{message}</p> : null}
    </div>
  );
}

function ImportForm({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  return (
    <div className="card">
      <h2>Import a bank account statement</h2>
      <p>Savings or current account statements from your bank. Credit card bill payments are recognised and kept out of spending. For credit card statements, use Cards → Import statement.</p>
      <StatementPicker session={session} refresh={refresh} kind="account" />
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

type SettingsSectionId = "sb" | "cards" | "general" | "backup" | "security" | "reset";

const SETTINGS_SECTIONS: Array<{ id: SettingsSectionId; title: string; subtitle: string }> = [
  { id: "general", title: "General & Categories", subtitle: "Display name, demo mode and custom spending categories" },
  { id: "sb", title: "Savings Account", subtitle: "Bank details, starting balance, statements & export" },
  { id: "cards", title: "Credit Cards", subtitle: "Clear credit card transactions & imported statement balances" },
  { id: "backup", title: "Encrypted Backup & Restore", subtitle: "Download or restore a passphrase-encrypted MoneyTracker backup" },
  { id: "security", title: "Security", subtitle: "Two-factor authentication (MFA)" },
  { id: "reset", title: "Start over (all data)", subtitle: "Export all payments CSV or wipe every transaction" },
];

function SettingsAccordion({
  id,
  active,
  setActive,
  children,
}: {
  id: SettingsSectionId;
  active: SettingsSectionId | null;
  setActive: (id: SettingsSectionId | null) => void;
  children: React.ReactNode;
}) {
  const section = SETTINGS_SECTIONS.find((item) => item.id === id)!;
  const open = active === id;
  return (
    <div className={`card settings-acc ${open ? "open" : ""}`}>
      <button type="button" className="settings-acc-head" aria-expanded={open} onClick={() => setActive(open ? null : id)}>
        <div>
          <strong>{section.title}</strong>
          <span>{section.subtitle}</span>
        </div>
        <span className="settings-acc-chev"><ChevronRightIcon size={16} /></span>
      </button>
      {open ? (
        <div className="settings-acc-body">
          <div className="settings-pane-head">
            <h3>{section.title}</h3>
            <p>{section.subtitle}</p>
          </div>
          {children}
        </div>
      ) : null}
    </div>
  );
}

const WHEEL_HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const WHEEL_MINUTES = Array.from({ length: 60 }, (_, i) => i);
const WHEEL_PERIODS = ["AM", "PM"] as const;
const WHEEL_ITEM_H = 36;

function parseHhmm(hhmm: string): { hour12: number; minute: number; period: "AM" | "PM" } {
  const [rawH, rawM] = hhmm.split(":").map(Number);
  const h24 = Number.isFinite(rawH) ? Math.min(23, Math.max(0, rawH)) : 20;
  const minute = Number.isFinite(rawM) ? Math.min(59, Math.max(0, rawM)) : 0;
  const period: "AM" | "PM" = h24 >= 12 ? "PM" : "AM";
  const hour12 = h24 % 12 || 12;
  return { hour12, minute, period };
}

function toHhmm(hour12: number, minute: number, period: "AM" | "PM"): string {
  const base = hour12 % 12;
  const h24 = period === "PM" ? base + 12 : base;
  return `${String(h24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function formatReminderTime(hhmm: string): string {
  const { hour12, minute, period } = parseHhmm(hhmm);
  return `${hour12}:${String(minute).padStart(2, "0")} ${period}`;
}

function WheelColumn<T extends string | number>({
  items,
  value,
  label,
  format = (item) => String(item),
  onChange,
}: {
  items: readonly T[];
  value: T;
  label: string;
  format?: (item: T) => string;
  onChange: (next: T) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const node = ref.current;
    const idx = items.indexOf(value);
    if (!node || idx < 0) return;
    const target = idx * WHEEL_ITEM_H;
    if (Math.abs(node.scrollTop - target) > 2) {
      node.scrollTo({ top: target, behavior: "smooth" });
    }
  }, [items, value]);

  const onScroll = () => {
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      const node = ref.current;
      if (!node) return;
      const idx = Math.max(0, Math.min(items.length - 1, Math.round(node.scrollTop / WHEEL_ITEM_H)));
      const next = items[idx];
      if (next !== value) onChange(next);
    }, 90);
  };

  return (
    <div className="ios-wheel-col" ref={ref} onScroll={onScroll} role="listbox" aria-label={label}>
      <div className="ios-wheel-pad" aria-hidden="true" />
      {items.map((item) => {
        const active = item === value;
        return (
          <button
            key={String(item)}
            type="button"
            role="option"
            aria-selected={active}
            className={`ios-wheel-item ${active ? "active" : ""}`}
            onClick={() => onChange(item)}
          >
            {format(item)}
          </button>
        );
      })}
      <div className="ios-wheel-pad" aria-hidden="true" />
    </div>
  );
}

function IosTimeWheel({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const { hour12, minute, period } = parseHhmm(value);
  return (
    <div className="ios-wheel" aria-label="Reminder time in IST">
      <div className="ios-wheel-band" aria-hidden="true" />
      <WheelColumn items={WHEEL_HOURS} value={hour12} label="Hour" onChange={(h) => onChange(toHhmm(h, minute, period))} />
      <span className="ios-wheel-colon" aria-hidden="true">:</span>
      <WheelColumn
        items={WHEEL_MINUTES}
        value={minute}
        label="Minute"
        format={(m) => String(m).padStart(2, "0")}
        onChange={(m) => onChange(toHhmm(hour12, m, period))}
      />
      <WheelColumn items={WHEEL_PERIODS} value={period} label="AM or PM" onChange={(p) => onChange(toHhmm(hour12, minute, p))} />
    </div>
  );
}

function CashReminderToggle({ session, refresh }: { session: LedgerSession; refresh: () => void }) {
  const [deviceSubscribed, setDeviceSubscribed] = useState(false);
  const [supported, setSupported] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [editingTime, setEditingTime] = useState(false);
  const [draftTime, setDraftTime] = useState("20:00");
  const [savingTime, setSavingTime] = useState(false);
  const reminderTime = session.state.settings.cashReminderTime ?? "20:00";
  const timeLabel = formatReminderTime(reminderTime);
  const enabled = session.state.settings.cashReminderEnabled ?? deviceSubscribed;

  useEffect(() => {
    pushStatus()
      .then((status) => {
        setSupported(status.supported);
        setDeviceSubscribed(status.subscribed);
        if (status.subscribed && session.state.settings.cashReminderEnabled === undefined) {
          session.setCashReminderEnabled(true);
          refresh();
          void session.persist();
        }
      })
      .catch(() => setSupported(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onToggle = async (checked: boolean) => {
    setBusy(true);
    setMessage("");
    setEditingTime(false);
    try {
      if (checked) {
        if (supported && !deviceSubscribed) {
          await subscribePush();
          setDeviceSubscribed(true);
        }
        session.setCashReminderEnabled(true);
        refresh();
        await session.persist();
        setMessage(`Daily reminder on for all devices — we'll send your daily summary at ${timeLabel} IST.`);
      } else {
        session.setCashReminderEnabled(false);
        refresh();
        await session.persist();
        setMessage("Daily reminder off across all devices.");
      }
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not change the cash reminder.");
    } finally {
      setBusy(false);
    }
  };

  const onEnableThisDevice = async () => {
    setBusy(true);
    setMessage("");
    try {
      await subscribePush();
      setDeviceSubscribed(true);
      setMessage("This device will now receive daily cash reminders.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not enable notifications on this device.");
    } finally {
      setBusy(false);
    }
  };

  const onUnsubscribeThisDevice = async () => {
    setBusy(true);
    setMessage("");
    try {
      await unsubscribePush();
      setDeviceSubscribed(false);
      setMessage("Unsubscribed this device only. Other subscribed devices will still receive reminders.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not unsubscribe this device.");
    } finally {
      setBusy(false);
    }
  };

  const onSaveTime = async () => {
    setSavingTime(true);
    setMessage("");
    const previousTime = reminderTime;
    try {
      session.setCashReminderTime(draftTime);
      refresh();
      await session.persist();
      if (session.lastSaveError) {
        session.setCashReminderTime(previousTime);
        refresh();
        setMessage(session.lastSaveError);
        return;
      }
      setEditingTime(false);
      setMessage(`Reminder time saved (${formatReminderTime(draftTime)} IST).`);
    } finally {
      setSavingTime(false);
    }
  };

  return (
    <>
      <label className="settings-toggle">
        <div>
          <strong>Daily money reminder · {timeLabel}</strong>
          <span>
            {supported
              ? `Push notification at ${timeLabel} IST with today's purchases, income, and any unaccounted cash.`
              : "Push notifications need a supported browser over HTTPS. On iPhone, add MyMoneyTracker to your Home Screen first, then turn this on."}
          </span>
        </div>
        <input
          type="checkbox"
          checked={enabled}
          disabled={busy}
          onChange={(event) => void onToggle(event.target.checked)}
        />
      </label>
      {enabled && supported ? (
        <div className="cash-time-row" style={{ marginTop: 8 }}>
          {deviceSubscribed ? (
            <>
              <span className="caption">This device is subscribed.</span>
              <button type="button" className="cash-time-link" disabled={busy} onClick={() => void onUnsubscribeThisDevice()}>
                Unsubscribe this device
              </button>
            </>
          ) : (
            <>
              <span className="caption">This device isn't subscribed yet.</span>
              <button type="button" className="cash-time-link" disabled={busy} onClick={() => void onEnableThisDevice()}>
                Enable on this device
              </button>
            </>
          )}
        </div>
      ) : null}
      <div className="settings-field" style={{ marginTop: 10 }}>
        <label>Reminder time (IST)</label>
        {editingTime ? (
          <>
            <IosTimeWheel value={draftTime} onChange={setDraftTime} />
            <div className="cash-time-actions">
              <button type="button" className="btn-secondary" disabled={savingTime} onClick={() => void onSaveTime()}>
                {savingTime ? "Saving…" : "Done"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={savingTime}
                onClick={() => {
                  setDraftTime(reminderTime);
                  setEditingTime(false);
                }}
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          <div className="cash-time-row">
            <span className="cash-time-current">{timeLabel} IST</span>
            <button
              type="button"
              className="cash-time-link"
              disabled={busy}
              aria-expanded={false}
              onClick={() => {
                setDraftTime(reminderTime);
                setEditingTime(true);
                setMessage("");
              }}
            >
              Update time
            </button>
          </div>
        )}
      </div>
      {message ? <p className="settings-msg">{message}</p> : null}
    </>
  );
}

function SettingsForm({
  session,
  refresh,
  onImport,
  embedded = false,
  section,
  onSection,
}: {
  session: LedgerSession;
  refresh: () => void;
  onImport: () => void;
  embedded?: boolean;
  section?: SettingsSectionId | null;
  onSection?: (id: SettingsSectionId | null) => void;
}) {
  const sbBal = session.savingsBalanceAvailable();
  const hasSbData = session.savingsTransactions().length > 0;
  const [sbDate, setSbDate] = useState(sbBal?.asOfDate ?? defaultStartingDate());
  const [sbAmount, setSbAmount] = useState(sbBal != null ? String(Math.trunc(sbBal.startingBalancePaise / 100)) : "");
  const [sbMessage, setSbMessage] = useState("");
  const [sbBank, setSbBank] = useState(session.state.savingsAccount?.bankName ?? "");
  const [sbLast4, setSbLast4] = useState(session.state.savingsAccount?.last4 ?? "");
  const [sbAccountMessage, setSbAccountMessage] = useState("");
  const [displayName, setDisplayName] = useState(session.state.settings.displayName ?? "");
  const [displayNameMessage, setDisplayNameMessage] = useState("");
  const [confirmState, setConfirmState] = useState<ConfirmConfig | null>(null);
  const [cardMessage, setCardMessage] = useState("");
  const [category, setCategory] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<Uint8Array | null>(null);
  const [pendingName, setPendingName] = useState("");
  const [categoryMessage, setCategoryMessage] = useState("");
  const [resetMessage, setResetMessage] = useState("");
  const [localSection, setLocalSection] = useState<SettingsSectionId | null>("general");
  const [idleLockMs, setIdleLockMs] = useState(() => Number(window.localStorage.getItem("mmt-idle-lock-ms") ?? 30000));
  const activeSection = section !== undefined ? section : localSection;
  const setActiveSection = onSection ?? setLocalSection;
  const month = yearMonthContaining(nowIso());
  const acc = { active: activeSection, setActive: setActiveSection };
  return (
    <div className={`settings-stack ${embedded ? "embedded" : ""}`}>
      {embedded ? null : <h2>Settings</h2>}
      <div className="settings-layout">
      {embedded ? null : (
      <nav className="settings-nav" aria-label="Settings sections">
        {SETTINGS_SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`settings-nav-item ${activeSection === item.id ? "active" : ""}`}
            onClick={() => setActiveSection(item.id)}
          >
            <strong>{item.title}</strong>
            <span>{item.subtitle}</span>
          </button>
        ))}
      </nav>
      )}
      <div className="settings-panes">
      {activeSection == null ? <p className="settings-pane-empty caption">Choose a section on the left.</p> : null}

      <SettingsAccordion id="general" {...acc}>
        <p className="settings-hint">Your account is signed in and MoneyTracker syncs to Supabase.</p>
        <div className="settings-field">
          <label htmlFor="settings-display-name">Display name</label>
          <div className="settings-inline">
            <input
              id="settings-display-name"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="e.g. Ravi"
              maxLength={40}
            />
            <button
              className="primary"
              onClick={async () => {
                session.setDisplayName(displayName);
                await session.persist();
                setDisplayNameMessage(session.lastSaveError ?? (session.state.settings.displayName ? "Display name saved." : "Display name cleared."));
                refresh();
              }}
            >
              Save
            </button>
          </div>
        </div>
        {displayNameMessage ? <p className="settings-msg">{displayNameMessage}</p> : null}
        <label className="settings-toggle">
          <div>
            <strong>Liquid glass</strong>
            <span>iOS-style clear glass on the navigation bars, floating buttons, and sheets. Content cards stay solid.</span>
          </div>
          <input
            type="checkbox"
            checked={Boolean(session.state.settings.liquidGlassEnabled)}
            onChange={(event) => {
              const enabled = event.target.checked;
              session.setLiquidGlass(enabled);
              // Switch instantly, then save to the server in the background.
              if (enabled) document.documentElement.dataset.glass = "true";
              else delete document.documentElement.dataset.glass;
              refresh();
              void session.persist();
            }}
          />
        </label>
        <label className="settings-toggle">
          <div>
            <strong>Demo mode</strong>
            <span>Explore the app with three months of realistic sample data: salary, bills, two credit cards and a budget. Your real MoneyTracker data is set aside untouched, and nothing you change in demo mode is saved.</span>
          </div>
          <input
            type="checkbox"
            checked={session.isDemo}
            onChange={(event) => {
              session.setDemoMode(event.target.checked);
              if (event.target.checked) window.localStorage.setItem("mmt-demo-mode", "1");
              else window.localStorage.removeItem("mmt-demo-mode");
              window.dispatchEvent(new CustomEvent("mmt-demo-mode-change", { detail: event.target.checked }));
              // Switch instantly, then save in the background (same pattern as liquid glass above).
              refresh();
              void session.persist();
            }}
          />
        </label>
        <CashReminderToggle session={session} refresh={refresh} />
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
                    onClick={() => {
                      setConfirmState({
                        title: `Remove "${item.name}"?`,
                        message: `Remove the "${item.name}" custom category?`,
                        confirmLabel: "Remove",
                        danger: true,
                        onConfirm: async () => {
                          const problem = session.deleteCustomCategory(item.id);
                          if (problem) { setCategoryMessage(problem); return; }
                          setCategoryMessage(`Removed "${item.name}".`);
                          await session.persist();
                          refresh();
                        },
                      });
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
      </SettingsAccordion>

      <SettingsAccordion id="sb" {...acc}>
        <h3 className="settings-section-title" style={{ margin: 0 }}>Account details</h3>
        <p className="settings-hint">Shown on your Home balance card, for example "HDFC Bank ••2049". Saved in MoneyTracker (Supabase).</p>
        <div className="settings-grid-2">
          <div className="settings-field">
            <label htmlFor="settings-sb-bank">Bank name</label>
            <input id="settings-sb-bank" value={sbBank} onChange={(event) => setSbBank(event.target.value)} placeholder="e.g. ICICI Bank" maxLength={40} />
          </div>
          <div className="settings-field">
            <label htmlFor="settings-sb-last4">Account last 4 digits</label>
            <input id="settings-sb-last4" inputMode="numeric" value={sbLast4} onChange={(event) => setSbLast4(event.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="e.g. 4821" maxLength={4} />
          </div>
        </div>
        <button
          className="primary"
          onClick={async () => {
            const error = session.setSavingsAccount(sbBank, sbLast4);
            if (error) { setSbAccountMessage(error); return; }
            await session.persist();
            setSbAccountMessage(session.lastSaveError ?? (session.state.savingsAccount ? "Account details saved." : "Account details cleared."));
            refresh();
          }}
        >
          Save account details
        </button>
        {sbAccountMessage ? <p className="settings-msg">{sbAccountMessage}</p> : null}
        <div className="settings-divider" />
        <div className="split">
          <h3 className="settings-section-title" style={{ margin: 0 }}>Starting balance</h3>
          {sbBal ? <strong className="sb-available-amt">{displayPaise(sbBal.availablePaise)}</strong> : null}
        </div>
        <p className="settings-hint">
          {sbBal
            ? `SB balance available is calculated from ${displayPaise(sbBal.startingBalancePaise)} on ${formatYmdLabel(sbBal.asOfDate)} plus net savings movement (${sbBal.movementPaise >= 0 ? "+" : ""}${displayPaise(sbBal.movementPaise)}).`
            : "Set your starting savings account balance and date (for example, the 28th). All savings transactions from that date onward update your SB balance available."}
        </p>
        <div className="settings-grid-2">
          <div className="settings-field">
            <label htmlFor="settings-sb-date">Starting date</label>
            <input id="settings-sb-date" type="date" value={sbDate} disabled={hasSbData} onChange={(event) => setSbDate(event.target.value)} />
          </div>
          <div className="settings-field">
            <label htmlFor="settings-sb-amount">Starting balance (₹)</label>
            <input id="settings-sb-amount" inputMode="decimal" value={sbAmount} disabled={hasSbData} onChange={(event) => setSbAmount(event.target.value)} placeholder="e.g. 85000" />
          </div>
        </div>
        {hasSbData ? (
          <p className="settings-hint">Starting balance is locked because savings account transactions already exist. Clear savings account payments below to set a new starting balance.</p>
        ) : null}
        <div className="settings-grid-2">
          <button
            className="primary"
            disabled={hasSbData}
            onClick={async () => {
              const paise = parsePaise(sbAmount);
              if (paise == null || paise < 0) { setSbMessage("Enter a starting balance of 0 or more."); return; }
              if (!/^\d{4}-\d{2}-\d{2}$/.test(sbDate)) { setSbMessage("Pick a valid starting date."); return; }
              session.setSavingsStartingBalance(sbDate, paise);
              await session.persist();
              setSbMessage(session.lastSaveError ?? `Saved starting balance for ${formatYmdLabel(sbDate)}.`);
              refresh();
            }}
          >
            Save starting balance
          </button>
          {sbBal ? (
            <button
              className="btn-secondary"
              disabled={hasSbData}
              onClick={async () => {
                session.setSavingsStartingBalance(null, null);
                await session.persist();
                setSbAmount("");
                setSbMessage(session.lastSaveError ?? "Starting balance removed.");
                refresh();
              }}
            >
              Remove starting balance
            </button>
          ) : null}
        </div>
        <hr className="settings-divider" />
        <h3 className="settings-section-title">Statements &amp; data</h3>
        <div className="settings-grid-2">
          <button className="primary" onClick={onImport}>Import bank statement</button>
          <button
            className="btn-secondary"
            onClick={() => downloadText(`MyMoneyTracker-${yearMonthLabel(month)}.csv`, exportTransactionsCSV(session.visibleTransactions().filter((txn) => yearMonthContains(month, txn.transactionDate))), "text/csv")}
          >
            Export {yearMonthLabel(month)} CSV
          </button>
          <button
            className="btn-secondary"
            onClick={() => {
              const count = session.repository.all().filter((txn) => txn.paymentMethod !== "Credit Card" && txn.cardLast4 == null).length;
              setConfirmState({
                title: "Clear savings account payments?",
                message: `This deletes all ${count} savings account payments and clears the starting balance. Credit card payments stay.`,
                confirmLabel: "Delete payments",
                danger: true,
                requireMfa: true,
                onConfirm: async () => {
                  const removed = session.clearAccountTransactions();
                  await session.persist();
                  setSbAmount("");
                  setSbMessage(session.lastSaveError ?? `Deleted ${removed} savings account payment${removed === 1 ? "" : "s"}.`);
                  refresh();
                },
              });
            }}
          >
            Clear savings account payments
          </button>
        </div>
        {sbMessage ? <p className="settings-msg">{sbMessage}</p> : null}
      </SettingsAccordion>

      <SettingsAccordion id="cards" {...acc}>
        <h3 className="settings-section-title">Credit card data</h3>
        <p className="settings-hint">Add cards, edit limits/billing dates, and import card PDF statements from the Cards page. Use this button to wipe only credit card transactions and statement balances.</p>
        <button
          className="btn-secondary"
          onClick={() => {
            const count = session.repository.all().filter((txn) => txn.paymentMethod === "Credit Card" || txn.cardLast4 != null).length;
            setConfirmState({
              title: "Clear credit card payments?",
              message: `This deletes all ${count} credit card payments and resets imported card statement balances.`,
              confirmLabel: "Delete payments",
              danger: true,
              requireMfa: true,
              onConfirm: async () => {
                const removed = session.clearCardTransactions();
                await session.persist();
                setCardMessage(session.lastSaveError ?? `Deleted ${removed} credit card payment${removed === 1 ? "" : "s"}.`);
                refresh();
              },
            });
          }}
        >
          Clear credit card payments
        </button>
        {cardMessage ? <p className="settings-msg">{cardMessage}</p> : null}
      </SettingsAccordion>

      <SettingsAccordion id="backup" {...acc}>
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
            onClick={() => {
              if (!pending) return;
              setConfirmState({
                title: "Replace all data?",
                message: "Replace all existing MoneyTracker data with this backup? This cannot be undone.",
                confirmLabel: "Replace all data",
                danger: true,
                onConfirm: async () => {
                  try {
                    await session.restore(pending, password, true);
                    setMessage("MoneyTracker data was replaced from backup.");
                    refresh();
                  } catch (reason) {
                    setMessage(reason instanceof Error ? reason.message : "Replace failed.");
                  }
                },
              });
            }}
          >
            Replace all data
          </button>
        </div>
        {message ? <p className="settings-msg">{message}</p> : null}
      </SettingsAccordion>

      <SettingsAccordion id="security" {...acc}>
        <IdleLockSettingsCard value={idleLockMs} onChange={(value) => { window.localStorage.setItem("mmt-idle-lock-ms", String(value)); setIdleLockMs(value); window.dispatchEvent(new CustomEvent("mmt-idle-lock-change", { detail: value })); }} />
        <MfaSettingsCard />
      </SettingsAccordion>

      <SettingsAccordion id="reset" {...acc}>
        <p className="settings-hint">
          Download a full CSV or delete every payment (both Savings Account and Credit Cards). Cards, categories, budgets, and learned merchant categories stay.
        </p>
        <div className="settings-grid-2">
          <button
            className="btn-secondary"
            onClick={() => downloadText("MyMoneyTracker-all-payments.csv", exportTransactionsCSV(session.repository.all()), "text/csv")}
          >
            Download all payments (CSV)
          </button>
          <button
            className="primary danger"
            onClick={() => {
              const total = session.repository.all().length;
              setConfirmState({
                title: "Delete all payments?",
                message: `This deletes all ${total} payments and cannot be undone.`,
                confirmLabel: "Delete all",
                danger: true,
                requireMfa: true,
                onConfirm: async () => {
                  const removed = session.clearAllTransactions();
                  await session.persist();
                  setSbAmount("");
                  setResetMessage(session.lastSaveError ?? `Deleted ${removed} payment${removed === 1 ? "" : "s"}. Import your statements to start fresh.`);
                  refresh();
                },
              });
            }}
          >
            Delete all payments
          </button>
        </div>
        {resetMessage ? <p className="settings-msg">{resetMessage}</p> : null}
      </SettingsAccordion>
      </div>
      </div>
      <ConfirmDialog config={confirmState} onClose={() => setConfirmState(null)} />
    </div>
  );
}

function IdleLockSettingsCard({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const options = [{ label: "5 seconds", value: 5000 }, { label: "10 seconds", value: 10000 }, { label: "30 seconds", value: 30000 }, { label: "1 minute", value: 60000 }, { label: "5 minutes", value: 300000 }, { label: "Immediately", value: 0 }];
  return <div className="card">
    <h3 className="settings-section-title">Automatic PIN lock</h3>
    <p className="settings-hint">Lock the app after this period without activity. “Immediately” locks when the app loses focus or moves to the background.</p>
    <div className="settings-field">
      <label htmlFor="idle-lock-timeout">Lock after inactivity</label>
      <select id="idle-lock-timeout" value={String(value)} onChange={(event) => onChange(Number(event.target.value))}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  </div>;
}

function MfaSettingsCard() {
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [setup, setSetup] = useState<MfaSetupResult | null>(null);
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
              src={setup.qrDataUrl}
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

function WrapStory({ session, weekStartIso, onClose }: { session: LedgerSession; weekStartIso: string; onClose: () => void }) {
  const wrap = weeklyWrap(savingsViewTransactions(session.visibleTransactions()), weekStartIso);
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
      detail: `Averaging ${displayPaise(dailyAvg)} per day this week.`,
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
      headline: "Came in this week",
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
          <p className="story-eyebrow">Weekly Wrap · {formatIndiaDate(wrap.startIso)} – {formatIndiaDate(wrap.endIso)} · {step + 1} / {slides.length}</p>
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

type PaymentKind = "received" | "spent" | "transfer";

/** Cash-flow direction of a row: money in, money out, or a neutral own-account move. */
function paymentKind(txn: Transaction): PaymentKind {
  if (txn.transactionType === "Transfer" || txn.transactionType === "Reversal") return "transfer";
  if (txn.flags.countsAsIncome || txn.transactionType === "Income" || txn.transactionType === "Refund") return "received";
  if (txn.direction === "credit") return "received";
  if (
    txn.flags.countsAsConsumptionExpense ||
    txn.flags.countsAsInvestment ||
    txn.transactionType === "Expense" ||
    txn.transactionType === "Investment"
  ) {
    return "spent";
  }
  if (txn.direction === "debit") return "spent";
  return "transfer";
}

function paymentKindLabel(txn: Transaction, kind: PaymentKind): string {
  if (kind === "received") return "Received";
  if (kind === "spent") return "Spent";
  return txn.transactionType === "Reversal" ? "Reversal" : "Transfer";
}

function signedPaymentAmount(txn: Transaction, kind: PaymentKind): string {
  const amount = displayPaise(Math.abs(txn.amountPaise));
  if (kind === "received") return `+${amount}`;
  if (kind === "spent") return `-${amount}`;
  return amount;
}

function DayGroup({ title, rows, session, onOpen }: { title: string; rows: Transaction[]; session: LedgerSession; onOpen?: (id: string) => void }) {
  if (rows.length === 0) return null;
  const receivedTotal = rows.filter((txn) => paymentKind(txn) === "received").reduce((sum, txn) => sum + Math.abs(txn.amountPaise), 0);
  const spentTotal = rows.filter((txn) => paymentKind(txn) === "spent").reduce((sum, txn) => sum + Math.abs(txn.amountPaise), 0);
  const transferTotal = rows.filter((txn) => paymentKind(txn) === "transfer").reduce((sum, txn) => sum + Math.abs(txn.amountPaise), 0);
  return (
    <>
      <div className="dayhead">
        <span>{title}</span>
        <span>
          {rows.length} payment{rows.length === 1 ? "" : "s"}
          {receivedTotal > 0 ? <> · <span className="dayhead-received">+{displayPaise(receivedTotal)}</span></> : null}
          {spentTotal > 0 ? <> · <span className="dayhead-spent">-{displayPaise(spentTotal)}</span></> : null}
          {receivedTotal === 0 && spentTotal === 0 && transferTotal > 0 ? <> · {displayPaise(transferTotal)}</> : null}
        </span>
      </div>
      {rows.map((txn) => {
        const name = txn.categoryID ? session.state.categories.find((item) => item.id === txn.categoryID)?.name ?? txn.categoryID : txn.transactionType === "Transfer" ? txn.transferSubtype === "creditCardPayment" ? "Credit-card payment" : txn.transferSubtype === "cashWithdrawal" ? "Cash withdrawal" : "Own-account transfer" : txn.transactionType;
        const kind = paymentKind(txn);
        return (
          <button key={txn.id} className={`txn txn-kind-${kind}`} style={{ width: "100%", borderLeft: 0, borderRight: 0, borderTop: 0, color: "inherit" }} onClick={() => onOpen?.(txn.id)}>
            <span className="txn-ico-wrap">
              <span className="cat-badge" style={{ background: colorForCategory(txn.categoryID ?? txn.transactionType) }}>
                <CategoryIcon category={`${name} ${txn.categoryID ?? txn.transactionType}`} size={16} />
              </span>
              <span className={`txn-dir-badge ${kind}`} aria-hidden="true">
                {kind === "received" ? <ArrowDownLeftIcon size={9} /> : kind === "spent" ? <ArrowUpRightIcon size={9} /> : <RepeatIcon size={9} />}
              </span>
            </span>
            <div className="grow" style={{ textAlign: "left" }}>
              <strong>{txn.merchant}</strong>
              <div className="txn-meta">
                <span className={`dir-pill ${kind}`}>{paymentKindLabel(txn, kind)}</span>
                <span className="caption">{name}</span>
                {txn.paymentMethod === "Credit Card" && txn.cardLast4
                  ? <span className="method-tag card-tag"><CardIcon size={11} /> {cardLabel(session, txn.cardLast4)}</span>
                  : txn.paymentMethod ? <span className="method-tag">{txn.paymentMethod}</span> : null}
              </div>
            </div>
            <div className={`amount amount-${kind}`}>{signedPaymentAmount(txn, kind)}</div>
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
    startLabel: `${String(day).padStart(2, "0")}-${String(month).padStart(2, "0")}-${year}`,
    dueLabel: `${String(day).padStart(2, "0")}-${String(nextMonth).padStart(2, "0")}-${nextYear}`,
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

function MethodSelect({ session, id, method, cardLast4, onChange, scope = "all" }: {
  session: LedgerSession;
  scope?: "all" | "savings" | "card";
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
      {scope !== "savings" && cards.length > 0 ? (
        <optgroup label="Your credit cards">
          {cards.map((card) => <option key={card.id} value={`card:${card.last4}`}>{card.name} ··{card.last4}</option>)}
        </optgroup>
      ) : null}
      {scope !== "card" ? <optgroup label="Other methods">
        {METHODS.filter((item) => scope !== "savings" || item !== "Credit Card").map((item) => <option key={item} value={item}>{item === "Credit Card" && cards.length > 0 ? "Credit Card (other)" : item}</option>)}
      </optgroup> : null}
    </select>
  );
}

function compact(paise: number): string {
  const rupees = Math.trunc(paise / 100);
  const abs = Math.abs(rupees);
  if (abs >= 100000) {
    const lakhs = (abs / 100000).toFixed(2).replace(/\.?0+$/, "");
    return `${rupees < 0 ? "-" : ""}₹${lakhs}L`;
  }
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
