import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Archive,
  BookOpen,
  FlaskConical,
  GitFork,
  HeartPulse,
  Home,
  Info,
  List,
  LogOut,
  Menu,
  Network,
  Router,
  Settings,
  TableProperties,
  X,
} from 'lucide-react';
import type { AuthStatusDTO, DeviceStatusDTO } from '@gr/shared';
import { api, registerUnauthorizedHandler, type AppStatePayload } from './api/client';
import { LoginGate } from './components/LoginGate';
import { ToastContainer, type ToastItem } from './components/ToastContainer';
import { BackupsPage } from './pages/BackupsPage';
import { DevicePage } from './pages/DevicePage';
import { DiagnosticPage } from './pages/DiagnosticPage';
import { HelpPage } from './pages/HelpPage';
import { HomePage } from './pages/HomePage';
import { IpamPage } from './pages/IpamPage';
import { JournalPage } from './pages/JournalPage';
import { MonitorPage } from './pages/MonitorPage';
import { SettingsPage } from './pages/SettingsPage';
import { SimulatorPage } from './pages/SimulatorPage';
import { TopologyPage } from './pages/TopologyPage';

export function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusDTO | null>(null);
  const [state, setState] = useState<AppStatePayload | null>(null);
  const [statuses, setStatuses] = useState<Record<string, DeviceStatusDTO>>({});
  const [checkedAt, setCheckedAt] = useState('');
  const [page, setPage] = useState<string>('accueil');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [bootError, setBootError] = useState<string | null>(null);

  const pushToast = useCallback((message: string, kind: 'ok' | 'ko' | 'info' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, kind === 'ko' ? 7000 : 4200);
  }, []);

  const refreshAuth = useCallback(async () => {
    const res = await api.authStatus();
    if (res.ok && res.data) {
      setAuthStatus(res.data);
      return res.data;
    }
    setBootError(res.error ?? 'Impossible de joindre le serveur local.');
    return null;
  }, []);

  const refreshState = useCallback(async () => {
    const res = await api.getState();
    if (res.ok && res.data) {
      setState(res.data);
      setBootError(null);
    } else if (res.code !== 'UNAUTHORIZED') {
      setBootError(res.error ?? 'Impossible de charger les données.');
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    const res = await api.getStatus();
    if (res.ok && res.data) {
      setStatuses(res.data.devices);
      setCheckedAt(res.data.checkedAt);
    }
  }, []);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
    });
  }, []);

  useEffect(() => {
    void (async () => {
      const a = await refreshAuth();
      if (a && a.authenticated) {
        await refreshState();
        void refreshStatus();
      }
    })();
  }, [refreshAuth, refreshState, refreshStatus]);

  useEffect(() => {
    if (!authStatus?.authenticated) return;
    const interval = setInterval(() => {
      void refreshStatus();
    }, 30000);
    return () => clearInterval(interval);
  }, [authStatus?.authenticated, refreshStatus]);

  function navigate(next: string) {
    setPage(next);
    setMobileNavOpen(false);
  }

  async function handleLogout() {
    await api.logout();
    await refreshAuth();
  }

  if (authStatus && authStatus.authRequired && !authStatus.authenticated) {
    return (
      <LoginGate
        onSuccess={() => {
          void (async () => {
            await refreshAuth();
            await refreshState();
            void refreshStatus();
          })();
        }}
      />
    );
  }

  if (bootError && !state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 p-6">
        <div className="max-w-md rounded-2xl bg-white p-6 text-center shadow-lg">
          <h1 className="text-lg font-bold text-slate-900">Connexion au serveur local impossible</h1>
          <p className="mt-2 text-sm text-slate-600">{bootError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Réessayer
          </button>
        </div>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Chargement du Gestionnaire Réseau V2…
      </div>
    );
  }

  const activeDevice = page.startsWith('device:')
    ? state.devices.find((d) => d.id === page.slice(7)) ?? null
    : null;

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-950 text-slate-200">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
            <Router className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold text-white">Gestionnaire</div>
            <div className="text-[11px] font-medium text-blue-400">Réseau V2</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        <button
          type="button"
          onClick={() => navigate('accueil')}
          className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
            page === 'accueil'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
          }`}
        >
          <Home className="h-4 w-4" /> Accueil
        </button>

        <button
          type="button"
          onClick={() => navigate('carte')}
          className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
            page === 'carte'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
          }`}
        >
          <GitFork className="h-4 w-4" /> Carte réseau
        </button>

        <button
          type="button"
          onClick={() => navigate('simulateur')}
          className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
            page === 'simulateur'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
          }`}
        >
          <FlaskConical className="h-4 w-4" /> Simulateur &amp; Lab
        </button>

        <div className="px-3 pt-4 pb-1 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
          Mes appareils ({state.devices.length})
        </div>
        {state.devices.map((dev) => {
          const isSwitch = state.kinds[dev.type].role === 'switch';
          const st = statuses[dev.id]?.state;
          const active = page === `device:${dev.id}`;
          return (
            <button
              key={dev.id}
              type="button"
              onClick={() => navigate(`device:${dev.id}`)}
              className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                active
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                {isSwitch ? (
                  <Network className="h-4 w-4 shrink-0" />
                ) : (
                  <Router className="h-4 w-4 shrink-0" />
                )}
                <span className="truncate">{dev.name}</span>
              </span>
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  st === 'online'
                    ? 'bg-emerald-400'
                    : st === 'offline'
                      ? 'bg-rose-400'
                      : 'bg-slate-500'
                }`}
              />
            </button>
          );
        })}

        <div className="px-3 pt-4 pb-1 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
          Outils
        </div>
        {(
          [
            ['ipam', 'Plan IP (IPAM)', TableProperties],
            ['surveillance', 'Surveillance 24/7', HeartPulse],
            ['diagnostic', 'Diagnostic complet', Activity],
            ['sauvegardes', 'Sauvegardes & Diff', Archive],
            ['journal', 'Journal', List],
            ['parametres', 'Paramètres', Settings],
            ['aide', 'Aide & guide', BookOpen],
          ] as const
        ).map(([id, label, IconComp]) => (
          <button
            key={id}
            type="button"
            onClick={() => navigate(id)}
            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
              page === id
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`}
          >
            <IconComp className="h-4 w-4" /> {label}
          </button>
        ))}
      </nav>

      <div className="border-t border-slate-800 px-4 py-3 text-[11px] text-slate-400">
        <div className="flex items-center justify-between">
          <span>v{state.version}</span>
          {checkedAt ? <span>Vérifié à {checkedAt}</span> : null}
        </div>
        {authStatus?.authRequired ? (
          <button
            type="button"
            onClick={handleLogout}
            className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <LogOut className="h-3.5 w-3.5" /> Se déconnecter
          </button>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:block">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileNavOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-64">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/50 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      ) : null}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Header */}
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="rounded-lg p-1.5 text-slate-700 hover:bg-slate-100"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="text-sm font-bold text-slate-900">Gestionnaire Réseau V2</span>
          <span className="w-8" />
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 space-y-5 p-5 sm:p-7">
          {state.settings.demoMode ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-blue-50 px-4 py-3 text-xs text-blue-900 ring-1 ring-blue-200">
              <div className="flex items-center gap-2.5">
                <Info className="h-4 w-4 shrink-0 text-blue-600" />
                <span>
                  <b>Mode démonstration actif</b> — les appareils sont simulés pour tout tester sans risque. Désactivez-le dans les Paramètres pour piloter vos vrais appareils Cisco.
                </span>
              </div>
              <button
                type="button"
                onClick={() => navigate('parametres')}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Paramètres
              </button>
            </div>
          ) : null}

          {activeDevice ? (
            <DevicePage
              device={activeDevice}
              state={state}
              onRefreshState={refreshState}
              onNavigate={navigate}
              onToast={pushToast}
            />
          ) : page === 'carte' ? (
            <TopologyPage onNavigate={navigate} onToast={pushToast} />
          ) : page === 'simulateur' ? (
            <SimulatorPage onToast={pushToast} />
          ) : page === 'ipam' ? (
            <IpamPage onToast={pushToast} />
          ) : page === 'surveillance' ? (
            <MonitorPage onToast={pushToast} />
          ) : page === 'diagnostic' ? (
            <DiagnosticPage onToast={pushToast} />
          ) : page === 'sauvegardes' ? (
            <BackupsPage state={state} onToast={pushToast} />
          ) : page === 'journal' ? (
            <JournalPage state={state} onToast={pushToast} />
          ) : page === 'parametres' ? (
            <SettingsPage
              state={state}
              authStatus={authStatus}
              onRefreshState={refreshState}
              onRefreshAuth={async () => {
                await refreshAuth();
              }}
              onToast={pushToast}
            />
          ) : page === 'aide' ? (
            <HelpPage />
          ) : (
            <HomePage
              state={state}
              statuses={statuses}
              checkedAt={checkedAt}
              onRefreshStatus={() => void refreshStatus()}
              onNavigate={navigate}
              onRunDiagnostic={() => navigate('diagnostic')}
              onToast={pushToast}
            />
          )}
        </main>
      </div>

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
