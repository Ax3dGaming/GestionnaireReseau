import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Bot,
  CheckCircle2,
  HelpCircle,
  Lock,
  RefreshCw,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import type { DiscordBotCommandInfoDTO, DiscordBotDashboardDTO } from '@gr/shared';
import { api } from '../api/client';

interface DiscordBotPanelProps {
  onToast: (message: string, kind?: 'ok' | 'ko' | 'info') => void;
}

const CATEGORY_META: Record<
  DiscordBotCommandInfoDTO['category'],
  { title: string; badge: string }
> = {
  essential: {
    title: 'Essentielles (lecture seule)',
    badge: 'bg-emerald-50 text-emerald-700',
  },
  manage: {
    title: 'Gestion & dépannage',
    badge: 'bg-blue-50 text-blue-700',
  },
  control: {
    title: 'Pilotage switch / routeur (confirmation requise)',
    badge: 'bg-amber-50 text-amber-800',
  },
};

export function DiscordBotPanel({ onToast }: DiscordBotPanelProps) {
  const [data, setData] = useState<DiscordBotDashboardDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  const [enabled, setEnabled] = useState(false);
  const [botToken, setBotToken] = useState('');
  const [guildId, setGuildId] = useState('');
  const [allowedUserIds, setAllowedUserIds] = useState('');
  const [allowedChannelId, setAllowedChannelId] = useState('');
  const [allowControlCommands, setAllowControlCommands] = useState(true);

  const applyDashboard = useCallback((dash: DiscordBotDashboardDTO, syncFields: boolean) => {
    setData(dash);
    if (syncFields) {
      setEnabled(dash.config.enabled);
      setGuildId(dash.config.guildId);
      setAllowedUserIds(dash.config.allowedUserIds);
      setAllowedChannelId(dash.config.allowedChannelId);
      setAllowControlCommands(dash.config.allowControlCommands);
    }
  }, []);

  const loadBot = useCallback(
    async (syncFields = true) => {
      setLoading(true);
      const res = await api.getDiscordBot();
      setLoading(false);
      if (res.ok && res.data) {
        applyDashboard(res.data, syncFields);
      } else {
        onToast(res.error ?? 'Impossible de charger le statut du bot Discord.', 'ko');
      }
    },
    [applyDashboard, onToast],
  );

  useEffect(() => {
    void loadBot(true);
    const timer = setInterval(() => {
      void api.getDiscordBot().then((res) => {
        if (res.ok && res.data) {
          applyDashboard(res.data, false);
        }
      });
    }, 8000);
    return () => clearInterval(timer);
  }, [applyDashboard, loadBot]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    const patch: Record<string, unknown> = {
      enabled,
      guildId: guildId.trim(),
      allowedUserIds: allowedUserIds.trim(),
      allowedChannelId: allowedChannelId.trim(),
      allowControlCommands,
    };
    if (botToken.trim()) {
      patch.botToken = botToken.trim();
    }

    const res = await api.updateDiscordBotConfig(patch);
    setSaving(false);
    if (res.ok && res.data) {
      setBotToken('');
      applyDashboard(res.data, true);
      onToast('Configuration du bot Discord enregistrée.', 'ok');
    } else {
      onToast(res.error ?? 'Enregistrement impossible.', 'ko');
    }
  }

  async function handleClearToken() {
    setSaving(true);
    const res = await api.updateDiscordBotConfig({ clearBotToken: true, enabled: false });
    setSaving(false);
    if (res.ok && res.data) {
      applyDashboard(res.data, true);
      onToast('Token du bot Discord supprimé.', 'info');
    }
  }

  async function handleReconnect() {
    setReconnecting(true);
    const res = await api.reconnectDiscordBot();
    setReconnecting(false);
    if (res.ok && res.data) {
      applyDashboard(res.data, false);
      onToast('Reconnexion et synchronisation des commandes slash lancées.', 'info');
    } else {
      onToast(res.error ?? 'Reconnexion impossible.', 'ko');
    }
  }

  const status = data?.status;
  const stateBadge =
    status?.state === 'connected'
      ? {
          bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
          dot: 'bg-emerald-500',
          label: `Connecté (${status.botTag ?? 'Bot'})`,
        }
      : status?.state === 'connecting'
        ? {
            bg: 'bg-blue-50 text-blue-700 border-blue-200',
            dot: 'bg-blue-500 animate-pulse',
            label: 'Connexion à Discord…',
          }
        : status?.state === 'error'
          ? {
              bg: 'bg-rose-50 text-rose-700 border-rose-200',
              dot: 'bg-rose-500',
              label: 'Erreur de connexion',
            }
          : {
              bg: 'bg-slate-100 text-slate-600 border-slate-200',
              dot: 'bg-slate-400',
              label: 'Désactivé',
            };

  return (
    <div className="space-y-5">
      {/* Status Banner */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-slate-900">Bot Discord interactif</h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${stateBadge.bg}`}
                >
                  <span className={`h-2 w-2 rounded-full ${stateBadge.dot}`} />
                  {stateBadge.label}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Pilote et consulte ton réseau depuis Discord avec de vraies commandes slash (<code>/status</code>, <code>/list</code>, <code>/wol</code>, <code>/poe</code>…) sans ouvrir aucun port sur ta box.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <HelpCircle className="h-3.5 w-3.5 text-indigo-600" />
              {showGuide ? 'Masquer le guide' : 'Guide création bot (2 min)'}
            </button>
            <button
              type="button"
              disabled={reconnecting || !data?.config.enabled}
              onClick={() => void handleReconnect()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${reconnecting ? 'animate-spin' : ''}`} />
              Reconnecter / Sync commandes
            </button>
          </div>
        </div>

        {status?.lastError ? (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
            {status.lastError}
          </div>
        ) : null}

        {status?.state === 'connected' ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-xs text-slate-600">
            <span>
              <strong className="text-slate-900">{status.registeredCommandsCount}</strong> commandes slash synchronisées
            </span>
            {status.lastConnectedAt ? <span>Connecté depuis {status.lastConnectedAt}</span> : null}
            {!data?.config.allowedUserIds ? (
              <span className="rounded-md bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                Pense à renseigner ton ID utilisateur Discord ci-dessous pour autoriser tes commandes
              </span>
            ) : null}
          </div>
        ) : null}

        {/* Mini step-by-step setup guide */}
        {showGuide ? (
          <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 text-xs text-slate-700">
            <p className="font-bold text-indigo-950">Créer et inviter ton bot Discord en 4 étapes :</p>
            <ol className="mt-2 list-decimal space-y-1.5 pl-4">
              <li>
                Ouvre le{' '}
                <a
                  href="https://discord.com/developers/applications"
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold text-indigo-700 underline"
                >
                  Discord Developer Portal
                </a>{' '}
                → <strong>New Application</strong> (ex. <em>Mon Réseau</em>).
              </li>
              <li>
                Dans le menu <strong>Bot</strong> → clique sur <strong>Reset Token</strong> et copie le token dans le champ ci-dessous. <em>(Aucun Privileged Intent nécessaire !)</em>
              </li>
              <li>
                Dans <strong>OAuth2 → URL Generator</strong> : coche <code>bot</code> et <code>applications.commands</code>, copie le lien généré et ouvre-le pour inviter le bot sur ton serveur privé.
              </li>
              <li>
                Sur Discord (Paramètres → Avancés → active le <strong>Mode développeur</strong>) : clic droit sur ton profil → <strong>Copier l&apos;identifiant utilisateur</strong>, et clic droit sur l&apos;icône de ton serveur → <strong>Copier l&apos;identifiant du serveur</strong> (pour que les commandes <code>/</code> apparaissent instantanément).
              </li>
            </ol>
          </div>
        ) : null}
      </div>

      {/* Config + Logs grid */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Configuration Form */}
        <form
          onSubmit={(e) => void handleSave(e)}
          className="space-y-3.5 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
        >
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Lock className="h-4 w-4 text-indigo-600" />
              Configuration &amp; Sécurité
            </h3>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              Activer le bot
            </label>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">Token du bot Discord</label>
              {data?.config.hasBotToken ? (
                <button
                  type="button"
                  onClick={() => void handleClearToken()}
                  className="text-[11px] font-semibold text-rose-600 hover:underline"
                >
                  Supprimer le token
                </button>
              ) : null}
            </div>
            <input
              type="password"
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              placeholder={
                data?.config.hasBotToken
                  ? '•••••••••• (enregistré et chiffré — laisser vide pour conserver)'
                  : 'Coller le Bot Token du Discord Developer Portal'
              }
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-700">
              ID utilisateur Discord autorisé <span className="text-rose-600">*</span>
            </label>
            <input
              type="text"
              value={allowedUserIds}
              onChange={(e) => setAllowedUserIds(e.target.value)}
              placeholder="Ex. 284759102938475648 (plusieurs possibles séparés par virgule)"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Sécurité stricte : tant que ce champ est vide, toutes les commandes sont refusées.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-slate-700">
                ID du serveur Discord <span className="font-normal text-slate-400">(recommandé)</span>
              </label>
              <input
                type="text"
                value={guildId}
                onChange={(e) => setGuildId(e.target.value)}
                placeholder="Ex. 123456789012345678"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Synchro instantanée des commandes <code>/</code> (sinon jusqu&apos;à 1 h en global).
              </p>
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">
                ID d&apos;un salon spécifique <span className="font-normal text-slate-400">(optionnel)</span>
              </label>
              <input
                type="text"
                value={allowedChannelId}
                onChange={(e) => setAllowedChannelId(e.target.value)}
                placeholder="Vide = tous les salons & MP"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={allowControlCommands}
              onChange={(e) => setAllowControlCommands(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
            />
            <span>
              <strong className="text-slate-900">Autoriser les commandes de pilotage</strong> (<code>/poe-restart</code>, <code>/dhcp-release</code>, <code>/port-toggle</code>, <code>/port-profile</code>) — toujours avec bouton de confirmation et protection des ports Trunk/Admin.
            </span>
          </label>

          <div className="flex items-center justify-between pt-1">
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Token chiffré localement (DPAPI / AES-256)
            </span>
            <button
              type="submit"
              disabled={saving || loading}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? 'Enregistrement…' : 'Enregistrer et appliquer'}
            </button>
          </div>
        </form>

        {/* Recent Discord Commands Log */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Terminal className="h-4 w-4 text-slate-600" />
              Dernières commandes reçues depuis Discord
            </h3>
            <span className="text-[11px] text-slate-400">
              {data?.recentLogs.length ?? 0} entrée(s)
            </span>
          </div>

          {!data || data.recentLogs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
              Aucune commande Discord reçue depuis le démarrage du serveur.
            </div>
          ) : (
            <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {data.recentLogs.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {entry.ok ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                      )}
                      <code className="truncate font-semibold text-slate-900">{entry.command}</code>
                      <span className="text-[11px] text-slate-500">par {entry.username}</span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-slate-600">{entry.summary}</p>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-slate-400">
                    {entry.timestamp}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Reference list of all 17 commands */}
      {data ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="mb-3 text-sm font-bold text-slate-900">
            Commandes slash disponibles ({data.commands.length})
          </h3>
          <div className="grid gap-4 md:grid-cols-3">
            {(['essential', 'manage', 'control'] as const).map((cat) => {
              const meta = CATEGORY_META[cat];
              const list = data.commands.filter((c) => c.category === cat);
              return (
                <div key={cat} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3.5">
                  <span
                    className={`inline-block rounded-lg px-2 py-0.5 text-[11px] font-bold ${meta.badge}`}
                  >
                    {meta.title}
                  </span>
                  <ul className="mt-2.5 space-y-2 text-xs">
                    {list.map((cmd) => (
                      <li key={cmd.name} className="leading-snug">
                        <code className="font-semibold text-slate-900">{cmd.usage}</code>
                        <p className="text-[11px] text-slate-500">{cmd.description}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
