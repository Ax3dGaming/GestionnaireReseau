import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Search, XCircle } from 'lucide-react';
import type { JournalEntryDTO, PaginatedResult } from '@gr/shared';
import { api, type AppStatePayload } from '../api/client';

export function JournalPage({
  state,
  onToast,
}: {
  state: AppStatePayload;
  onToast: (message: string, kind?: 'ok' | 'ko' | 'info') => void;
}) {
  const [page, setPage] = useState(1);
  const [deviceId, setDeviceId] = useState('');
  const [status, setStatus] = useState<'all' | 'ok' | 'error'>('all');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<PaginatedResult<JournalEntryDTO> | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await api.listJournal({
      page,
      pageSize: 20,
      deviceId: deviceId || undefined,
      status,
      search: search.trim() || undefined,
    });
    setLoading(false);
    if (res.ok && res.data) {
      setData(res.data);
    } else {
      onToast(res.error ?? 'Impossible de charger le journal.', 'ko');
    }
  }, [page, deviceId, status, search, onToast]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 150);
    return () => clearTimeout(timer);
  }, [load]);

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <h1 className="text-xl font-bold text-slate-900">Journal des modifications</h1>
        <p className="mt-1 text-sm text-slate-500">
          Historique complet de toutes les actions, sauvegardes, restaurations et commandes envoyées aux équipements.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Rechercher une action, commande, message…"
              className="w-full rounded-xl border border-slate-200 py-2 pr-3 pl-9 text-xs focus:border-blue-500 focus:outline-none"
            />
          </div>
          <select
            value={deviceId}
            onChange={(e) => {
              setDeviceId(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium"
          >
            <option value="">Tous les appareils</option>
            {state.devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as 'all' | 'ok' | 'error');
              setPage(1);
            }}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium"
          >
            <option value="all">Tous les statuts</option>
            <option value="ok">Réussies uniquement</option>
            <option value="error">Erreurs uniquement</option>
          </select>
        </div>
      </div>

      <div className="space-y-2.5">
        {loading && !data ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
            Chargement du journal…
          </div>
        ) : (data?.items.length ?? 0) === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
            Aucune entrée correspondante.
          </div>
        ) : (
          data!.items.map((entry) => (
            <div
              key={entry.id}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  {entry.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  )}
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{entry.title}</span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {entry.deviceName}
                      </span>
                      {entry.demo ? (
                        <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          Démo
                        </span>
                      ) : null}
                    </div>
                    {entry.message ? (
                      <p className="mt-0.5 text-xs text-slate-600">{entry.message}</p>
                    ) : null}
                  </div>
                </div>
                <span className="font-mono text-[11px] text-slate-400">{entry.createdAt}</span>
              </div>

              {entry.commands.length > 0 ? (
                <details className="mt-2.5">
                  <summary className="cursor-pointer text-[11px] font-semibold text-slate-500">
                    Commandes envoyées ({entry.commands.length})
                  </summary>
                  <pre className="mt-1.5 overflow-x-auto rounded-lg bg-slate-950 p-2.5 font-mono text-[11px] text-emerald-300">
                    {entry.commands.join('\n')}
                  </pre>
                </details>
              ) : null}
            </div>
          ))
        )}
      </div>

      {data && data.totalPages > 1 ? (
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>
            {data.total} entrée(s) · page {data.page} / {data.totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium disabled:opacity-40"
            >
              Précédent
            </button>
            <button
              type="button"
              disabled={page >= data.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium disabled:opacity-40"
            >
              Suivant
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
