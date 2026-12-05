import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Cable, CalendarClock, ChartNoAxesCombined, LogOut } from "lucide-react";
import { api, homeLinkageSchedules, readOnlySnapshot } from "./api/client";
import { currentMonth, groupReceipts, monthRange } from "./api/normalizers";
import type { AiUsageSummary, AppSettings, Budget, Income, ReceiptSummary, RecurringExpense } from "./api/types";
import { Layout, navItems, type PageKey } from "./components/Layout";
import { Toast } from "./components/Toast";
import { detectDevicePage, devicePageLabel, type DevicePage } from "./device";
import { useAuth } from "./hooks/useAuth";
import { useMasterData } from "./hooks/useMasterData";
import { t } from "./i18n";
import { AiLibraryPage } from "./pages/AiLibraryPage";
import { AiReceiptPage } from "./pages/AiReceiptPage";
import { BudgetPage } from "./pages/BudgetPage";
import { CategoriesPage } from "./pages/CategoriesPage";
import { DashboardPage } from "./pages/DashboardPage";
import { IncomePage } from "./pages/IncomePage";
import { PlacesPage } from "./pages/PlacesPage";
import { ReceiptPage } from "./pages/ReceiptPage";
import { RecurringExpensePage } from "./pages/RecurringExpensePage";
import { ReceiptsPage } from "./pages/ReceiptsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AutoLinkagePage } from "./pages/AutoLinkagePage";
import { HomeLinkageSchedules } from "./components/HomeLinkageSchedules";
import { AccountGate } from "./components/AccountGate";
import { ModuleShell } from "./components/ModuleShell";
import { ChildcarePage } from "./pages/ChildcarePage";
import { MealPage } from "./pages/MealPage";
import { PortalPage, type PortalModule } from "./pages/PortalPage";
import { ExpenseSourcesPage } from "./pages/ExpenseSourcesPage";
import "./styles/app.css";
import "./styles/modules.css";

type ToastState = {
  message: string;
  tone: "success" | "error" | "info";
};

const defaultSettings: AppSettings = {
  budgetEnabled: false,
  autoLinkageEnabled: false,
  budgetPeriod: "month",
  darkMode: false,
  autoDark: false,
  sunrise: "06:00",
  sunset: "18:00",
  largeTextMode: false,
  colorTheme: "kakeibo",
  language: "ja"
};

export default function App() {
  const auth = useAuth();
  const [module, setModule] = useState<PortalModule | "portal" | "login">("portal");
  const [moduleToast, setModuleToast] = useState<ToastState | null>(null);
  const notifyModule = useCallback((message: string, tone: ToastState["tone"] = "info") => {
    setModuleToast({ message, tone });
    window.setTimeout(() => setModuleToast(current => current?.message === message ? null : current), 3200);
  }, []);

  if (readOnlySnapshot) {
    return <SnapshotReceiptApp auth={auth} toast={moduleToast} notify={notifyModule}
      closeToast={() => setModuleToast(null)} />;
  }
  if (module === "portal") {
    return <PortalPage session={auth.session} onOpen={setModule} onLogin={() => setModule("login")} onLogout={auth.logout} />;
  }
  if (module === "login") {
    return <>
      <header className="module-header"><button type="button" className="module-back" onClick={() => setModule("portal")}>← ポータル</button><strong>ログイン</strong></header>
      <AccountGate login={auth.login} register={auth.register} notify={notifyModule} />
      {moduleToast && <Toast message={moduleToast.message} tone={moduleToast.tone} onClose={() => setModuleToast(null)} />}
    </>;
  }
  if (module === "kitchen" || module === "childcare") {
    return <ModuleShell module={module} onPortal={() => setModule("portal")}>
      {auth.session
        ? module === "kitchen" ? <MealPage notify={notifyModule} /> : <ChildcarePage userId={auth.session.userId} notify={notifyModule} />
        : <AccountGate login={auth.login} register={auth.register} notify={notifyModule} />}
      {moduleToast && <Toast message={moduleToast.message} tone={moduleToast.tone} onClose={() => setModuleToast(null)} />}
    </ModuleShell>;
  }
  return <KakeiboApp auth={auth} onPortal={() => setModule("portal")} />;
}

// 2026-12-03 Codex: 公開スナップショットは登録・編集のない支出照会画面に限定する。
function SnapshotReceiptApp({ auth, toast, notify, closeToast }: {
  auth: ReturnType<typeof useAuth>;
  toast: ToastState | null;
  notify: (message: string, tone?: ToastState["tone"]) => void;
  closeToast: () => void;
}) {
  const master = useMasterData(auth.session?.userId || "");
  return <div className="module-shell">
    <header className="module-header">
      <div className="module-title"><ChartNoAxesCombined size={22} /><strong>家計簿</strong></div>
      <span className="module-brand">移行済み帳簿・閲覧専用</span>
      {auth.session && <button type="button" className="module-back" onClick={() => void auth.logout()}>
        <LogOut size={17} /> ログアウト
      </button>}
    </header>
    <main className="module-main">
      {auth.session
        ? <ReceiptsPage category1={master.category1} category2={master.category2} onChanged={() => {}} notify={notify} readOnly />
        : <AccountGate login={auth.login} register={auth.register} notify={notify} allowRegistration={false} />}
    </main>
    {toast && <Toast message={toast.message} tone={toast.tone} onClose={closeToast} />}
  </div>;
}

function KakeiboApp({ auth, onPortal }: { auth: ReturnType<typeof useAuth>; onPortal: () => void }) {
  const master = useMasterData(auth.session?.userId || "");
  const [devicePage, setDevicePage] = useState<DevicePage>(() => detectDevicePage());
  const [page, setPage] = useState<PageKey>(() => auth.session ? "dashboard" : "settings");
  const [month, setMonth] = useState(currentMonth());
  const [receipts, setReceipts] = useState<ReceiptSummary[]>([]);
  const [incomes, setIncomes] = useState<Income[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [recurringExpenses, setRecurringExpenses] = useState<RecurringExpense[]>([]);
  const [aiUsage, setAiUsage] = useState<AiUsageSummary | null>(null);
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [linkageView, setLinkageView] = useState<"schedules" | "services">("schedules");
  const [linkageSaving, setLinkageSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const lastSessionUser = useRef<string | null>(auth.session?.userId || null);
  const recurringCheckRunning = useRef(false);

  const title = useMemo(() => {
    const language = settings.language || "ja";
    if (!auth.session) return t(language, "login");
    if (page === "settings") return t(language, "settings");
    return navItems.find(item => item.key === page)?.label(language) || "Kakeibo";
  }, [page, auth.session, settings.language]);

  const notify = useCallback((message: string, tone: ToastState["tone"] = "info") => {
    setToast({ message, tone });
    window.setTimeout(() => setToast(current => current?.message === message ? null : current), 3200);
  }, []);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 720px), (pointer: coarse)");
    const applyDevice = () => {
      const nextDevicePage = detectDevicePage();
      setDevicePage(nextDevicePage);
      document.documentElement.dataset.devicePage = nextDevicePage;
      document.documentElement.dataset.browser = nextDevicePage === "mobile-safari" ? "safari" : "standard";
      document.documentElement.dataset.device = nextDevicePage === "desktop-landscape" ? "desktop" : "mobile";
      document.documentElement.dataset.orientation = window.innerWidth > window.innerHeight ? "landscape" : "portrait";
    };
    applyDevice();
    query.addEventListener("change", applyDevice);
    window.addEventListener("resize", applyDevice);
    window.addEventListener("orientationchange", applyDevice);
    return () => {
      query.removeEventListener("change", applyDevice);
      window.removeEventListener("resize", applyDevice);
      window.removeEventListener("orientationchange", applyDevice);
    };
  }, []);

  const applySettings = useCallback((next: AppSettings) => {
    document.documentElement.dataset.theme = resolveDarkMode(next) ? "dark" : "light";
    document.documentElement.dataset.largeText = next.largeTextMode ? "true" : "false";
    document.documentElement.dataset.color = next.colorTheme || "teal";
    document.documentElement.lang = next.language || "ja";
  }, []);

  const refreshDashboard = useCallback(async () => {
    if (!auth.session) {
      setReceipts([]);
      setIncomes([]);
      setBudgets([]);
      setRecurringExpenses([]);
      setAiUsage(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [receiptResult, incomeRows, budgetRows, usage, recurringRows] = await Promise.all([
        api.receipt.search(monthRange(month)),
        api.income.list(month),
        settings.budgetEnabled ? api.budget.list().catch(() => []) : Promise.resolve([]),
        api.ai.usage().catch(() => null),
        settings.budgetEnabled ? api.recurring.list().catch(() => []) : Promise.resolve([])
      ]);
      setReceipts(groupReceipts(receiptResult.receiptDetails || []));
      setIncomes(incomeRows || []);
      setBudgets(budgetRows || []);
      setAiUsage(usage);
      setRecurringExpenses(recurringRows || []);
    } catch (error) {
      notify((error as Error).message, "error");
    } finally {
      setLoading(false);
    }
  }, [auth.session, month, notify, settings.budgetEnabled]);

  const checkRecurringExpenses = useCallback(async () => {
    if (!auth.session || recurringCheckRunning.current) return;
    recurringCheckRunning.current = true;
    try {
      const result = await api.recurring.runDue();
      if (result.createdCount > 0) {
        notify(`定期出費を${result.createdCount}件登録しました。`, "success");
        await refreshDashboard();
      }
    } catch (error) {
      notify((error as Error).message, "error");
    } finally {
      recurringCheckRunning.current = false;
    }
  }, [auth.session, notify, refreshDashboard]);

  useEffect(() => {
    if (!auth.session && page !== "settings") {
      setPage("settings");
    }
  }, [auth.session, page]);

  useEffect(() => {
    const nextUser = auth.session?.userId || null;
    if (nextUser && nextUser !== lastSessionUser.current) {
      setPage("dashboard");
    }
    lastSessionUser.current = nextUser;
  }, [auth.session?.userId]);

  useEffect(() => {
    refreshDashboard().catch(console.error);
  }, [refreshDashboard]);

  useEffect(() => {
    checkRecurringExpenses().catch(console.error);
  }, [checkRecurringExpenses, page]);

  useEffect(() => {
    if (master.error) notify(master.error, "error");
  }, [master.error, notify]);

  useEffect(() => {
    if (page === "budget" && !settings.budgetEnabled) {
      setPage("dashboard");
    }
  }, [page, settings.budgetEnabled]);

  useEffect(() => {
    if (!auth.session) {
      setSettings(defaultSettings);
      applySettings(defaultSettings);
      return;
    }

    api.settings.get()
      .then(row => {
        const next = { ...defaultSettings, ...(row || {}) };
        setSettings(next);
        applySettings(next);
      })
      .catch(() => applySettings(defaultSettings));
  }, [auth.session?.userId, applySettings]);

  function previewSettings(next: AppSettings) {
    setSettings(next);
    applySettings(next);
  }

  async function setLinkageEnabled(enabled: boolean) {
    setLinkageSaving(true);
    try {
      // 2026-12-05 Codex: 他の設定を保持し、連携のON/OFFだけをアプリ設定に反映する。
      const current = await api.settings.get();
      const next = { ...defaultSettings, ...current, autoLinkageEnabled: enabled };
      await api.settings.save(next);
      previewSettings(next);
      notify(enabled ? "出費自動連携を有効にしました。" : "出費自動連携を停止しました。", "success");
    } catch (error) {
      notify((error as Error).message, "error");
    } finally {
      setLinkageSaving(false);
    }
  }

  function renderPage() {
    if (!auth.session) {
      return (
        <SettingsPage
          session={auth.session}
          settings={settings}
          onPreviewSettings={previewSettings}
          login={auth.login}
          register={auth.register}
          logout={auth.logout}
          updateProfile={auth.updateProfile}
          previewProfile={auth.previewProfile}
          notify={notify}
        />
      );
    }

    if (page === "dashboard") {
      return (
        <DashboardPage
          month={month}
          receipts={receipts}
          incomes={incomes}
          budgets={budgets}
          recurringExpenses={recurringExpenses}
          aiUsage={aiUsage}
          budgetEnabled={settings.budgetEnabled}
          budgetPeriod={settings.budgetPeriod}
          loading={loading}
          onMonthChange={setMonth}
          onRefresh={refreshDashboard}
        />
      );
    }
    if (page === "receipt") {
      return <ReceiptPage category1={master.category1} category2={master.category2} onSaved={refreshDashboard} notify={notify} />;
    }
    if (page === "recurring") {
      return <RecurringExpensePage category1={master.category1} category2={master.category2} onChanged={refreshDashboard} notify={notify} />;
    }
    if (page === "ai") {
      return (
        <AiReceiptPage
          category1={master.category1}
          category2={master.category2}
          onSaved={refreshDashboard}
          onOpenLibrary={() => setPage("ai-library")}
          notify={notify}
        />
      );
    }
    if (page === "ai-library") return <AiLibraryPage notify={notify} />;
    if (page === "receipts") {
      return <ReceiptsPage category1={master.category1} category2={master.category2} onChanged={refreshDashboard} notify={notify} />;
    }
    if (page === "expense-sources") return <ExpenseSourcesPage notify={notify} />;
    if (page === "income") {
      return <IncomePage salaryCategories={master.salaryCategories} onChanged={refreshDashboard} notify={notify} />;
    }
    if (page === "budget") {
      return (
        <BudgetPage
          category1={master.category1}
          category2={master.category2}
          budgetEnabled={settings.budgetEnabled}
          budgetPeriod={settings.budgetPeriod}
          recurringExpenses={recurringExpenses}
          onChanged={refreshDashboard}
          notify={notify}
        />
      );
    }
    if (page === "places") return <PlacesPage notify={notify} />;
    if (page === "categories") {
      return (
        <CategoriesPage
          category1={master.category1}
          category2={master.category2}
          salaryCategories={master.salaryCategories}
          refresh={() => master.refresh().catch(error => notify((error as Error).message, "error"))}
          notify={notify}
        />
      );
    }
    if (page === "auto-linkage") {
      const linkagePage = (
        <AutoLinkagePage
          notify={notify}
          featureEnabled={settings.autoLinkageEnabled}
          onOpenSettings={() => setPage("settings")}
        />
      );
      return homeLinkageSchedules ? (
        <div className="home-linkage">
          <div className="home-linkage-toolbar">
            <div className="segmented-control home-linkage-nav" role="group" aria-label="出費自動連携の表示">
              <button type="button" className={linkageView === "schedules" ? "is-active" : ""}
                aria-pressed={linkageView === "schedules"} onClick={() => setLinkageView("schedules")}>
                <CalendarClock size={17} />実行予定
              </button>
              <button type="button" className={linkageView === "services" ? "is-active" : ""}
                aria-pressed={linkageView === "services"} onClick={() => setLinkageView("services")}>
                <Cable size={17} />連携先
              </button>
            </div>
            <label className="linkage-switch home-linkage-master">
              <input type="checkbox" aria-label="出費自動連携の全体設定" checked={settings.autoLinkageEnabled}
                disabled={linkageSaving} onChange={event => void setLinkageEnabled(event.target.checked)} />
              <span>全体 {settings.autoLinkageEnabled ? "ON" : "OFF"}</span>
            </label>
          </div>
          <div hidden={linkageView !== "schedules"}>
            <HomeLinkageSchedules featureEnabled={settings.autoLinkageEnabled} notify={notify} />
          </div>
          <div hidden={linkageView !== "services"}>{linkagePage}</div>
        </div>
      ) : linkagePage;
    }
    return (
      <SettingsPage
        session={auth.session}
        settings={settings}
        onPreviewSettings={previewSettings}
        login={auth.login}
        register={auth.register}
        logout={auth.logout}
        updateProfile={auth.updateProfile}
        previewProfile={auth.previewProfile}
        notify={notify}
      />
    );
  }

  return (
    <DevicePageShell devicePage={devicePage}>
      <Layout
        page={auth.session ? page : "settings"}
        title={title}
        session={auth.session}
        budgetEnabled={settings.budgetEnabled}
        autoLinkageEnabled={settings.autoLinkageEnabled}
        language={settings.language || "ja"}
        onNavigate={setPage}
        onLogout={auth.logout}
        onPortal={onPortal}
      >
        {(loading || master.loading) && auth.session && (
          <div className="loading-strip" role="status" aria-live="polite">
            データを読み込んでいます...
          </div>
        )}
        {renderPage()}
      </Layout>
      {toast && <Toast message={toast.message} tone={toast.tone} onClose={() => setToast(null)} />}
    </DevicePageShell>
  );
}

function DevicePageShell({ devicePage, children }: { devicePage: DevicePage; children: ReactNode }) {
  return (
    <section className={`device-page device-page--${devicePage}`} data-device-page={devicePage}>
      <div className="device-page-badge" aria-hidden="true">
        {devicePageLabel(devicePage)}
      </div>
      {children}
    </section>
  );
}

function resolveDarkMode(settings: AppSettings) {
  if (!settings.autoDark) return settings.darkMode;
  const now = new Date();
  const current = now.getHours() * 60 + now.getMinutes();
  const sunrise = parseTime(settings.sunrise || "06:00");
  const sunset = parseTime(settings.sunset || "18:00");
  return current < sunrise || current >= sunset;
}

function parseTime(value: string) {
  const parts = value.split(":");
  const hour = Number(parts[0] || 0);
  const minute = Number(parts[1] || 0);
  return hour * 60 + minute;
}
