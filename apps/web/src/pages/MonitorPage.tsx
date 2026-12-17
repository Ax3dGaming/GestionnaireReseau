import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  Bot,
  CheckCircle2,
  Download,
  HeartPulse,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { MonitorDashboardDTO, MonitorTargetKind } from '@gr/shared';
import { api } from '../api/client';
import { DiscordBotPanel } from '../components/DiscordBotPanel';

interface MonitorPageProps {
  onToast: (message: string, kind?: 'ok' | 'ko' | 'info') => void;
}

const KIND_LABELS: Record<MonitorTargetKind, string> = {
  cisco: 'Cisco',
  server: 'Serveur',
  nas: 'NAS',
  printer: 'Imprimante / 3D',
  internet: 'Internet',
  other: 'Autre',
};

export function MonitorPage({ onToast }: MonitorPageProps) {
  const [activeTab, setActiveTab] = useState<'monitor' | 'discord_bot'>('monitor');
  const [data, setData] = useState<MonitorDashboardDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [importing, setImporting] = useState(false);

  // Add target form
  const [newName, setNewName] = useState('');
  const [newHost, setNewHost] = useState('');
  const [newKind, setNewKind] = useState<MonitorTargetKind>('server');
  const [adding, setAdding] = useState(false);

  // Alerts config form
  const [enabled, setEnabled] = useState(true);
  const [intervalSeconds, setIntervalSeconds] = useState(60);
  const [discordWebhook, setDiscordWebhook] = useState('');
  const [telegramToken, setTelegramToken] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [notifyOnDown, setNotifyOnDown] = useState(true);
  const [notifyOnRecovery, setNotifyOnRecovery] = useState(true);
  const [savingCfg, setSavingCfg] = useState(false);
  const [testingAlert, setTestingAlert] = useState(false);

  const applyDashboard = useCallback((dash: MonitorDashboardDTO) => {
    setData(dash);
    setEnabled(dash.config.enabled);
    setIntervalSeconds(dash.config.intervalSeconds);
    setTelegramChatId(dash.config.telegramChatId);
    setNotifyOnDown(dash.config.notifyOnDown);
    setNotifyOnRecovery(dash.config.notifyOnRecovery);
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    const res = await api.getMonitor();
    setLoading(false);
    if (res.ok && res.data) {
      applyDashboard(res.data);
    } else {
      onToast(res.error ?? 'Impossible de charger la surveillance.', 'ko');
    }
  }, [applyDashboard, onToast]);

  useEffect(() => {
    void loadDashboard();
    const timer = setInterval(() => {
      void api.getMonitor().then((res) => {
        if (res.ok && res.data) setData(res.data);
      });
    }, 15000);
    return () => clearInterval(timer);
  }, [loadDashboard]);

  async function handleCheckNow() {
    setChecking(true);
    const res = await api.runMonitorCheckNow();
    setChecking(false);
    if (res.ok && res.data) {
      applyDashboard(res.data);
      onToast('Vérification complète terminée.', 'ok');
    } else {
      onToast(res.error ?? 'Erreur lors de la vérification.', 'ko');
    }
  }

  async function handleImportFromTopology() {
    setImporting(true);
    const topoRes = await api.getTopology(true);
    if (!topoRes.ok || !topoRes.data) {
      setImporting(false);
      onToast(topoRes.error ?? 'Impossible de lire la Carte réseau.', 'ko');
      return;
    }

    const existingHosts = new Set((data?.targets ?? []).map((t) => t.host));
    let addedCount = 0;

    for (const node of topoRes.data.nodes) {
      for (const port of node.ports) {
        for (const ep of port.endpoints) {
          if (!ep.ip || ep.linkedDeviceId || existingHosts.has(ep.ip)) continue;
          // Skip generic WAN neighbors on box subnet unless user renamed them
          if (ep.source === 'arp' && !ep.customLabel) continue;
          const kind: MonitorTargetKind =
            ep.icon === 'printer'
              ? 'printer'
              : /nas|truenas|synology/i.test(ep.displayName)
                ? 'nas'
                : ep.icon === 'server'
                  ? 'server'
                  : 'other';
          const res = await api.addMonitorTarget({
            name: ep.displayName,
            host: ep.ip,
            kind,
            enabled: true,
          });
          if (res.ok) {
            existingHosts.add(ep.ip);
            addedCount += 1;
          }
        }
      }
    }

    setImporting(false);
    if (addedCount > 0) {
      onToast(`${addedCount} appareil(s) importé(s) depuis la Carte réseau.`, 'ok');
      void handleCheckNow();
    } else {
      onToast('Aucun nouvel appareil nommé à importer depuis la Carte réseau.', 'info');
    }
  }

  async function handleAddTarget(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim() || !newHost.trim()) return;
    setAdding(true);
    const res = await api.addMonitorTarget({
      name: newName.trim(),
      host: newHost.trim(),
      kind: newKind,
      enabled: true,
    });
    setAdding(false);
    if (res.ok) {
      setNewName('');
      setNewHost('');
      onToast('Cible ajoutée à la surveillance 24/7.', 'ok');
      void handleCheckNow();
    } else {
      onToast(res.error ?? "Impossible d'ajouter cette cible.", 'ko');
    }
  }

  async function handleDeleteTarget(id: string) {
    const res = await api.deleteMonitorTarget(id);
    if (res.ok) {
      onToast('Cible retirée de la surveillance.', 'info');
      void loadDashboard();
    } else {
      onToast(res.error ?? 'Suppression impossible.', 'ko');
    }
  }

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    setSavingCfg(true);
    const patch: Record<string, unknown> = {
      enabled,
      intervalSeconds,
      telegramChatId: telegramChatId.trim(),
      notifyOnDown,
      notifyOnRecovery,
    };
    if (discordWebhook.trim()) patch.discordWebhookUrl = discordWebhook.trim();
    if (telegramToken.trim()) patch.telegramBotToken = telegramToken.trim();

    const res = await api.updateMonitorConfig(patch);
    setSavingCfg(false);
    if (res.ok) {
      setDiscordWebhook('');
      setTelegramToken('');
      onToast('Paramètres de surveillance et alertes enregistrés.', 'ok');
      void loadDashboard();
    } else {
      onToast(res.error ?? 'Enregistrement impossible.', 'ko');
    }
  }

  async function handleTestAlert() {
    setTestingAlert(true);
    const res = await api.sendMonitorTestAlert();
    setTestingAlert(false);
    if (res.ok && res.data) {
      onToast(res.data.message, res.data.sent ? 'ok' : 'info');
    } else {
      onToast(res.error ?? "Échec de l'envoi de test.", 'ko');
    }
  }

  const upCount = (data?.targets ?? []).filter((t) => t.status === 'up').length;
  const downCount = (data?.targets ?? []).filter((t) => t.status === 'down').length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
              <HeartPulse className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">
                Surveillance 24/7, Alertes &amp; Bot Discord
              </h1>
              <p className="mt-0.5 text-xs text-slate-500">
                Vérification continue de tes équipements Cisco, serveurs et d&apos;Internet, alertes automatiques et pilotage interactif via Bot Discord.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={importing}
              onClick={() => void handleImportFromTopology()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {importing ? 'Import…' : 'Importer depuis la Carte'}
            </button>
            <button
              type="button"
              disabled={checking}
              onClick={() => void handleCheckNow()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
              {checking ? 'Ping en cours…' : 'Vérifier maintenant'}
            </button>
          </div>
        </div>

        {data ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
            <span className="rounded-lg bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700">
              {upCount} en ligne
            </span>
            <span
              className={`rounded-lg px-2.5 py-1 font-semibold ${
                downCount > 0 ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-500'
              }`}
            >
              {downCount} hors ligne
            </span>
            <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-slate-600">
              Intervalle : toutes les {data.config.intervalSeconds} s
            </span>
            {data.config.hasDiscordWebhook ? (
              <span className="rounded-lg bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-700">
                Discord actif
              </span>
            ) : null}
            {data.config.hasTelegramToken && data.config.telegramChatId ? (
              <span className="rounded-lg bg-sky-50 px-2.5 py-1 font-semibold text-sky-700">
                Telegram actif
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Section tabs */}
      <div className="inline-flex rounded-2xl border border-slate-200 bg-white p-1 shadow-xs">
        <button
          type="button"
          onClick={() => setActiveTab('monitor')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition ${
            activeTab === 'monitor'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          <HeartPulse className="h-3.5 w-3.5" />
          Surveillance &amp; Alertes
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('discord_bot')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition ${
            activeTab === 'discord_bot'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Bot className="h-3.5 w-3.5" />
          Bot Discord interactif
        </button>
      </div>

      {activeTab === 'discord_bot' ? (
        <DiscordBotPanel onToast={onToast} />
      ) : (
        <>
      {/* Monitored Targets Grid */}
      {loading && !data ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
          Chargement des sondes…
        </div>
      ) : data ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {data.targets.map((t) => (
            <div
              key={t.id}
              className={`rounded-2xl border bg-white p-4 shadow-xs transition ${
                t.status === 'down'
                  ? 'border-rose-300 bg-rose-50/30'
                  : 'border-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {t.status === 'up' ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                    ) : t.status === 'down' ? (
                      <XCircle className="h-4 w-4 shrink-0 text-rose-600" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 shrink-0 text-slate-400" />
                    )}
                    <span className="truncate text-sm font-bold text-slate-900">{t.name}</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                    <span className="font-mono">{t.host}</span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium">
                      {KIND_LABELS[t.kind]}
                    </span>
                  </div>
                </div>
                {!t.managedDeviceId ? (
                  <button
                    type="button"
                    onClick={() => void handleDeleteTarget(t.id)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    title="Retirer cette cible"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>

              {/* 30-check visual sparkline */}
              <div className="mt-3 flex h-6 items-end gap-[3px]">
                {t.history.length === 0 ? (
                  <span className="text-[11px] text-slate-400 italic">En attente du premier ping…</span>
                ) : (
                  t.history.map((pt, idx) => (
                    <span
                      key={`${pt.checkedAt}-${idx}`}
                      title={`${pt.checkedAt} · ${pt.ok ? `OK (${pt.latencyMs ?? '<1'} ms)` : 'Hors ligne'}`}
                      className={`flex-1 rounded-xs ${
                        pt.ok ? 'bg-emerald-500' : 'bg-rose-500'
                      }`}
                      style={{
                        height: pt.ok
                          ? `${Math.min(100, Math.max(35, 35 + (pt.latencyMs ?? 1) * 2))}%`
                          : '100%',
                      }}
                    />
                  ))
                )}
              </div>

              <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                <span>
                  Disponibilité 24h :{' '}
                  <b className="text-slate-800">
                    {t.uptimePercent24h !== null ? `${t.uptimePercent24h}%` : '—'}
                  </b>
                </span>
                <span className="font-mono">
                  {t.status === 'up'
                    ? `${t.latencyMs ?? '<1'} ms`
                    : t.status === 'down'
                      ? 'Hors ligne'
                      : '—'}
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Bottom 2 columns: Add Target + Alerts Config & Incident History */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Left: Add Target + Discord/Telegram Alerts */}
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Plus className="h-4 w-4 text-blue-600" /> Ajouter un équipement à surveiller
            </h2>
            <form onSubmit={handleAddTarget} className="mt-3 grid gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="ex. Proxmox, TrueNAS, Imprimante 3D…"
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-blue-500 focus:outline-none"
              />
              <input
                type="text"
                required
                value={newHost}
                onChange={(e) => setNewHost(e.target.value)}
                placeholder="ex. 192.168.10.5 ou 192.168.10.10"
                className="rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
              />
              <select
                value={newKind}
                onChange={(e) => setNewKind(e.target.value as MonitorTargetKind)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium"
              >
                <option value="server">Serveur (Proxmox…)</option>
                <option value="nas">NAS (TrueNAS…)</option>
                <option value="printer">Imprimante / Imprimante 3D</option>
                <option value="internet">Internet / DNS</option>
                <option value="other">Autre équipement</option>
              </select>
              <button
                type="submit"
                disabled={adding}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {adding ? 'Ajout…' : 'Ajouter à la surveillance'}
              </button>
            </form>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Bell className="h-4 w-4 text-amber-500" /> Alertes Discord &amp; Telegram
              </h2>
              <button
                type="button"
                disabled={testingAlert}
                onClick={() => void handleTestAlert()}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" /> {testingAlert ? 'Envoi…' : "Tester l'alerte"}
              </button>
            </div>

            <form onSubmit={handleSaveConfig} className="mt-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  Activer la surveillance automatique 24/7
                </label>
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500">Toutes les</span>
                  <select
                    value={intervalSeconds}
                    onChange={(e) => setIntervalSeconds(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-semibold"
                  >
                    <option value={30}>30 s</option>
                    <option value={60}>1 min</option>
                    <option value={120}>2 min</option>
                    <option value={300}>5 min</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700">
                  Webhook Discord (chiffré DPAPI)
                  {data?.config.hasDiscordWebhook ? (
                    <span className="ml-2 text-emerald-600">· enregistré</span>
                  ) : null}
                </label>
                <input
                  type="password"
                  value={discordWebhook}
                  onChange={(e) => setDiscordWebhook(e.target.value)}
                  placeholder={
                    data?.config.hasDiscordWebhook
                      ? '•••••••• (laisser vide pour conserver)'
                      : 'https://discord.com/api/webhooks/...'
                  }
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <label className="block font-semibold text-slate-700">
                    Token Bot Telegram (facultatif)
                    {data?.config.hasTelegramToken ? (
                      <span className="ml-1 text-emerald-600">· ok</span>
                    ) : null}
                  </label>
                  <input
                    type="password"
                    value={telegramToken}
                    onChange={(e) => setTelegramToken(e.target.value)}
                    placeholder={data?.config.hasTelegramToken ? '••••••••' : '123456:ABC-DEF…'}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Chat ID Telegram</label>
                  <input
                    type="text"
                    value={telegramChatId}
                    onChange={(e) => setTelegramChatId(e.target.value)}
                    placeholder="ex. 123456789"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-4 pt-1">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700">
                  <input
                    type="checkbox"
                    checked={notifyOnDown}
                    onChange={(e) => setNotifyOnDown(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                  />
                  Alerter en cas de panne
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700">
                  <input
                    type="checkbox"
                    checked={notifyOnRecovery}
                    onChange={(e) => setNotifyOnRecovery(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                  />
                  Alerter au rétablissement
                </label>
              </div>

              <button
                type="submit"
                disabled={savingCfg}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {savingCfg ? 'Enregistrement…' : 'Enregistrer les alertes'}
              </button>
            </form>
          </div>
        </div>

        {/* Right: Recent Incidents Timeline */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-base font-bold text-slate-900">Historique des incidents</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Pannes détectées (après 2 échecs consécutifs pour éviter les faux positifs) et rétablissements.
          </p>

          <div className="mt-4 space-y-2.5">
            {(data?.recentEvents.length ?? 0) === 0 ? (
              <div className="rounded-xl bg-slate-50 p-6 text-center text-xs text-slate-500">
                Aucun incident enregistré pour le moment — tout roule !
              </div>
            ) : (
              data!.recentEvents.map((ev) => (
                <div
                  key={ev.id}
                  className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${
                    ev.status === 'down'
                      ? 'border-rose-200 bg-rose-50/70 text-rose-900'
                      : 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                  }`}
                >
                  {ev.status === 'down' ? (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold">{ev.targetName}</span>
                      <span className="font-mono text-[10px] opacity-70">{ev.createdAt}</span>
                    </div>
                    <p className="mt-0.5 opacity-90">{ev.message}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
}
