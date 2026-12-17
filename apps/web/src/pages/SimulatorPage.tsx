import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FlaskConical,
  Globe,
  Network,
  Play,
  Power,
  RotateCcw,
  Router,
  Save,
  Shield,
  Sliders,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  INTERNET_TARGET_ID,
  ROUTER_TARGET_ID,
  SANDBOX_SCENARIOS,
  SWITCH_TARGET_ID,
  applySandboxScenario,
  createDefaultSandboxConfig,
  createSandboxFromTopology,
  evaluateSandboxHealth,
  simulatePacketFlow,
  type SandboxConfig,
  type SandboxFirewallMode,
  type SandboxScenarioId,
} from '@gr/shared';
import { api } from '../api/client';

interface SimulatorPageProps {
  onToast: (message: string, kind?: 'ok' | 'ko' | 'info') => void;
}

export function SimulatorPage({ onToast }: SimulatorPageProps) {
  const initialBase = useMemo(() => createDefaultSandboxConfig(), []);
  const [baseline, setBaseline] = useState<SandboxConfig>(initialBase);
  const [savedConfig, setSavedConfig] = useState<SandboxConfig>(initialBase);
  const [config, setConfig] = useState<SandboxConfig>(initialBase);
  const [hasUnsaved, setHasUnsaved] = useState(false);
  const [activeScenario, setActiveScenario] = useState<SandboxScenarioId | null>(null);
  const [rightTab, setRightTab] = useState<'scenarios' | 'controls'>('scenarios');
  const [cloningReal, setCloningReal] = useState(false);

  const defaultSource = config.endpoints.find((e) => e.isAdminPc)?.id ?? config.endpoints[0]?.id ?? 'admin-pc';
  const defaultDest =
    config.endpoints.find((e) => !e.isAdminPc && /truenas|nas/i.test(e.name))?.id ??
    config.endpoints.find((e) => !e.isAdminPc)?.id ??
    INTERNET_TARGET_ID;

  const [sourceId, setSourceId] = useState<string>(defaultSource);
  const [destId, setDestId] = useState<string>(defaultDest);

  const effectiveSourceId = config.endpoints.some((e) => e.id === sourceId)
    ? sourceId
    : defaultSource;
  const effectiveDestId =
    destId === INTERNET_TARGET_ID ||
    destId === ROUTER_TARGET_ID ||
    destId === SWITCH_TARGET_ID ||
    config.endpoints.some((e) => e.id === destId)
      ? destId
      : defaultDest;

  const health = useMemo(() => evaluateSandboxHealth(config), [config]);
  const trace = useMemo(
    () => simulatePacketFlow(config, effectiveSourceId, effectiveDestId),
    [config, effectiveSourceId, effectiveDestId],
  );

  function mutateConfig(updater: (prev: SandboxConfig) => SandboxConfig) {
    setConfig((prev) => updater(prev));
    setHasUnsaved(true);
  }

  async function handleCloneRealNetwork() {
    setCloningReal(true);
    const res = await api.getTopology(false);
    setCloningReal(false);
    if (res.ok && res.data) {
      const cloned = createSandboxFromTopology(res.data);
      setBaseline(cloned);
      setSavedConfig(cloned);
      setConfig(cloned);
      setHasUnsaved(false);
      setActiveScenario(null);
      const nextAdmin = cloned.endpoints.find((e) => e.isAdminPc)?.id ?? cloned.endpoints[0]?.id;
      const nextServer =
        cloned.endpoints.find((e) => !e.isAdminPc)?.id ?? INTERNET_TARGET_ID;
      if (nextAdmin) setSourceId(nextAdmin);
      setDestId(nextServer);
      onToast(`Bac à sable initialisé depuis : ${cloned.sourceLabel}`, 'ok');
    } else {
      onToast(res.error ?? "Impossible de lire le réseau réel (modèle par défaut conservé).", 'ko');
    }
  }

  function handleResetSandbox() {
    setConfig(baseline);
    setSavedConfig(baseline);
    setHasUnsaved(false);
    setActiveScenario(null);
    onToast('Bac à sable remis à l’état sain.', 'info');
  }

  function handleSaveVirtual() {
    setSavedConfig(config);
    setHasUnsaved(false);
    onToast('Configuration enregistrée dans la flash virtuelle (startup-config simulé).', 'ok');
  }

  function handleSimulatePowerCut() {
    if (hasUnsaved) {
      setConfig(savedConfig);
      setHasUnsaved(false);
      setActiveScenario(null);
      onToast(
        'Coupure simulée (reload) : toutes les modifications non enregistrées ont été perdues !',
        'ko',
      );
    } else {
      onToast('Redémarrage simulé OK : ta config était bien enregistrée, rien n’a été perdu.', 'ok');
    }
  }

  function handleTriggerScenario(scenarioId: SandboxScenarioId) {
    const next = applySandboxScenario(baseline, scenarioId);
    setConfig(next);
    setHasUnsaved(true);
    setActiveScenario(scenarioId);

    const meta = SANDBOX_SCENARIOS.find((s) => s.id === scenarioId);
    if (meta) {
      const hasRecSrc = next.endpoints.some((e) => e.id === meta.recommendedSourceId);
      const adminId = next.endpoints.find((e) => e.isAdminPc)?.id ?? next.endpoints[0]?.id;
      if (hasRecSrc) {
        setSourceId(meta.recommendedSourceId);
      } else if (scenarioId === 'stp_no_portfast_dhcp') {
        const dhcpEp = next.endpoints.find((e) => e.ipMode === 'dhcp') ?? next.endpoints.find((e) => !e.isAdminPc);
        if (dhcpEp) setSourceId(dhcpEp.id);
      } else if (adminId) {
        setSourceId(adminId);
      }

      if (
        meta.recommendedDestId === INTERNET_TARGET_ID ||
        meta.recommendedDestId === ROUTER_TARGET_ID ||
        meta.recommendedDestId === SWITCH_TARGET_ID ||
        next.endpoints.some((e) => e.id === meta.recommendedDestId)
      ) {
        setDestId(meta.recommendedDestId);
      } else {
        const serverEp =
          next.endpoints.find((e) => !e.isAdminPc && /truenas|nas|proxmox/i.test(e.name)) ??
          next.endpoints.find((e) => !e.isAdminPc);
        if (serverEp) setDestId(serverEp.id);
      }
    }
  }

  const quickTraces = useMemo(() => {
    const admin = config.endpoints.find((e) => e.isAdminPc) ?? config.endpoints[0];
    const servers = config.endpoints.filter((e) => !e.isAdminPc);
    const s1 = servers[0];
    const s2 = servers[1];
    const items: Array<{ label: string; src: string; dst: string }> = [];
    if (admin && s1) {
      items.push({ label: `${admin.name} → ${s1.name}`, src: admin.id, dst: s1.id });
    }
    if (s1 && s2) {
      items.push({ label: `${s1.name} → ${s2.name} (même VLAN)`, src: s1.id, dst: s2.id });
    }
    if (s1) {
      items.push({ label: `${s1.name} → Internet`, src: s1.id, dst: INTERNET_TARGET_ID });
    }
    if (admin) {
      items.push({ label: `${admin.name} → ${config.sw.hostname}`, src: admin.id, dst: SWITCH_TARGET_ID });
      items.push({ label: `${admin.name} → ${config.router.hostname}`, src: admin.id, dst: ROUTER_TARGET_ID });
    }
    return items;
  }, [config]);

  return (
    <div className="space-y-5">
      {/* Sandbox Isolation Banner */}
      <div className="rounded-2xl border border-violet-200 bg-gradient-to-r from-violet-50 to-blue-50 p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-violet-600 text-white shadow-xs">
              <FlaskConical className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold text-slate-900">Simulateur &amp; Bac à sable</h1>
                <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-[11px] font-semibold text-violet-800 ring-1 ring-violet-200">
                  100 % virtuel · Aucun risque
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Environnement isolé ({config.sourceLabel}) : teste des pannes, coupe des ports ou change des VLANs pour comprendre les impacts <b>sans jamais toucher à ton vrai réseau Cisco</b>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={cloningReal}
              onClick={() => void handleCloneRealNetwork()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {cloningReal ? 'Clonage…' : 'Cloner mon réseau réel'}
            </button>
            <button
              type="button"
              onClick={handleSaveVirtual}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                hasUnsaved
                  ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
              title="Enregistre l'état virtuel dans le startup-config simulé"
            >
              <Save className="h-3.5 w-3.5" />
              {hasUnsaved ? 'Enregistrer (virtuel)*' : 'Enregistré'}
            </button>
            <button
              type="button"
              onClick={handleSimulatePowerCut}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
              title="Teste ce qui arrive en cas de coupure électrique / reload"
            >
              <Power className="h-3.5 w-3.5" /> Simuler reload
            </button>
            <button
              type="button"
              onClick={handleResetSandbox}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Réinitialiser
            </button>
          </div>
        </div>
      </div>

      {/* Live 4-Pillar Health Indicators */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(
          [
            {
              label: `Admin → ${config.sw.hostname}`,
              ok: health.adminCanReachSwitch,
              okText: 'Accès SSH / Web OK',
              koText: 'Coupé (câble console requis)',
              icon: Network,
            },
            {
              label: `Admin → ${config.router.hostname}`,
              ok: health.adminCanReachRouter,
              okText: 'Routeur joignable',
              koText: 'Routeur injoignable',
              icon: Router,
            },
            {
              label: 'Routage Inter-VLAN',
              ok: health.interVlanWorking,
              okText: 'VLANs interconnectés',
              koText: 'VLANs isolés entre eux',
              icon: Shield,
            },
            {
              label: 'Accès Internet (WAN)',
              ok: health.internetWorking,
              okText: 'Sortie NAT + Box OK',
              koText: 'Internet coupé',
              icon: Globe,
            },
          ] as const
        ).map((card) => {
          const IconComp = card.icon;
          return (
            <div
              key={card.label}
              className={`flex items-center gap-3 rounded-2xl border p-4 shadow-xs transition ${
                card.ok
                  ? 'border-emerald-200 bg-white'
                  : 'border-rose-300 bg-rose-50/70'
              }`}
            >
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  card.ok ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                }`}
              >
                <IconComp className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900">{card.label}</div>
                <div
                  className={`truncate text-[11px] font-medium ${
                    card.ok ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {card.ok ? card.okText : card.koText}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Live Alerts Box */}
      {health.alerts.length > 0 ? (
        <div className="space-y-2">
          {health.alerts.map((alert) => (
            <div
              key={alert.id}
              className={`flex flex-wrap items-start gap-3 rounded-2xl border px-4 py-3 text-xs ${
                alert.severity === 'critical'
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : alert.severity === 'warn'
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-blue-200 bg-blue-50 text-blue-900'
              }`}
            >
              <AlertTriangle
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  alert.severity === 'critical'
                    ? 'text-rose-600'
                    : alert.severity === 'warn'
                      ? 'text-amber-600'
                      : 'text-blue-600'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="font-bold">{alert.title}</div>
                <p className="mt-0.5 opacity-90">{alert.detail}</p>
                <p className="mt-1 font-medium">💡 Comment réparer : {alert.remedy}</p>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Main 2-Column Interactive Lab */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* LEFT COLUMN: Packet Flow Tracer A -> B */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Play className="h-4 w-4 text-blue-600" /> Trajet d&apos;un paquet (A → B)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Visualise chaque saut traversé entre deux machines et vois instantanément où ça bloque.
              </p>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                trace.ok
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-rose-100 text-rose-800'
              }`}
            >
              {trace.ok ? 'Flux OK' : 'Flux bloqué'}
            </span>
          </div>

          {/* Source & Destination Pickers */}
          <div className="mt-4 grid gap-2.5 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 uppercase">
                Depuis (Source)
              </label>
              <select
                value={effectiveSourceId}
                onChange={(e) => setSourceId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
              >
                {config.endpoints.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.name} ({ep.ip})
                  </option>
                ))}
              </select>
            </div>

            <div className="hidden pb-2 text-slate-400 sm:block">
              <ArrowRight className="h-4 w-4" />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 uppercase">
                Vers (Destination)
              </label>
              <select
                value={effectiveDestId}
                onChange={(e) => setDestId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
              >
                <option value={INTERNET_TARGET_ID}>🌐 Internet (8.8.8.8)</option>
                <option value={ROUTER_TARGET_ID}>
                  📡 {config.router.name} ({config.router.mgmtIp})
                </option>
                <option value={SWITCH_TARGET_ID}>
                  🔀 {config.sw.name} ({config.sw.mgmtIp})
                </option>
                {config.endpoints
                  .filter((ep) => ep.id !== effectiveSourceId)
                  .map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      🖥️ {ep.name} ({ep.ip})
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {/* Quick Trace Presets */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {quickTraces.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => {
                  setSourceId(q.src);
                  setDestId(q.dst);
                }}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  effectiveSourceId === q.src && effectiveDestId === q.dst
                    ? 'border-blue-400 bg-blue-50 text-blue-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>

          {/* Step-by-step Hop Diagram */}
          <div className="mt-5 space-y-0">
            {trace.hops.map((hop, idx) => {
              const isLast = idx === trace.hops.length - 1;
              return (
                <div key={`${hop.step}-${hop.title}`} className="relative flex gap-3.5 pb-4 last:pb-0">
                  {!isLast ? (
                    <span
                      aria-hidden="true"
                      className={`absolute top-7 left-[13px] bottom-0 w-[2px] ${
                        hop.status === 'blocked'
                          ? 'bg-rose-300'
                          : hop.status === 'warn'
                            ? 'bg-amber-300'
                            : 'bg-emerald-300'
                      }`}
                    />
                  ) : null}

                  <div className="relative z-10 mt-0.5 shrink-0">
                    {hop.status === 'ok' ? (
                      <CheckCircle2 className="h-7 w-7 rounded-full bg-white text-emerald-600" />
                    ) : hop.status === 'warn' ? (
                      <AlertTriangle className="h-7 w-7 rounded-full bg-white text-amber-500" />
                    ) : (
                      <XCircle className="h-7 w-7 rounded-full bg-white text-rose-600" />
                    )}
                  </div>

                  <div
                    className={`min-w-0 flex-1 rounded-xl border p-3 ${
                      hop.status === 'blocked'
                        ? 'border-rose-200 bg-rose-50/70'
                        : hop.status === 'warn'
                          ? 'border-amber-200 bg-amber-50/60'
                          : 'border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        {hop.step}. {hop.title}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">{hop.subtitle}</span>
                    </div>
                    <p
                      className={`mt-1 text-xs leading-relaxed ${
                        hop.status === 'blocked'
                          ? 'text-rose-800'
                          : hop.status === 'warn'
                            ? 'text-amber-900'
                            : 'text-slate-600'
                      }`}
                    >
                      {hop.detail}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Verdict Summary */}
          <div
            className={`mt-4 rounded-xl border p-3.5 text-xs ${
              trace.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-rose-200 bg-rose-50 text-rose-900'
            }`}
          >
            <div className="font-bold">{trace.summary}</div>
            {trace.remedy ? <p className="mt-1 opacity-90">🛠️ {trace.remedy}</p> : null}
          </div>
        </div>

        {/* RIGHT COLUMN: 1-Click Fault Scenarios & Live Manual Controls */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5">
          <div className="flex gap-1.5 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setRightTab('scenarios')}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                rightTab === 'scenarios'
                  ? 'bg-white text-violet-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Zap className="h-3.5 w-3.5" /> Pannes en 1 clic
            </button>
            <button
              type="button"
              onClick={() => setRightTab('controls')}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                rightTab === 'controls'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sliders className="h-3.5 w-3.5" /> Ports &amp; Réglages
            </button>
          </div>

          {rightTab === 'scenarios' ? (
            <div className="mt-4 space-y-2.5">
              <p className="text-xs text-slate-500">
                Clique sur un scénario pour simuler une panne réaliste et observer immédiatement son impact sur les flux :
              </p>
              {SANDBOX_SCENARIOS.map((sc) => {
                const isActive = activeScenario === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => handleTriggerScenario(sc.id)}
                    className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition ${
                      isActive
                        ? 'border-violet-400 bg-violet-50 ring-1 ring-violet-200'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${
                        sc.severity === 'critical' ? 'bg-rose-500' : 'bg-amber-500'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">{sc.title}</span>
                        {isActive ? (
                          <span className="rounded-md bg-violet-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            Actif
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
                        {sc.shortDesc}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              {/* Router Virtual Controls */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="mb-2.5 flex items-center gap-2 text-xs font-bold text-slate-900">
                  <Router className="h-4 w-4 text-blue-600" /> {config.router.name} ({config.router.hostname})
                </div>
                <div className="space-y-2 text-xs">
                  <label className="flex cursor-pointer items-center justify-between">
                    <span className="text-slate-700">Interface WAN ({config.router.wanInterface})</span>
                    <input
                      type="checkbox"
                      checked={config.router.wanUp}
                      onChange={(e) => {
                        setActiveScenario(null);
                        mutateConfig((prev) => ({
                          ...prev,
                          router: { ...prev.router, wanUp: e.target.checked },
                        }));
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between">
                    <span className="text-slate-700">Interface Trunk ({config.router.trunkInterface})</span>
                    <input
                      type="checkbox"
                      checked={config.router.trunkUp}
                      onChange={(e) => {
                        setActiveScenario(null);
                        mutateConfig((prev) => ({
                          ...prev,
                          router: { ...prev.router, trunkUp: e.target.checked },
                        }));
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between">
                    <span className="text-slate-700">Partage Internet (NAT)</span>
                    <input
                      type="checkbox"
                      checked={config.router.natEnabled}
                      onChange={(e) => {
                        setActiveScenario(null);
                        mutateConfig((prev) => ({
                          ...prev,
                          router: { ...prev.router, natEnabled: e.target.checked },
                        }));
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                  </label>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-slate-700">Pare-feu ZBFW</span>
                    <select
                      value={config.router.firewallMode}
                      onChange={(e) => {
                        setActiveScenario(null);
                        const mode = e.target.value as SandboxFirewallMode;
                        mutateConfig((prev) => ({
                          ...prev,
                          router: { ...prev.router, firewallMode: mode },
                        }));
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold"
                    >
                      <option value="standard">Standard (IN → OUT OK)</option>
                      <option value="block_intervlan">Bloquer inter-VLAN</option>
                      <option value="block_wan">Bloquer Internet</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Switch Virtual Ports */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="mb-2.5 flex items-center gap-2 text-xs font-bold text-slate-900">
                  <Network className="h-4 w-4 text-indigo-600" /> {config.sw.name} ({config.sw.hostname})
                </div>
                <div className="space-y-2">
                  {config.sw.ports.map((port) => {
                    const attached = config.endpoints.filter((e) => e.portName === port.name);
                    return (
                      <div
                        key={port.name}
                        className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 rounded-full ${
                                port.adminUp && port.linkUp ? 'bg-emerald-500' : 'bg-rose-500'
                              }`}
                            />
                            <span className="font-bold text-slate-800">{port.label}</span>
                            {port.description ? (
                              <span className="text-[11px] text-slate-500">{port.description}</span>
                            ) : null}
                            {port.isUplink ? (
                              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                Trunk
                              </span>
                            ) : null}
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setActiveScenario(null);
                              mutateConfig((prev) => {
                                const nextUp = !port.adminUp;
                                return {
                                  ...prev,
                                  sw: {
                                    ...prev.sw,
                                    uplinkUp: port.isUplink ? nextUp : prev.sw.uplinkUp,
                                    ports: prev.sw.ports.map((p) =>
                                      p.name === port.name
                                        ? { ...p, adminUp: nextUp, linkUp: nextUp }
                                        : p,
                                    ),
                                  },
                                };
                              });
                            }}
                            className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold transition ${
                              port.adminUp
                                ? 'bg-emerald-50 text-emerald-700 hover:bg-rose-50 hover:text-rose-700'
                                : 'bg-rose-100 text-rose-700 hover:bg-emerald-50 hover:text-emerald-700'
                            }`}
                          >
                            {port.adminUp ? 'Actif (couper)' : 'Coupé (activer)'}
                          </button>
                        </div>

                        {!port.isUplink ? (
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] text-slate-500">VLAN :</span>
                              <select
                                value={port.vlanId}
                                onChange={(e) => {
                                  setActiveScenario(null);
                                  const nextVlan = Number(e.target.value);
                                  mutateConfig((prev) => ({
                                    ...prev,
                                    sw: {
                                      ...prev.sw,
                                      ports: prev.sw.ports.map((p) =>
                                        p.name === port.name ? { ...p, vlanId: nextVlan } : p,
                                      ),
                                    },
                                  }));
                                }}
                                className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-semibold"
                              >
                                {config.router.vlans.map((v) => (
                                  <option key={v.id} value={v.id}>
                                    VLAN {v.id} ({v.name})
                                  </option>
                                ))}
                              </select>
                            </div>

                            <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] text-slate-600">
                              <input
                                type="checkbox"
                                checked={port.portfast}
                                onChange={(e) => {
                                  setActiveScenario(null);
                                  mutateConfig((prev) => ({
                                    ...prev,
                                    sw: {
                                      ...prev.sw,
                                      ports: prev.sw.ports.map((p) =>
                                        p.name === port.name
                                          ? { ...p, portfast: e.target.checked }
                                          : p,
                                      ),
                                    },
                                  }));
                                }}
                                className="h-3 w-3 rounded border-slate-300 text-blue-600"
                              />
                              PortFast
                            </label>
                          </div>
                        ) : null}

                        {attached.length > 0 ? (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {attached.map((ep) => {
                              const st = health.endpointStatus[ep.id];
                              return (
                                <span
                                  key={ep.id}
                                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium ${
                                    st === 'ok'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : st === 'local_only'
                                        ? 'bg-amber-50 text-amber-800'
                                        : 'bg-rose-50 text-rose-700'
                                  }`}
                                >
                                  {ep.name} · <span className="font-mono">{ep.ip}</span>
                                </span>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
