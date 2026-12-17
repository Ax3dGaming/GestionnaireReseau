import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  Check,
  Copy,
  Eye,
  Layers,
  Network,
  Play,
  Plug,
  Power,
  RefreshCw,
  Router,
  Save,
  Search,
  Sliders,
  Terminal as TerminalIcon,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  ActionDefinitionPublic,
  CdpNeighborDTO,
  DeviceDhcpInfoDTO,
  DeviceOverviewDTO,
  DevicePoeSummaryDTO,
  DevicePublicDTO,
  InterfaceInfoDTO,
  PingResultDTO,
  TracerouteResultDTO,
} from '@gr/shared';
import { api, type ActionRunResult, type AppStatePayload } from '../api/client';
import { ChassisPanel } from '../components/ChassisPanel';
import { Modal } from '../components/Modal';

type DeviceTab = 'ports' | 'actions' | 'tests' | 'terminal';

interface DevicePageProps {
  device: DevicePublicDTO;
  state: AppStatePayload;
  onRefreshState: () => Promise<void>;
  onNavigate: (page: string) => void;
  onToast: (message: string, kind?: 'ok' | 'ko' | 'info') => void;
}

interface TerminalEntry {
  id: number;
  prompt: string;
  command: string;
  output: string;
  error?: boolean;
}

export function DevicePage({
  device,
  state,
  onRefreshState,
  onNavigate,
  onToast,
}: DevicePageProps) {
  const [tab, setTab] = useState<DeviceTab>('ports');
  const [overview, setOverview] = useState<DeviceOverviewDTO | null>(null);
  const [loadingOv, setLoadingOv] = useState(false);
  const [ovError, setOvError] = useState<string | null>(null);
  const [portSearch, setPortSearch] = useState('');

  // Port modal
  const [selectedPort, setSelectedPort] = useState<InterfaceInfoDTO | null>(null);
  const [portDescInput, setPortDescInput] = useState('');

  // Action form modal
  const [activeAction, setActiveAction] = useState<ActionDefinitionPublic | null>(null);
  const [actionValues, setActionValues] = useState<Record<string, unknown>>({});
  const [actionPreview, setActionPreview] = useState<{ commands: string[]; warning?: string } | null>(null);
  const [actionRunning, setActionRunning] = useState(false);
  const [actionResult, setActionResult] = useState<ActionRunResult | null>(null);

  // Reload modal
  const [showReloadModal, setShowReloadModal] = useState(false);
  const [reloadSaveFirst, setReloadSaveFirst] = useState(true);
  const [busyTopAction, setBusyTopAction] = useState<string | null>(null);

  // Tests tab state
  const [pingTarget, setPingTarget] = useState('192.168.1.1');
  const [pingSource, setPingSource] = useState<'device' | 'pc'>('device');
  const [pingRes, setPingRes] = useState<PingResultDTO | { ok: boolean; received: number; sent: number; avgMs: number | null; output: string } | null>(null);
  const [pingBusy, setPingBusy] = useState(false);

  const [traceTarget, setTraceTarget] = useState('8.8.8.8');
  const [traceRes, setTraceRes] = useState<TracerouteResultDTO | null>(null);
  const [traceBusy, setTraceBusy] = useState(false);

  const [cdpRes, setCdpRes] = useState<{ output: string; neighbors: CdpNeighborDTO[] } | null>(null);
  const [cdpBusy, setCdpBusy] = useState(false);

  const [runningConfig, setRunningConfig] = useState<string | null>(null);
  const [runningBusy, setRunningBusy] = useState(false);

  const [poeInfo, setPoeInfo] = useState<DevicePoeSummaryDTO | null>(null);
  const [poeBusy, setPoeBusy] = useState(false);

  const [dhcpInfo, setDhcpInfo] = useState<DeviceDhcpInfoDTO | null>(null);
  const [dhcpBusy, setDhcpBusy] = useState(false);
  const [clearingLeaseIp, setClearingLeaseIp] = useState<string | null>(null);

  // Terminal tab state
  const [termEntries, setTermEntries] = useState<TerminalEntry[]>([]);
  const [termPrompt, setTermPrompt] = useState(`${device.name}#`);
  const [termInput, setTermInput] = useState('');
  const [termHistory, setTermHistory] = useState<string[]>([]);
  const [termHistIdx, setTermHistIdx] = useState(-1);
  const [termBusy, setTermBusy] = useState(false);
  const [pendingDangerCmd, setPendingDangerCmd] = useState<{ cmd: string; reason: string } | null>(null);

  const kindMeta = state.kinds[device.type];
  const isSwitch = kindMeta.role === 'switch';
  const actions = state.actionsByKind[device.type] ?? [];

  const loadOverview = useCallback(
    async (force = false) => {
      setLoadingOv(true);
      setOvError(null);
      const res = await api.getOverview(device.id, !force);
      setLoadingOv(false);
      if (res.ok && res.data) {
        setOverview(res.data);
        setTermPrompt(`${res.data.hostname}#`);
      } else {
        setOvError(res.error ?? "Impossible de lire l'état de l'appareil.");
      }
    },
    [device.id],
  );

  useEffect(() => {
    setOverview(null);
    setOvError(null);
    setSelectedPort(null);
    setActiveAction(null);
    setPingRes(null);
    setTraceRes(null);
    setCdpRes(null);
    setRunningConfig(null);
    setPoeInfo(null);
    setDhcpInfo(null);
    setTermEntries([]);
    void loadOverview(false);
  }, [device.id, loadOverview]);

  function openActionForm(actionDef: ActionDefinitionPublic, prefill: Record<string, unknown> = {}) {
    const initial: Record<string, unknown> = {};
    for (const f of actionDef.fields) {
      if (prefill[f.name] !== undefined) {
        initial[f.name] = prefill[f.name];
      } else if (f.defaultValue !== undefined) {
        initial[f.name] = f.defaultValue;
      } else if (f.type === 'interface' && overview?.interfaces.length) {
        initial[f.name] = overview.interfaces.find((i) => i.physical)?.name ?? overview.interfaces[0]!.name;
      } else if (f.type === 'vlan') {
        initial[f.name] = overview?.vlans[0]?.id ?? 1;
      } else if (f.type === 'checkbox') {
        initial[f.name] = false;
      } else {
        initial[f.name] = '';
      }
    }
    setActionValues(initial);
    setActionPreview(null);
    setActiveAction(actionDef);
  }

  async function previewActiveAction() {
    if (!activeAction) return;
    setActionRunning(true);
    const res = await api.runAction(device.id, activeAction.id, actionValues, true);
    setActionRunning(false);
    if (res.ok && res.data) {
      setActionPreview({ commands: res.data.commands, warning: res.data.warning });
    } else {
      onToast(res.error ?? 'Vérifiez les champs du formulaire.', 'ko');
    }
  }

  async function executeAction(actionId: string, params: Record<string, unknown>) {
    setActionRunning(true);
    const res = await api.runAction(device.id, actionId, params, false);
    setActionRunning(false);
    if (res.ok && res.data) {
      setActiveAction(null);
      setActionResult(res.data);
      await onRefreshState();
      if (!res.data.disconnected) {
        void loadOverview(true);
      }
    } else {
      onToast(res.error ?? 'Échec de la modification.', 'ko');
    }
  }

  async function handleSaveConfig() {
    setBusyTopAction('save');
    const res = await api.saveDevice(device.id);
    setBusyTopAction(null);
    if (res.ok && res.data) {
      onToast(res.data.message, 'ok');
      await onRefreshState();
    } else {
      onToast(res.error ?? "Impossible d'enregistrer la configuration.", 'ko');
    }
  }

  async function handleBackupNow() {
    setBusyTopAction('backup');
    const res = await api.createBackup(device.id);
    setBusyTopAction(null);
    if (res.ok && res.data) {
      onToast(`Sauvegarde créée : ${res.data.filename}`, 'ok');
    } else {
      onToast(res.error ?? 'Échec de la sauvegarde.', 'ko');
    }
  }

  async function handleReloadConfirm() {
    setBusyTopAction('reload');
    const res = await api.reloadDevice(device.id, reloadSaveFirst);
    setBusyTopAction(null);
    setShowReloadModal(false);
    if (res.ok && res.data) {
      onToast(res.data.message, 'info');
      await onRefreshState();
    } else {
      onToast(res.error ?? 'Impossible de redémarrer.', 'ko');
    }
  }

  async function sendTerminalCommand(cmdText: string, confirmed = false) {
    const trimmed = cmdText.trim();
    if (!trimmed) return;
    setTermBusy(true);
    const res = await api.runCommand(device.id, trimmed, confirmed);
    setTermBusy(false);

    if (res.needsConfirm) {
      setPendingDangerCmd({
        cmd: trimmed,
        reason: res.error ?? 'Commande risquée : confirmez son exécution.',
      });
      return;
    }

    setPendingDangerCmd(null);
    if (res.ok && res.data) {
      setTermEntries((prev) => [
        ...prev,
        {
          id: Date.now() + Math.random(),
          prompt: termPrompt,
          command: trimmed,
          output: res.data!.output,
        },
      ]);
      if (res.data.prompt) {
        setTermPrompt(res.data.prompt);
      }
      setTermHistory((prev) => (prev[0] === trimmed ? prev : [trimmed, ...prev.slice(0, 49)]));
      setTermHistIdx(-1);
      setTermInput('');
      await onRefreshState();
    } else {
      setTermEntries((prev) => [
        ...prev,
        {
          id: Date.now() + Math.random(),
          prompt: termPrompt,
          command: trimmed,
          output: res.error ?? 'Erreur de commande.',
          error: true,
        },
      ]);
    }
  }

  async function handleRunPing(e: FormEvent) {
    e.preventDefault();
    setPingBusy(true);
    const res =
      pingSource === 'device'
        ? await api.devicePing(device.id, pingTarget)
        : await api.pcPing(pingTarget, 4);
    setPingBusy(false);
    if (res.ok && res.data) {
      setPingRes(res.data);
    } else {
      onToast(res.error ?? 'Échec du ping.', 'ko');
    }
  }

  async function handleRunTraceroute(e: FormEvent) {
    e.preventDefault();
    setTraceBusy(true);
    const res = await api.deviceTraceroute(device.id, traceTarget);
    setTraceBusy(false);
    if (res.ok && res.data) {
      setTraceRes(res.data);
    } else {
      onToast(res.error ?? 'Traceroute impossible.', 'ko');
    }
  }

  async function handleLoadCdp() {
    setCdpBusy(true);
    const res = await api.getNeighbors(device.id);
    setCdpBusy(false);
    if (res.ok && res.data) {
      setCdpRes(res.data);
    } else {
      onToast(res.error ?? 'Impossible de lire les voisins CDP.', 'ko');
    }
  }

  async function handleLoadRunningConfig() {
    setRunningBusy(true);
    const res = await api.getRunningConfig(device.id);
    setRunningBusy(false);
    if (res.ok && res.data) {
      setRunningConfig(res.data.config);
    } else {
      onToast(res.error ?? 'Impossible de lire la configuration.', 'ko');
    }
  }

  async function handleLoadPoe() {
    setPoeBusy(true);
    const res = await api.getDevicePoe(device.id);
    setPoeBusy(false);
    if (res.ok && res.data) {
      setPoeInfo(res.data);
      if (!res.data.supported) {
        onToast("Cet appareil ne semble pas exposer d'alimentation PoE.", 'info');
      }
    } else {
      onToast(res.error ?? "Impossible de lire l'état PoE.", 'ko');
    }
  }

  async function handleLoadDhcp() {
    setDhcpBusy(true);
    const res = await api.getDeviceDhcp(device.id);
    setDhcpBusy(false);
    if (res.ok && res.data) {
      setDhcpInfo(res.data);
    } else {
      onToast(res.error ?? 'Impossible de lire les baux DHCP.', 'ko');
    }
  }

  async function handleClearDhcpLease(ip: string) {
    setClearingLeaseIp(ip);
    const res = await api.clearDhcpBinding(device.id, ip);
    setClearingLeaseIp(null);
    if (res.ok) {
      onToast(`Bail DHCP ${ip} libéré.`, 'ok');
      void handleLoadDhcp();
    } else {
      onToast(res.error ?? 'Impossible de libérer ce bail DHCP.', 'ko');
    }
  }

  const filteredInterfaces = (overview?.interfaces ?? []).filter((iface) => {
    if (!iface.physical && !iface.ip) return false;
    if (!portSearch.trim()) return true;
    const q = portSearch.toLowerCase();
    return (
      iface.name.toLowerCase().includes(q) ||
      iface.label.toLowerCase().includes(q) ||
      iface.description.toLowerCase().includes(q) ||
      (iface.ip ?? '').includes(q) ||
      (iface.vlan ? `vlan ${iface.vlan}`.includes(q) : false)
    );
  });

  const quickTerminalCmds =
    device.type === 'cat1900'
      ? ['show version', 'show ip', 'show interface', 'show vlan', 'show vlan-membership', 'show cdp neighbors', 'show running-config']
      : device.type === 'cisco_smb'
        ? ['show version', 'show system', 'show interfaces status', 'show interfaces description', 'show ip interface', 'show vlan', 'show running-config']
        : ['show version', 'show ip interface brief', 'show interfaces status', 'show interfaces description', 'show ip route', 'show cdp neighbors', 'show running-config'];

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div
              className={`flex h-12 w-12 items-center justify-center rounded-xl text-white shadow-xs ${
                isSwitch ? 'bg-indigo-600' : 'bg-blue-600'
              }`}
            >
              {isSwitch ? <Network className="h-6 w-6" /> : <Router className="h-6 w-6" />}
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">{device.name}</h1>
              <p className="text-xs text-slate-500">
                {kindMeta.label} · {device.method === 'serial' ? `Console ${device.comPort}` : `${device.method.toUpperCase()} ${device.host}:${device.port}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loadingOv}
              onClick={() => loadOverview(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingOv ? 'animate-spin' : ''}`} /> Actualiser
            </button>
            {kindMeta.canSave ? (
              <button
                type="button"
                disabled={busyTopAction !== null}
                onClick={handleSaveConfig}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                {busyTopAction === 'save' ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}{' '}
                {busyTopAction === 'save' ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            ) : null}
            <button
              type="button"
              disabled={busyTopAction !== null}
              onClick={handleBackupNow}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <Archive className="h-3.5 w-3.5" /> Sauvegarder
            </button>
            <button
              type="button"
              onClick={() => setShowReloadModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 transition hover:bg-rose-100"
            >
              <Power className="h-3.5 w-3.5" /> Redémarrer
            </button>
          </div>
        </div>

        {overview ? (
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl bg-slate-50 p-2.5">
              <div className="text-[11px] text-slate-500">Nom Cisco</div>
              <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">{overview.hostname}</div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5">
              <div className="text-[11px] text-slate-500">Modèle</div>
              <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">{overview.model || '—'}</div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5">
              <div className="text-[11px] text-slate-500">Version</div>
              <div className="mt-0.5 truncate font-mono text-xs font-semibold text-slate-900">{overview.version || '—'}</div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5">
              <div className="text-[11px] text-slate-500">Allumé depuis</div>
              <div className="mt-0.5 truncate text-xs font-semibold text-slate-900">{overview.uptime || '—'}</div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5">
              <div className="text-[11px] text-slate-500">IP de gestion</div>
              <div className="mt-0.5 truncate font-mono text-xs font-semibold text-slate-900">
                {overview.mgmtIp || device.host || '—'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5">
              <div className="text-[11px] text-slate-500">Ports actifs</div>
              <div className="mt-0.5 text-sm font-semibold text-emerald-700">
                {overview.summary.up} / {overview.summary.total}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* Unsaved warning banner */}
      {state.unsaved[device.id] ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <b>Modifications non enregistrées.</b> Elles seront perdues si l&apos;appareil redémarre.
            </span>
          </div>
          <button
            type="button"
            disabled={busyTopAction !== null}
            onClick={handleSaveConfig}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
          >
            {busyTopAction === 'save' ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}{' '}
            {busyTopAction === 'save' ? 'Enregistrement en cours…' : 'Enregistrer maintenant'}
          </button>
        </div>
      ) : null}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-xl bg-slate-200/70 p-1">
        {(
          [
            ['ports', 'Façade & Ports', Plug],
            ['actions', 'Réglages rapides', Sliders],
            ['tests', 'Tests & Config', Activity],
            ['terminal', 'Terminal', TerminalIcon],
          ] as const
        ).map(([id, label, IconComp]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition sm:flex-none ${
              tab === id
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:bg-white/60 hover:text-slate-900'
            }`}
          >
            <IconComp className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>

      {/* Loading / Error State for overview-dependent tabs */}
      {(tab === 'ports' || tab === 'actions') && loadingOv && !overview ? (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white p-12 text-sm text-slate-600">
          <RefreshCw className="h-5 w-5 animate-spin text-blue-600" />
          Connexion à {device.name} et lecture de son état…
        </div>
      ) : null}

      {(tab === 'ports' || tab === 'actions') && ovError && !overview ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6">
          <div className="font-semibold text-rose-900">Impossible de lire l&apos;état de l&apos;appareil.</div>
          <p className="mt-1 text-sm text-rose-700">{ovError}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => loadOverview(true)}
              className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Réessayer
            </button>
            <button
              type="button"
              onClick={() => onNavigate('parametres')}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Vérifier les Paramètres
            </button>
            <button
              type="button"
              onClick={() => setTab('terminal')}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Ouvrir le terminal
            </button>
          </div>
        </div>
      ) : null}

      {/* TAB 1: PORTS */}
      {tab === 'ports' && overview ? (
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">Façade matérielle interactive</h2>
              <span className="text-xs text-slate-500">
                Mis à jour à {overview.fetchedAt} · Disposition : {state.chassisLayouts[device.chassisLayout]?.label}
              </span>
            </div>

            <ChassisPanel
              layout={device.chassisLayout}
              kind={device.type}
              hostname={overview.hostname}
              model={overview.model}
              interfaces={overview.interfaces}
              onSelectPort={(iface) => {
                setSelectedPort(iface);
                setPortDescInput(iface.description);
              }}
            />

            <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Connecté ({overview.summary.up})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-slate-400" /> Pas de câble ({overview.summary.down})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> Désactivé ({overview.summary.disabled})
              </span>
              <span className="ml-auto text-slate-500">Cliquez sur un port pour le configurer</span>
            </div>
          </div>

          {isSwitch && device.type !== 'cat1900' ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                    <Zap className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">Alimentation PoE+</div>
                    <div className="text-xs text-slate-500">
                      {poeInfo?.supported
                        ? `${poeInfo.usedWatts} W utilisés sur ${poeInfo.totalWatts} W (${poeInfo.remainingWatts} W disponibles)`
                        : 'Cliquez pour lire la consommation PoE par port (W) sur ce switch.'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={poeBusy}
                  onClick={() => void handleLoadPoe()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${poeBusy ? 'animate-spin' : ''}`} />
                  {poeBusy ? 'Lecture…' : poeInfo ? 'Actualiser PoE' : 'Lire le PoE'}
                </button>
              </div>
              {poeInfo?.supported ? (
                <div className="mt-3">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-amber-500 transition-all"
                      style={{
                        width: `${Math.min(100, poeInfo.totalWatts > 0 ? (poeInfo.usedWatts / poeInfo.totalWatts) * 100 : 0)}%`,
                      }}
                    />
                  </div>
                  {poeInfo.ports.some((p) => p.powerWatts > 0) ? (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {poeInfo.ports
                        .filter((p) => p.powerWatts > 0)
                        .map((p) => (
                          <span
                            key={p.port}
                            className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200"
                          >
                            <Zap className="h-3 w-3" /> {p.port} · {p.powerWatts} W
                          </span>
                        ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-[11px] text-slate-400">
                      Aucun équipement actuellement alimenté en PoE.
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900">Liste détaillée des ports</h2>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={portSearch}
                  onChange={(e) => setPortSearch(e.target.value)}
                  placeholder="Filtrer (numéro, IP, VLAN, desc…)"
                  className="w-full rounded-xl border border-slate-200 py-1.5 pr-3 pl-9 text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                    <th className="py-2.5 pr-3">Port</th>
                    <th className="py-2.5 pr-3">État</th>
                    {!isSwitch || device.type === 'ios_switch' ? <th className="py-2.5 pr-3">Adresse IP</th> : null}
                    {isSwitch ? <th className="py-2.5 pr-3">VLAN</th> : null}
                    <th className="py-2.5 pr-3">Média</th>
                    <th className="py-2.5">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredInterfaces.map((iface) => (
                    <tr
                      key={iface.name}
                      onClick={() => {
                        setSelectedPort(iface);
                        setPortDescInput(iface.description);
                      }}
                      className="cursor-pointer transition hover:bg-blue-50/50"
                    >
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-slate-900">{iface.label}</div>
                        <div className="font-mono text-[11px] text-slate-500">{iface.name}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            iface.state === 'up'
                              ? 'bg-emerald-50 text-emerald-700'
                              : iface.state === 'disabled'
                                ? 'bg-rose-50 text-rose-700'
                                : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              iface.state === 'up'
                                ? 'bg-emerald-500'
                                : iface.state === 'disabled'
                                  ? 'bg-rose-500'
                                  : 'bg-slate-400'
                            }`}
                          />
                          {iface.stateText}
                        </span>
                      </td>
                      {!isSwitch || device.type === 'ios_switch' ? (
                        <td className="py-2.5 pr-3 font-mono text-xs text-slate-700">
                          {iface.ip ?? '—'}
                          {iface.method === 'DHCP' ? (
                            <span className="ml-1 text-slate-400">(DHCP)</span>
                          ) : null}
                        </td>
                      ) : null}
                      {isSwitch ? (
                        <td className="py-2.5 pr-3">
                          {iface.vlan ? (
                            <span className="rounded-md bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700">
                              VLAN {iface.vlan}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                      ) : null}
                      <td className="py-2.5 pr-3 text-xs text-slate-500">
                        {iface.mediaKind === 'sfp'
                          ? 'SFP Fibre'
                          : iface.mediaKind === 'gigabit'
                            ? 'Gigabit RJ-45'
                            : iface.mediaKind === 'aui'
                              ? 'AUI'
                              : iface.mediaKind === 'virtual'
                                ? 'Virtuel'
                                : 'RJ-45'}
                      </td>
                      <td className="py-2.5 text-xs text-slate-600">{iface.description || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {overview.vlans.length > 0 ? (
              <div className="mt-5 border-t border-slate-100 pt-4">
                <h3 className="mb-2 text-xs font-semibold text-slate-500 uppercase">VLAN existants</h3>
                <div className="flex flex-wrap gap-2">
                  {overview.vlans.map((v) => (
                    <span
                      key={v.id}
                      className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200"
                    >
                      <Layers className="h-3 w-3" /> VLAN {v.id} · {v.name}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* TAB 2: QUICK ACTIONS */}
      {tab === 'actions' && overview ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Choisissez un réglage guidé. Vous pourrez toujours prévisualiser les commandes Cisco exactes avant de les appliquer.
          </p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {actions
              .filter((a) => !a.hidden)
              .map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => openActionForm(act)}
                  className="group flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-xs transition hover:-translate-y-0.5 hover:border-blue-400 hover:shadow-md"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 transition group-hover:bg-blue-600 group-hover:text-white">
                    <Sliders className="h-5 w-5" />
                  </div>
                  <h3 className="mt-3 font-semibold text-slate-900">{act.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">{act.desc}</p>
                </button>
              ))}
          </div>
        </div>
      ) : null}

      {/* TAB 3: TESTS & CONFIG */}
      {tab === 'tests' ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Ping */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="text-base font-semibold text-slate-900">Test Ping</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Vérifier si une adresse IP répond depuis cet appareil ou depuis le PC.
            </p>
            <form onSubmit={handleRunPing} className="mt-4 space-y-3">
              <div className="flex gap-2">
                <select
                  value={pingSource}
                  onChange={(e) => setPingSource(e.target.value as 'device' | 'pc')}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium"
                >
                  <option value="device">Depuis {device.name}</option>
                  <option value="pc">Depuis ce PC</option>
                </select>
                <input
                  type="text"
                  required
                  value={pingTarget}
                  onChange={(e) => setPingTarget(e.target.value)}
                  placeholder="ex. 192.168.1.1 ou 8.8.8.8"
                  className="flex-1 rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={pingBusy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" /> {pingBusy ? '…' : 'Tester'}
                </button>
              </div>
            </form>
            {pingRes ? (
              <div className="mt-4 space-y-2">
                <div
                  className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold ${
                    pingRes.ok
                      ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                      : 'bg-rose-50 text-rose-800 ring-1 ring-rose-200'
                  }`}
                >
                  {pingRes.ok
                    ? `Réponse reçue : ${pingRes.received}/${pingRes.sent} paquets${pingRes.avgMs !== null ? ` (moy. ${pingRes.avgMs} ms)` : ''}`
                    : `Aucune réponse (${pingRes.received}/${pingRes.sent} paquets)`}
                </div>
                <pre className="max-h-40 overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
                  {pingRes.output}
                </pre>
              </div>
            ) : null}
          </div>

          {/* Traceroute */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="text-base font-semibold text-slate-900">Traceroute</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Suivre le chemin réseau étape par étape jusqu&apos;à une destination.
            </p>
            {!kindMeta.supportsTraceroute ? (
              <p className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-500">
                Le Catalyst 1900 ne dispose pas de la commande traceroute.
              </p>
            ) : (
              <>
                <form onSubmit={handleRunTraceroute} className="mt-4 flex gap-2">
                  <input
                    type="text"
                    required
                    value={traceTarget}
                    onChange={(e) => setTraceTarget(e.target.value)}
                    placeholder="ex. 8.8.8.8"
                    className="flex-1 rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={traceBusy}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" /> {traceBusy ? '…' : 'Lancer'}
                  </button>
                </form>
                {traceRes ? (
                  <div className="mt-4 space-y-2">
                    <div className="space-y-1">
                      {traceRes.hops.map((h) => (
                        <div
                          key={h.hop}
                          className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 font-mono text-xs"
                        >
                          <span className="font-semibold text-slate-500">Saut {h.hop}</span>
                          <span className="text-slate-900">{h.ip ?? '* (pas de réponse)'}</span>
                          <span className="text-slate-500">{h.ms !== null ? `${h.ms} ms` : '—'}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </div>

          {/* CDP Neighbors */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Appareils voisins (CDP)</h3>
                <p className="text-xs text-slate-500">Équipements Cisco directement branchés.</p>
              </div>
              <button
                type="button"
                disabled={cdpBusy}
                onClick={handleLoadCdp}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                {cdpBusy ? 'Lecture…' : 'Détecter'}
              </button>
            </div>
            {cdpRes ? (
              cdpRes.neighbors.length > 0 ? (
                <div className="mt-4 space-y-2">
                  {cdpRes.neighbors.map((n, idx) => (
                    <div
                      key={`${n.device}-${idx}`}
                      className="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-900">{n.device}</div>
                        <div className="text-slate-500">{n.platform}</div>
                      </div>
                      <div className="font-mono text-slate-700">
                        {n.local} ↔ {n.remote}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-4 text-xs text-slate-500">Aucun voisin CDP détecté.</p>
              )
            ) : null}
          </div>

          {/* Running config */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Configuration actuelle</h3>
                <p className="text-xs text-slate-500">Afficher ou copier le running-config complet.</p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={runningBusy}
                  onClick={handleLoadRunningConfig}
                  className="rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  {runningBusy ? 'Lecture…' : 'Lire running-config'}
                </button>
                {runningConfig ? (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(runningConfig);
                      onToast('Configuration copiée dans le presse-papiers.', 'ok');
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5" /> Copier
                  </button>
                ) : null}
              </div>
            </div>
            {runningConfig ? (
              <pre className="mt-4 max-h-72 overflow-auto rounded-xl bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-emerald-300">
                {runningConfig}
              </pre>
            ) : null}
          </div>

          {/* Router DHCP Leases & Pools */}
          {!isSwitch ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">Baux &amp; Pools DHCP actifs</h3>
                  <p className="text-xs text-slate-500">
                    Consultez les adresses IP distribuées par le routeur et libérez un ancien bail en 1 clic.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={dhcpBusy}
                  onClick={() => void handleLoadDhcp()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${dhcpBusy ? 'animate-spin' : ''}`} />
                  {dhcpBusy ? 'Lecture…' : 'Lire les baux DHCP'}
                </button>
              </div>

              {dhcpInfo ? (
                <div className="mt-4 space-y-4">
                  {dhcpInfo.pools.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {dhcpInfo.pools.map((p) => (
                        <div
                          key={p.name}
                          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                        >
                          <div className="font-bold text-slate-900">Pool {p.name}</div>
                          <div className="font-mono text-[11px] text-slate-600">
                            {p.network} · passerelle {p.gateway ?? '—'}
                          </div>
                          {p.excludedRanges.length > 0 ? (
                            <div className="mt-0.5 text-[10px] text-slate-500">
                              Réservées : {p.excludedRanges.map((r) => `${r.from}–${r.to}`).join(', ')}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {dhcpInfo.leases.length === 0 ? (
                    <p className="text-xs text-slate-500">Aucun bail DHCP actif pour le moment.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                            <th className="py-2 pr-3">Adresse IP</th>
                            <th className="py-2 pr-3">Adresse MAC</th>
                            <th className="py-2 pr-3">Nom</th>
                            <th className="py-2 pr-3">Expiration</th>
                            <th className="py-2 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {dhcpInfo.leases.map((lease) => (
                            <tr key={`${lease.ip}-${lease.mac}`}>
                              <td className="py-2 pr-3 font-mono font-semibold text-slate-900">
                                {lease.ip}
                              </td>
                              <td className="py-2 pr-3 font-mono text-slate-600">
                                {lease.mac.toUpperCase()}
                              </td>
                              <td className="py-2 pr-3 text-slate-700">{lease.hostname ?? '—'}</td>
                              <td className="py-2 pr-3 text-slate-500">{lease.expiration}</td>
                              <td className="py-2 text-right">
                                <button
                                  type="button"
                                  disabled={clearingLeaseIp === lease.ip}
                                  onClick={() => void handleClearDhcpLease(lease.ip)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  {clearingLeaseIp === lease.ip ? '…' : 'Libérer'}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 4: TERMINAL */}
      {tab === 'terminal' ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Terminal Cisco interactif</h3>
              <p className="text-xs text-slate-500">
                Utilisez les flèches ↑ / ↓ pour l&apos;historique. Les commandes dangereuses demandent confirmation.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTermEntries([])}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Effacer l&apos;écran
            </button>
          </div>

          <div className="mb-3 flex flex-wrap gap-1.5">
            {quickTerminalCmds.map((c) => (
              <button
                key={c}
                type="button"
                disabled={termBusy}
                onClick={() => void sendTerminalCommand(c)}
                className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-[11px] font-medium text-slate-700 transition hover:bg-blue-100 hover:text-blue-800"
              >
                {c}
              </button>
            ))}
          </div>

          <div className="h-80 overflow-y-auto rounded-xl bg-slate-950 p-4 font-mono text-xs text-slate-100">
            {termEntries.length === 0 ? (
              <div className="text-slate-500">
                Prêt. Tapez une commande Cisco ci-dessous ou cliquez sur un raccourci.
              </div>
            ) : (
              termEntries.map((entry) => (
                <div key={entry.id} className="mb-3">
                  <div className="text-sky-400">
                    <span className="text-emerald-400">{entry.prompt}</span> {entry.command}
                  </div>
                  {entry.output ? (
                    <pre
                      className={`mt-1 whitespace-pre-wrap ${
                        entry.error ? 'text-rose-400' : 'text-slate-200'
                      }`}
                    >
                      {entry.output}
                    </pre>
                  ) : null}
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendTerminalCommand(termInput);
            }}
            className="mt-3 flex items-center gap-2"
          >
            <div className="flex flex-1 items-center rounded-xl border border-slate-300 bg-slate-50 px-3 focus-within:border-blue-500 focus-within:bg-white">
              <span className="mr-2 font-mono text-xs font-bold text-emerald-700">{termPrompt}</span>
              <input
                type="text"
                value={termInput}
                disabled={termBusy}
                onChange={(e) => setTermInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp' && termHistory.length > 0) {
                    e.preventDefault();
                    const nextIdx = Math.min(termHistIdx + 1, termHistory.length - 1);
                    setTermHistIdx(nextIdx);
                    setTermInput(termHistory[nextIdx] ?? '');
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    const nextIdx = termHistIdx - 1;
                    setTermHistIdx(nextIdx);
                    setTermInput(nextIdx >= 0 ? (termHistory[nextIdx] ?? '') : '');
                  }
                }}
                placeholder="show version"
                className="w-full bg-transparent py-2.5 font-mono text-xs text-slate-900 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={termBusy}
              className="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {termBusy ? 'Envoi…' : 'Envoyer'}
            </button>
          </form>
        </div>
      ) : null}

      {/* PORT MANAGEMENT MODAL */}
      {selectedPort ? (
        <Modal
          title={`Port ${selectedPort.label} (${selectedPort.name})`}
          subtitle={selectedPort.hardware || selectedPort.stateText}
          icon={<Plug className="h-5 w-5" />}
          onClose={() => setSelectedPort(null)}
        >
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 text-xs">
              <div>
                <dt className="text-slate-500">État</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">{selectedPort.stateText}</dd>
              </div>
              {!isSwitch ? (
                <div>
                  <dt className="text-slate-500">Adresse IP</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-slate-900">
                    {selectedPort.ip ?? 'Aucune'}
                  </dd>
                </div>
              ) : (
                <div>
                  <dt className="text-slate-500">VLAN actuel</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {selectedPort.vlan ? `VLAN ${selectedPort.vlan}` : '—'}
                  </dd>
                </div>
              )}
              {selectedPort.stp ? (
                <div>
                  <dt className="text-slate-500">Spanning-Tree</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">{selectedPort.stp}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-slate-500">Description</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">
                  {selectedPort.description || '—'}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={actionRunning}
                onClick={() => {
                  const target = selectedPort;
                  setSelectedPort(null);
                  void executeAction('interface_state', {
                    interface: target.name,
                    enabled: !target.adminUp,
                  });
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white ${
                  selectedPort.adminUp
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                <Power className="h-3.5 w-3.5" />
                {selectedPort.adminUp ? 'Désactiver le port' : 'Activer le port'}
              </button>

              {!isSwitch ? (
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedPort;
                    const act = actions.find((a) => a.id === 'interface_ip');
                    setSelectedPort(null);
                    if (act) {
                      openActionForm(act, {
                        interface: target.name,
                        ip: target.ip ?? '',
                        description: target.description,
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Plug className="h-3.5 w-3.5" /> Changer l&apos;IP
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedPort;
                    const act = actions.find((a) => a.id === 'port_vlan');
                    setSelectedPort(null);
                    if (act) {
                      openActionForm(act, { interface: target.name, vlan: target.vlan ?? 1 });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Layers className="h-3.5 w-3.5" /> Changer de VLAN
                </button>
              )}
            </div>

            {/* 1-Click Port Profiles + PortFast + PoE on Switches */}
            {isSwitch && device.type !== 'cat1900' ? (
              <div className="space-y-3 border-t border-slate-100 pt-4">
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-slate-700">
                    Profils rapides (1 clic : Access + VLAN + PortFast + Activer)
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { label: 'Serveur (VLAN 10)', vlan: 10, desc: 'SERVEUR' },
                        { label: 'Poste / PC (VLAN 20)', vlan: 20, desc: 'POSTE' },
                        { label: 'Imprimante / 3D (VLAN 10)', vlan: 10, desc: 'IMPRIMANTE' },
                        { label: 'Admin (VLAN 99)', vlan: 99, desc: 'ADMIN' },
                      ] as const
                    ).map((prof) => (
                      <button
                        key={prof.label}
                        type="button"
                        disabled={actionRunning}
                        onClick={() => {
                          const target = selectedPort;
                          const descToUse = portDescInput.trim() || prof.desc;
                          setSelectedPort(null);
                          void executeAction('port_profile', {
                            interface: target.name,
                            vlan: prof.vlan,
                            description: descToUse,
                            portfast: true,
                            enabled: true,
                          });
                        }}
                        className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-semibold text-slate-700 transition hover:border-blue-400 hover:bg-blue-50 hover:text-blue-800"
                      >
                        {prof.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={actionRunning}
                    onClick={() => {
                      const target = selectedPort;
                      setSelectedPort(null);
                      void executeAction('port_portfast', {
                        interface: target.name,
                        enabled: true,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    <Zap className="h-3.5 w-3.5" /> Activer PortFast
                  </button>
                  <button
                    type="button"
                    disabled={actionRunning}
                    onClick={() => {
                      const target = selectedPort;
                      setSelectedPort(null);
                      void executeAction('port_portfast', {
                        interface: target.name,
                        enabled: false,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Désactiver PortFast
                  </button>
                </div>

                {/* PoE Controls for this port */}
                {(() => {
                  const portPoe = poeInfo?.ports.find(
                    (p) => p.port.toLowerCase() === selectedPort.name.toLowerCase(),
                  );
                  return (
                    <div className="rounded-xl border border-amber-200/80 bg-amber-50/50 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-amber-900">
                          Alimentation PoE{portPoe ? ` · ${portPoe.powerWatts} W (${portPoe.status})` : ''}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={actionRunning}
                            onClick={() => {
                              const target = selectedPort;
                              setSelectedPort(null);
                              void executeAction('port_poe', {
                                interface: target.name,
                                mode: 'cycle',
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                          >
                            <RefreshCw className="h-3 w-3" /> Redémarrer PoE
                          </button>
                          <button
                            type="button"
                            disabled={actionRunning}
                            onClick={() => {
                              const target = selectedPort;
                              setSelectedPort(null);
                              void executeAction('port_poe', {
                                interface: target.name,
                                mode: 'auto',
                              });
                            }}
                            className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-50"
                          >
                            Auto
                          </button>
                          <button
                            type="button"
                            disabled={actionRunning}
                            onClick={() => {
                              const target = selectedPort;
                              setSelectedPort(null);
                              void executeAction('port_poe', {
                                interface: target.name,
                                mode: 'never',
                              });
                            }}
                            className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                          >
                            Couper PoE
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            ) : null}

            {device.type !== 'cat1900' ? (
              <div className="border-t border-slate-100 pt-4">
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Description du port
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    maxLength={60}
                    value={portDescInput}
                    onChange={(e) => setPortDescInput(e.target.value)}
                    placeholder="ex. Imprimante bureau"
                    className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-blue-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={actionRunning}
                    onClick={() => {
                      const target = selectedPort;
                      setSelectedPort(null);
                      void executeAction('interface_desc', {
                        interface: target.name,
                        description: portDescInput,
                      });
                    }}
                    className="rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    Enregistrer
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </Modal>
      ) : null}

      {/* QUICK ACTION FORM MODAL */}
      {activeAction ? (
        <Modal
          title={activeAction.title}
          subtitle={activeAction.desc}
          icon={<Sliders className="h-5 w-5" />}
          onClose={() => setActiveAction(null)}
          footer={
            <>
              <button
                type="button"
                disabled={actionRunning}
                onClick={previewActiveAction}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Eye className="h-3.5 w-3.5" /> Voir les commandes Cisco
              </button>
              <button
                type="button"
                disabled={actionRunning}
                onClick={() => void executeAction(activeAction.id, actionValues)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" /> {actionRunning ? 'Application…' : 'Appliquer'}
              </button>
            </>
          }
        >
          <div className="space-y-4">
            {activeAction.fields.map((field) => {
              if (field.showIf && actionValues[field.showIf.field] !== field.showIf.value) {
                return null;
              }
              const val = actionValues[field.name];
              return (
                <div key={field.name}>
                  {field.type === 'checkbox' ? (
                    <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-800">
                      <input
                        type="checkbox"
                        checked={Boolean(val)}
                        onChange={(e) =>
                          setActionValues((prev) => ({ ...prev, [field.name]: e.target.checked }))
                        }
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                      {field.label}
                    </label>
                  ) : (
                    <>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        {field.label}
                        {field.required ? <span className="text-rose-500"> *</span> : null}
                      </label>
                      {field.type === 'select' ? (
                        <select
                          value={String(val ?? '')}
                          onChange={(e) =>
                            setActionValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                          }
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                        >
                          {(field.options ?? []).map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : field.type === 'interface' ? (
                        <select
                          value={String(val ?? '')}
                          onChange={(e) =>
                            setActionValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                          }
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                        >
                          {(overview?.interfaces ?? [])
                            .filter((i) => i.physical)
                            .map((i) => (
                              <option key={i.name} value={i.name}>
                                {i.label} ({i.name}){i.description ? ` — ${i.description}` : ''}
                              </option>
                            ))}
                        </select>
                      ) : field.type === 'vlan' ? (
                        <select
                          value={String(val ?? '1')}
                          onChange={(e) =>
                            setActionValues((prev) => ({
                              ...prev,
                              [field.name]: Number(e.target.value),
                            }))
                          }
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                        >
                          {(overview?.vlans.length ? overview.vlans : [{ id: 1, name: 'default' }]).map(
                            (v) => (
                              <option key={v.id} value={v.id}>
                                VLAN {v.id} · {v.name}
                              </option>
                            ),
                          )}
                        </select>
                      ) : (
                        <input
                          type={
                            field.type === 'password'
                              ? 'password'
                              : field.type === 'number'
                                ? 'number'
                                : 'text'
                          }
                          value={String(val ?? '')}
                          placeholder={field.placeholder}
                          onChange={(e) =>
                            setActionValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                          }
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                        />
                      )}
                    </>
                  )}
                  {field.help ? (
                    <p className="mt-1 text-[11px] text-slate-500">{field.help}</p>
                  ) : null}
                </div>
              );
            })}

            {activeAction.note ? (
              <div className="rounded-xl bg-blue-50 px-3.5 py-2.5 text-xs text-blue-800">
                {activeAction.note}
              </div>
            ) : null}

            {actionPreview ? (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                {actionPreview.warning ? (
                  <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200">
                    {actionPreview.warning}
                  </div>
                ) : null}
                <div className="text-xs font-semibold text-slate-700">
                  Commandes qui seront envoyées :
                </div>
                <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-emerald-300">
                  {actionPreview.commands.join('\n')}
                </pre>
              </div>
            ) : null}
          </div>
        </Modal>
      ) : null}

      {/* ACTION RESULT MODAL */}
      {actionResult ? (
        <Modal
          title={actionResult.title}
          icon={<Check className="h-5 w-5" />}
          onClose={() => setActionResult(null)}
          footer={
            <button
              type="button"
              onClick={() => setActionResult(null)}
              className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Fermer
            </button>
          }
        >
          <div className="space-y-3">
            {actionResult.disconnected ? (
              <div className="rounded-xl bg-amber-50 p-3.5 text-sm text-amber-900 ring-1 ring-amber-200">
                {actionResult.message}
              </div>
            ) : (actionResult.errors?.length ?? 0) > 0 ? (
              <div className="rounded-xl bg-rose-50 p-3.5 text-sm text-rose-800 ring-1 ring-rose-200">
                <b>Certaines commandes ont renvoyé une erreur :</b>
                <ul className="mt-2 list-disc pl-5 text-xs">
                  {actionResult.errors!.map((e, idx) => (
                    <li key={idx}>
                      <code>{e.command}</code> — {e.message}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="rounded-xl bg-emerald-50 p-3.5 text-sm text-emerald-800 ring-1 ring-emerald-200">
                Modification appliquée avec succès.
                {actionResult.savedMessage ? ` ${actionResult.savedMessage}` : ''}
              </div>
            )}

            <details className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <summary className="cursor-pointer text-xs font-semibold text-slate-700">
                Détails techniques (commandes et réponses Cisco)
              </summary>
              <pre className="mt-2 max-h-60 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
                {(actionResult.transcript?.length
                  ? actionResult.transcript
                  : actionResult.commands
                ).join('\n')}
              </pre>
            </details>
          </div>
        </Modal>
      ) : null}

      {/* RELOAD MODAL */}
      {showReloadModal ? (
        <Modal
          title={`Redémarrer ${device.name}`}
          icon={<Power className="h-5 w-5" />}
          onClose={() => setShowReloadModal(false)}
          footer={
            <>
              <button
                type="button"
                onClick={() => setShowReloadModal(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={busyTopAction === 'reload'}
                onClick={handleReloadConfirm}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                {busyTopAction === 'reload' ? 'Redémarrage…' : 'Confirmer le redémarrage'}
              </button>
            </>
          }
        >
          <div className="space-y-3 text-sm text-slate-700">
            <p>
              Le réseau sera coupé pendant 2 à 5 minutes le temps du redémarrage de l&apos;appareil.
            </p>
            {kindMeta.canSave ? (
              <label className="flex items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={reloadSaveFirst}
                  onChange={(e) => setReloadSaveFirst(e.target.checked)}
                />
                Enregistrer la configuration avant de redémarrer
              </label>
            ) : null}
          </div>
        </Modal>
      ) : null}

      {/* DANGEROUS COMMAND CONFIRM MODAL */}
      {pendingDangerCmd ? (
        <Modal
          title="Commande risquée détectée"
          icon={<AlertTriangle className="h-5 w-5" />}
          onClose={() => setPendingDangerCmd(null)}
          footer={
            <>
              <button
                type="button"
                onClick={() => setPendingDangerCmd(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void sendTerminalCommand(pendingDangerCmd.cmd, true)}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Exécuter quand même
              </button>
            </>
          }
        >
          <p className="text-sm text-slate-700">{pendingDangerCmd.reason}</p>
          <pre className="mt-3 rounded-xl bg-slate-950 p-3 font-mono text-xs text-rose-300">
            {pendingDangerCmd.cmd}
          </pre>
        </Modal>
      ) : null}
    </div>
  );
}
