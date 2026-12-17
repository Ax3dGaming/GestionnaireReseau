import { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  ExternalLink,
  Layers,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import type { IpamPlanDTO } from '@gr/shared';
import { api } from '../api/client';

interface IpamPageProps {
  onToast: (message: string, kind?: 'ok' | 'ko' | 'info') => void;
}

export function IpamPage({ onToast }: IpamPageProps) {
  const [plan, setPlan] = useState<IpamPlanDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const loadPlan = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await api.getIpam();
    setLoading(false);
    if (res.ok && res.data) {
      setPlan(res.data);
    } else {
      setError(res.error ?? "Impossible de construire le plan d'adressage IP.");
    }
  }, []);

  useEffect(() => {
    void loadPlan();
  }, [loadPlan]);

  function copyIp(ip: string) {
    void navigator.clipboard.writeText(ip);
    onToast(`Adresse ${ip} copiée dans le presse-papiers.`, 'ok');
  }

  const q = search.trim().toLowerCase();

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Plan d&apos;adressage IP (IPAM)</h1>
            <p className="mt-1 text-sm text-slate-500">
              Vue par VLAN de toutes les IP occupées, plages réservées/DHCP et suggestion automatique de la prochaine IP fixe libre.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadPlan()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Analyse…' : 'Actualiser'}
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrer par IP, nom, MAC, port ou VLAN…"
              className="w-full rounded-xl border border-slate-200 py-2 pr-3 pl-9 text-xs focus:border-blue-500 focus:outline-none"
            />
          </div>
          {plan ? (
            <span className="text-xs text-slate-500">
              {plan.subnets.length} réseau(x) · mis à jour à {plan.generatedAt}
            </span>
          ) : null}
        </div>
      </div>

      {loading && !plan ? (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white p-12 text-sm text-slate-500">
          <RefreshCw className="h-5 w-5 animate-spin text-blue-600" />
          Construction du plan IP depuis le routeur et la carte réseau…
        </div>
      ) : null}

      {error && !plan ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
          {error}
        </div>
      ) : null}

      {plan ? (
        <div className="space-y-5">
          {plan.subnets.map((sub) => {
            const filtered = sub.entries.filter((e) => {
              if (!q) return true;
              return `${e.ip} ${e.name} ${e.mac ?? ''} ${e.port ?? ''} vlan ${sub.vlanId ?? ''} ${sub.name}`
                .toLowerCase()
                .includes(q);
            });
            if (q && filtered.length === 0) return null;

            return (
              <div
                key={`${sub.cidr}-${sub.vlanId ?? 'none'}`}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                      <Layers className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-bold text-slate-900">{sub.name}</h2>
                        {sub.vlanId ? (
                          <span className="rounded-md bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700">
                            VLAN {sub.vlanId}
                          </span>
                        ) : null}
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700">
                          {sub.cidr}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                            sub.dhcpEnabled
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {sub.dhcpEnabled ? 'DHCP actif' : 'Statique uniquement'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        Passerelle : <span className="font-mono">{sub.gatewayIp}</span> ({sub.interfaceName})
                        {sub.excludedRanges.length > 0 ? (
                          <>
                            {' '}· Zone IP fixes réservée :{' '}
                            <span className="font-mono">
                              {sub.excludedRanges.map((r) => `${r.from}–${r.to}`).join(', ')}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {sub.nextSuggestedStaticIp ? (
                    <button
                      type="button"
                      onClick={() => copyIp(sub.nextSuggestedStaticIp!)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100"
                      title="Cliquer pour copier cette IP fixe disponible"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Prochaine IP fixe libre :{' '}
                      <span className="font-mono font-bold">{sub.nextSuggestedStaticIp}</span>
                      <Copy className="h-3 w-3 opacity-70" />
                    </button>
                  ) : null}
                </div>

                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                        <th className="py-2 pr-3">Adresse IP</th>
                        <th className="py-2 pr-3">Appareil</th>
                        <th className="py-2 pr-3">Port</th>
                        <th className="py-2 pr-3">Adresse MAC</th>
                        <th className="py-2 pr-3">Type</th>
                        <th className="py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filtered.map((entry) => (
                        <tr key={entry.ip} className="hover:bg-slate-50/70">
                          <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900">
                            {entry.ip}
                          </td>
                          <td className="py-2.5 pr-3 font-medium text-slate-800">{entry.name}</td>
                          <td className="py-2.5 pr-3 font-mono text-slate-500">
                            {entry.port ?? '—'}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-500">
                            {entry.mac ? entry.mac.toUpperCase() : '—'}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                entry.kind === 'gateway'
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : entry.kind === 'managed'
                                    ? 'bg-blue-50 text-blue-700'
                                    : entry.kind === 'static'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {entry.kind === 'gateway'
                                ? 'Passerelle'
                                : entry.kind === 'managed'
                                  ? 'Cisco'
                                  : entry.kind === 'static'
                                    ? 'Fixe'
                                    : 'DHCP'}
                            </span>
                          </td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {entry.panelUrl ? (
                                <button
                                  type="button"
                                  onClick={() => window.open(entry.panelUrl!, '_blank', 'noopener,noreferrer')}
                                  className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                                >
                                  <ExternalLink className="h-3 w-3" /> Panel
                                </button>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => copyIp(entry.ip)}
                                className="rounded-lg border border-slate-200 p-1 text-slate-500 hover:bg-slate-100"
                                title="Copier l'IP"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
