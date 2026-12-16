import { useState } from 'react';
import {
  Activity,
  ArrowRight,
  Monitor,
  Network,
  Plus,
  RefreshCw,
  Router,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import type { DevicePublicDTO, DeviceStatusDTO } from '@gr/shared';
import { api, type AppStatePayload } from '../api/client';

interface HomePageProps {
  state: AppStatePayload;
  statuses: Record<string, DeviceStatusDTO>;
  checkedAt: string;
  onRefreshStatus: () => void;
  onNavigate: (page: string) => void;
  onRunDiagnostic: () => void;
  onToast: (message: string, kind?: 'ok' | 'ko' | 'info') => void;
}

function StatusBadge({ status }: { status?: DeviceStatusDTO }) {
  if (!status) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
        <span className="h-2 w-2 animate-pulse rounded-full bg-slate-400" /> Vérification…
      </span>
    );
  }
  if (status.state === 'online') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
        <span className="h-2 w-2 rounded-full bg-emerald-500" /> {status.text}
      </span>
    );
  }
  if (status.state === 'unconfigured') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700 ring-1 ring-amber-200">
        <span className="h-2 w-2 rounded-full bg-amber-500" /> {status.text}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 ring-1 ring-rose-200">
      <span className="h-2 w-2 rounded-full bg-rose-500" /> {status.text}
    </span>
  );
}

export function HomePage({
  state,
  statuses,
  checkedAt,
  onRefreshStatus,
  onNavigate,
  onRunDiagnostic,
  onToast,
}: HomePageProps) {
  const [testingId, setTestingId] = useState<string | null>(null);

  async function quickTest(device: DevicePublicDTO) {
    setTestingId(device.id);
    const res = await api.connectTest(device.id);
    setTestingId(null);
    if (res.ok && res.data) {
      onToast(
        `${device.name} : connexion réussie en ${res.data.seconds} s (invite « ${res.data.prompt} »)`,
        'ok',
      );
    } else {
      onToast(`${device.name} : ${res.error ?? 'connexion impossible'}`, 'ko');
    }
  }

  const routers = state.devices.filter((d) => state.kinds[d.type].role === 'router');
  const switches = state.devices.filter((d) => state.kinds[d.type].role === 'switch');

  return (
    <div className="space-y-6">
      {/* Hero */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-slate-900 via-slate-800 to-blue-950 p-6 text-white shadow-lg">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Tableau de bord réseau</h1>
          <p className="mt-1 text-sm text-slate-300">
            Supervisez et configurez vos équipements Cisco localement sans ligne de commande.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onRefreshStatus}
            className="inline-flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2.5 text-sm font-medium text-white backdrop-blur-xs transition hover:bg-white/20"
          >
            <RefreshCw className="h-4 w-4" /> Actualiser
          </button>
          <button
            type="button"
            onClick={onRunDiagnostic}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-500 px-5 py-2.5 text-sm font-semibold text-white shadow-md transition hover:bg-blue-400"
          >
            <Activity className="h-4 w-4" /> Lancer le diagnostic complet
          </button>
        </div>
      </div>

      {/* Interactive Network Topology */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Schéma du réseau</h2>
            <p className="text-xs text-slate-500">
              Cliquez sur un équipement pour ouvrir sa façade interactive et ses réglages.
              {checkedAt ? ` · Vérifié à ${checkedAt}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('parametres')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
          >
            <Plus className="h-3.5 w-3.5" /> Gérer le parc ({state.devices.length})
          </button>
        </div>

        <div className="flex flex-col items-center justify-center gap-4 overflow-x-auto py-3 md:flex-row md:gap-0">
          {/* PC Node */}
          <div className="flex w-48 shrink-0 flex-col items-center rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Monitor className="h-6 w-6" />
            </div>
            <div className="mt-2.5 text-sm font-semibold text-slate-900">Ce PC (Windows 11)</div>
            <div className="mt-0.5 text-xs text-slate-500">Serveur local 24h/24</div>
            <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
              <ShieldCheck className="h-3 w-3" /> Actif
            </span>
          </div>

          {/* Connector */}
          <div className="hidden h-0.5 w-10 bg-slate-300 md:block" />

          {/* Switches Column */}
          {switches.length > 0 ? (
            <>
              <div className="flex flex-col gap-3">
                {switches.map((dev) => {
                  const st = statuses[dev.id];
                  const isUp = st?.state === 'online';
                  return (
                    <button
                      key={dev.id}
                      type="button"
                      onClick={() => onNavigate(`device:${dev.id}`)}
                      className={`group flex w-56 flex-col items-center rounded-2xl border p-4 text-center transition hover:-translate-y-0.5 hover:shadow-md ${
                        isUp
                          ? 'border-emerald-200 bg-emerald-50/30 hover:border-emerald-400'
                          : 'border-slate-200 bg-white hover:border-blue-400'
                      }`}
                    >
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
                        <Network className="h-6 w-6" />
                      </div>
                      <div className="mt-2.5 text-sm font-semibold text-slate-900">{dev.name}</div>
                      <div className="mt-0.5 font-mono text-xs text-slate-500">
                        {dev.method === 'serial'
                          ? dev.comPort || 'Câble console'
                          : dev.host || 'Sans IP'}
                      </div>
                      <div className="mt-2">
                        <StatusBadge status={st} />
                      </div>
                    </button>
                  );
                })}
              </div>
              {routers.length > 0 ? (
                <div className="hidden h-0.5 w-10 bg-slate-300 md:block" />
              ) : null}
            </>
          ) : null}

          {/* Routers Column */}
          {routers.length > 0 ? (
            <div className="flex flex-col gap-3">
              {routers.map((dev) => {
                const st = statuses[dev.id];
                const isUp = st?.state === 'online';
                return (
                  <button
                    key={dev.id}
                    type="button"
                    onClick={() => onNavigate(`device:${dev.id}`)}
                    className={`group flex w-56 flex-col items-center rounded-2xl border p-4 text-center transition hover:-translate-y-0.5 hover:shadow-md ${
                      isUp
                        ? 'border-emerald-200 bg-emerald-50/30 hover:border-emerald-400'
                        : 'border-slate-200 bg-white hover:border-blue-400'
                    }`}
                  >
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
                      <Router className="h-6 w-6" />
                    </div>
                    <div className="mt-2.5 text-sm font-semibold text-slate-900">{dev.name}</div>
                    <div className="mt-0.5 font-mono text-xs text-slate-500">
                      {dev.method === 'serial'
                        ? dev.comPort || 'Câble console'
                        : dev.host || 'Sans IP'}
                    </div>
                    <div className="mt-2">
                      <StatusBadge status={st} />
                    </div>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>

      {/* Fleet Cards */}
      <div className="grid gap-4 md:grid-cols-2">
        {state.devices.map((dev) => {
          const kindMeta = state.kinds[dev.type];
          const isSwitch = kindMeta.role === 'switch';
          const st = statuses[dev.id];
          const hasUnsaved = state.unsaved[dev.id];
          return (
            <div
              key={dev.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-slate-300"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className={`flex h-11 w-11 items-center justify-center rounded-xl text-white ${
                        isSwitch ? 'bg-indigo-600' : 'bg-blue-600'
                      }`}
                    >
                      {isSwitch ? <Network className="h-5 w-5" /> : <Router className="h-5 w-5" />}
                    </div>
                    <div>
                      <h3 className="font-semibold text-slate-900">{dev.name}</h3>
                      <p className="text-xs text-slate-500">{kindMeta.label}</p>
                    </div>
                  </div>
                  <StatusBadge status={st} />
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs">
                  <div>
                    <span className="text-slate-500">Connexion</span>
                    <div className="mt-0.5 font-semibold text-slate-800 uppercase">
                      {dev.method === 'serial' ? `Console (${dev.comPort || '—'})` : `${dev.method} :${dev.port}`}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">Adresse IP</span>
                    <div className="mt-0.5 font-mono font-semibold text-slate-800">
                      {dev.host || '—'}
                    </div>
                  </div>
                </div>

                {hasUnsaved ? (
                  <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
                    Modifications non enregistrées en mémoire permanente.
                  </div>
                ) : null}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3.5">
                <button
                  type="button"
                  disabled={testingId === dev.id}
                  onClick={() => quickTest(dev)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <Wifi className="h-3.5 w-3.5" />
                  {testingId === dev.id ? 'Test en cours…' : 'Tester la connexion'}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate(`device:${dev.id}`)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-700"
                >
                  Ouvrir <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
