import { useState, useEffect } from 'react';
import { useAuth } from './hooks/useAuth';
import { useDatabase } from './hooks/useDatabase';
import { useTheme } from './hooks/useTheme';
import { useI18n } from './i18n/I18nContext';
import { AuthView } from './components/AuthView';
import { BottomNav } from './components/BottomNav';
import { CarTab } from './components/CarTab';
import { ChargingTab } from './components/ChargingTab';
import { CalculatorTab } from './components/CalculatorTab';
import { StatisticsTab } from './components/StatisticsTab';
import type { TabId } from './types';
import { TAB_ORDER } from './types';
import { Zap, Loader2, Sun, Moon, Languages, LogOut } from 'lucide-react';

function getTabFromPath(): TabId {
  const pathname = window.location.pathname;
  // Extract tab name from path (e.g., '/car' -> 'car', '/charging' -> 'charging')
  const segments = pathname.split('/').filter(Boolean);
  const tab = segments[0] || 'charging';
  return TAB_ORDER.includes(tab as TabId) ? (tab as TabId) : 'charging';
}

function App() {
  const [activeTab, setActiveTab] = useState<TabId>(getTabFromPath);
  const auth = useAuth();
  const dataEnabled = !auth.loading && (!auth.status.authEnabled || auth.status.authenticated);
  const {
    ready,
    carData,
    sessions,
    deals,
    saveCar,
    addSession,
    updateSession,
    deleteSession,
    addDeal,
    updateDeal,
    deleteDeal,
  } = useDatabase(dataEnabled);
  const { theme, toggleTheme } = useTheme();
  const { t, locale, setLocale } = useI18n();

  // Sync activeTab with URL path only when authenticated / auth disabled
  // so unauthenticated URLs are preserved for returnTo across login redirects
  useEffect(() => {
    if (!dataEnabled) return;
    const newPath = `/${activeTab}`;
    if (window.location.pathname !== newPath) {
      window.history.pushState(null, '', newPath);
    }
  }, [activeTab, dataEnabled]);

  // Sync URL path changes (browser back/forward) with activeTab
  useEffect(() => {
    const handlePopState = () => {
      const tab = getTabFromPath();
      setActiveTab(tab);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  if (auth.loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[100dvh] gap-3 text-[var(--color-text-muted)]">
        <Loader2 size={32} className="animate-spin text-[var(--color-primary)]" />
        <p className="text-sm font-medium">{t.loadingAuth}</p>
      </div>
    );
  }

  if (auth.status.authEnabled && !auth.status.authenticated) {
    return (
      <AuthView
        status={auth.status}
        authError={auth.authError}
        submitting={auth.submitting}
        redirectingToOidc={auth.redirectingToOidc}
        onLogin={auth.login}
        onSetup={auth.setup}
        onOidcLogin={auth.startOidcLogin}
        onClearError={auth.clearAuthError}
      />
    );
  }

  if (!ready) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[100dvh] gap-3 text-[var(--color-text-muted)]">
        <Loader2 size={32} className="animate-spin text-[var(--color-primary)]" />
        <p className="text-sm font-medium">{t.loadingDatabase}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-[100dvh] max-w-lg mx-auto w-full">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-[var(--color-header-bg)] backdrop-blur-sm border-b border-[var(--color-border)] px-4 py-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 shrink-0 rounded-lg bg-[var(--color-primary)] flex items-center justify-center">
              <Zap size={18} className="text-white" />
            </div>
            <div className="flex flex-col">
              <h1 className="text-lg font-bold leading-tight text-[var(--color-text)]">{t.appName}</h1>
              <span
                className="text-[11px] font-medium leading-tight text-[var(--color-text-muted)]"
                title={`${t.version} ${__APP_VERSION__}`}
                aria-label={`${t.version} ${__APP_VERSION__}`}
              >
                {__APP_VERSION__}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setLocale(locale === 'de' ? 'en' : 'de')}
              className="p-2 rounded-xl text-[var(--color-text-muted)] hover:bg-[var(--color-highlight-muted)] active:scale-90 transition-all flex items-center gap-1"
              aria-label="Switch language"
            >
              <Languages size={18} />
              <span className="text-xs font-bold uppercase">{locale}</span>
            </button>
            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl text-[var(--color-text-muted)] hover:bg-[var(--color-highlight-muted)] active:scale-90 transition-all"
              aria-label={theme === 'dark' ? t.lightMode : t.darkMode}
            >
              {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
            </button>
            {auth.status.authEnabled && (
              <button
                onClick={() => void auth.logout()}
                disabled={auth.submitting}
                className="p-2 rounded-xl text-[var(--color-text-muted)] hover:bg-[var(--color-highlight-muted)] active:scale-90 transition-all disabled:opacity-60"
                aria-label={auth.status.user ? `${t.logout} (${auth.status.user.displayName})` : t.logout}
                title={auth.status.user ? `${t.logout} (${auth.status.user.displayName})` : t.logout}
              >
                <LogOut size={19} />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Content */}
      <main className="flex-1 pb-[calc(6rem+env(safe-area-inset-bottom))]">
        {activeTab === 'car' && (
          <CarTab
            carData={carData}
            deals={deals}
            onSave={saveCar}
            onAddDeal={addDeal}
            onUpdateDeal={updateDeal}
            onDeleteDeal={deleteDeal}
          />
        )}
        {activeTab === 'charging' && (
          <ChargingTab
            sessions={sessions}
            deals={deals}
            onAddSession={addSession}
            onUpdateSession={updateSession}
            onDeleteSession={deleteSession}
          />
        )}
        {activeTab === 'calculator' && <CalculatorTab carData={carData} />}
        {activeTab === 'statistics' && <StatisticsTab sessions={sessions} />}
      </main>

      {/* Bottom Navigation */}
      <BottomNav activeTab={activeTab} onTabChange={setActiveTab} />
    </div>
  );
}

export default App;
