import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Cable,
  Camera,
  ChevronDown,
  ChevronRight,
  Cpu,
  Edit3,
  ExternalLink,
  Globe,
  HelpCircle,
  Laptop,
  Monitor,
  Network,
  Power,
  Printer,
  RefreshCw,
  RotateCcw,
  Router,
  Search,
  Server,
  Smartphone,
  Tablet,
  Tv,
  Wifi,
} from 'lucide-react';
import type {
  EndpointIcon,
  NetworkTopologyDTO,
  TopologyEndpointDTO,
  TopologyNodeDTO,
  TopologyPortDTO,
} from '@gr/shared';
import { api } from '../api/client';
import { Modal } from '../components/Modal';

interface TopologyPageProps {
  onNavigate: (page: string) => void;
  onToast: (message: string, kind?: 'ok' | 'ko' | 'info') => void;
}

const ICON_OPTIONS: ReadonlyArray<{ value: EndpointIcon; label: string }> = [
  { value: 'pc', label: 'PC fixe' },
  { value: 'laptop', label: 'PC portable' },
  { value: 'phone', label: 'Smartphone' },
  { value: 'tablet', label: 'Tablette' },
  { value: 'server', label: 'Serveur / NAS' },
  { value: 'printer', label: 'Imprimante' },
  { value: 'camera', label: 'Caméra IP' },
  { value: 'wifi', label: 'Borne Wi-Fi' },
  { value: 'tv', label: 'TV / Console' },
  { value: 'iot', label: 'Objet connecté' },
  { value: 'switch', label: 'Switch' },
  { value: 'router', label: 'Routeur / Box' },
  { value: 'unknown', label: 'Autre / Auto' },
];

function EndpointIconGraphic({ icon, className = 'h-6 w-6' }: { icon: EndpointIcon; className?: string }) {
  switch (icon) {
    case 'pc':
      return <Monitor className={className} />;
    case 'laptop':
      return <Laptop className={className} />;
    case 'phone':
      return <Smartphone className={className} />;
    case 'tablet':
      return <Tablet className={className} />;
    case 'server':
      return <Server className={className} />;
    case 'printer':
      return <Printer className={className} />;
    case 'camera':
      return <Camera className={className} />;
    case 'wifi':
      return <Wifi className={className} />;
    case 'tv':
      return <Tv className={className} />;
    case 'iot':
      return <Cpu className={className} />;
    case 'router':
      return <Router className={className} />;
    case 'switch':
      return <Network className={className} />;
    default:
      return <HelpCircle className={className} />;
  }
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function openPanelPopup(url: string, targetName: string): boolean {
  if (!isSafeHttpUrl(url)) return false;
  const width = Math.min(1280, Math.max(820, window.screen.availWidth - 120));
  const height = Math.min(840, Math.max(620, window.screen.availHeight - 100));
  const left = Math.max(0, Math.round((window.screen.availWidth - width) / 2));
  const top = Math.max(0, Math.round((window.screen.availHeight - height) / 2));
  const safeWindowName = `panel_${targetName.replace(/[^a-zA-Z0-9_]/g, '_')}`;
  const features = `popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`;
  const win = window.open(url.trim(), safeWindowName, features);
  if (win) {
    win.focus();
    return true;
  }
  return false;
}

function LinkBars({ active }: { active: boolean }) {
  return (
    <span className="inline-flex items-end gap-[2px]" title={active ? 'Lien actif' : 'Inactif'}>
      <span className={`h-1.5 w-[3px] rounded-xs ${active ? 'bg-emerald-500' : 'bg-slate-300'}`} />
      <span className={`h-2.5 w-[3px] rounded-xs ${active ? 'bg-emerald-500' : 'bg-slate-300'}`} />
      <span className={`h-3.5 w-[3px] rounded-xs ${active ? 'bg-emerald-500' : 'bg-slate-300'}`} />
    </span>
  );
}

function formatPortPillLabel(port: TopologyPortDTO, role: 'router' | 'switch'): string {
  if (role === 'router') {
    return port.short || port.label;
  }
  if (/^\d+$/.test(port.label)) {
    return `Port ${port.label}`;
  }
  return port.label || port.short;
}

function matchesSearch(
  query: string,
  node: TopologyNodeDTO,
  port: TopologyPortDTO,
  ep?: TopologyEndpointDTO,
): boolean {
  if (!query) return true;
  const hay = [
    node.name,
    node.hostname,
    node.mgmtIp ?? '',
    port.name,
    port.label,
    port.description,
    port.ip ?? '',
    port.vlan ? `vlan ${port.vlan}` : '',
    ep?.displayName ?? '',
    ep?.hostname ?? '',
    ep?.ip ?? '',
    ep?.mac ?? '',
    ep?.vendor ?? '',
    ep?.notes ?? '',
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(query);
}

interface PortSection {
  readonly id: string;
  readonly title: string;
  readonly icon: 'ethernet' | 'uplink' | 'router';
  readonly ports: TopologyPortDTO[];
}

function groupPortsIntoSections(node: TopologyNodeDTO): PortSection[] {
  if (node.role === 'router') {
    return [
      {
        id: `${node.deviceId}:router`,
        title: 'Interfaces',
        icon: 'router',
        ports: node.ports,
      },
    ];
  }

  const uplinks: TopologyPortDTO[] = [];
  const access: TopologyPortDTO[] = [];
  for (const port of node.ports) {
    const num = Number(port.label);
    const isHighUplink =
      port.isUplink ||
      port.mediaKind === 'sfp' ||
      port.mediaKind === 'aui' ||
      port.label === 'A' ||
      port.label === 'B' ||
      (Number.isInteger(num) && num >= 25);
    if (isHighUplink) {
      uplinks.push(port);
    } else {
      access.push(port);
    }
  }

  const sections: PortSection[] = [];
  if (access.length > 0) {
    sections.push({
      id: `${node.deviceId}:eth`,
      title: 'Ethernet',
      icon: 'ethernet',
      ports: access,
    });
  }
  if (uplinks.length > 0) {
    sections.push({
      id: `${node.deviceId}:uplinks`,
      title: 'Uplinks & SFP',
      icon: 'uplink',
      ports: uplinks,
    });
  }
  return sections;
}

function HardwareBox({
  node,
  compact = false,
  onOpenDevice,
}: {
  node: TopologyNodeDTO;
  compact?: boolean;
  onOpenDevice: (deviceId: string) => void;
}) {
  const isRouter = node.role === 'router';
  return (
    <button
      type="button"
      onClick={() => onOpenDevice(node.deviceId)}
      className={`group relative flex flex-col items-center rounded-xl border-2 bg-white text-center transition hover:border-blue-400 hover:shadow-md ${
        node.reachable ? 'border-slate-300' : 'border-rose-200 bg-rose-50/30'
      } ${compact ? 'min-w-[168px] px-4 py-3' : 'min-w-[196px] px-5 py-4 shadow-xs'}`}
    >
      <span
        className={`absolute top-2.5 right-2.5 h-2.5 w-2.5 rounded-full ring-2 ring-white ${
          node.reachable ? 'bg-emerald-500' : 'bg-rose-500'
        }`}
        title={node.reachable ? 'En ligne' : 'Hors ligne'}
      />

      {/* Minimalist hardware silhouette inspired by Livebox card */}
      <div
        className={`flex items-center justify-center rounded-xl transition ${
          isRouter
            ? 'h-12 w-16 bg-slate-800 text-white shadow-inner group-hover:bg-slate-900'
            : 'h-10 w-20 bg-slate-700 text-white shadow-inner group-hover:bg-slate-800'
        }`}
      >
        {isRouter ? <Router className="h-6 w-6" /> : <Network className="h-6 w-6" />}
      </div>

      <div className="mt-2.5 flex items-center gap-1 text-sm font-bold text-slate-900">
        <span>{node.name}</span>
        <ExternalLink className="h-3 w-3 text-slate-400 opacity-0 transition group-hover:opacity-100" />
      </div>
      <div className="mt-0.5 text-[11px] text-slate-500">
        {node.hostname && node.hostname !== node.name ? `${node.hostname} · ` : ''}
        {node.mgmtIp ?? 'Console'}
      </div>
      {node.model ? (
        <div className="mt-0.5 max-w-[175px] truncate text-[10px] text-slate-400">{node.model}</div>
      ) : null}
    </button>
  );
}

interface SelectedEndpointCtx {
  readonly node: TopologyNodeDTO;
  readonly port: TopologyPortDTO;
  readonly endpoint: TopologyEndpointDTO;
}

function DeviceTree({
  node,
  childrenByParentPort,
  showEmptyPorts,
  searchQuery,
  collapsedSections,
  onToggleSection,
  onOpenDevice,
  onSelectEndpoint,
  nested = false,
}: {
  node: TopologyNodeDTO;
  childrenByParentPort: Map<string, TopologyNodeDTO[]>;
  showEmptyPorts: boolean;
  searchQuery: string;
  collapsedSections: Set<string>;
  onToggleSection: (sectionId: string) => void;
  onOpenDevice: (deviceId: string) => void;
  onSelectEndpoint: (ctx: SelectedEndpointCtx) => void;
  nested?: boolean;
}) {
  const sections = useMemo(() => groupPortsIntoSections(node), [node]);

  const visibleSections = useMemo(() => {
    return sections
      .map((sec) => {
        const ports = sec.ports.filter((port) => {
          const linkedChildren = childrenByParentPort.get(`${node.deviceId}|${port.name}`) ?? [];
          const hasActivity =
            port.state === 'up' || port.endpoints.length > 0 || linkedChildren.length > 0;
          if (!showEmptyPorts && !searchQuery && !hasActivity) {
            return false;
          }
          if (!searchQuery) return true;
          if (matchesSearch(searchQuery, node, port)) return true;
          return port.endpoints.some((ep) => matchesSearch(searchQuery, node, port, ep));
        });
        return { ...sec, ports };
      })
      .filter((sec) => sec.ports.length > 0 || showEmptyPorts);
  }, [sections, childrenByParentPort, node, showEmptyPorts, searchQuery]);

  return (
    <div className="inline-flex flex-col items-start">
      <HardwareBox node={node} compact={nested} onOpenDevice={onOpenDevice} />

      {!node.reachable && node.ports.length === 0 ? (
        <div className="ml-8 flex items-center pt-3">
          <div className="h-6 w-[1.5px] bg-rose-200" />
          <div className="ml-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{node.error || "Impossible de joindre cet appareil."}</span>
          </div>
        </div>
      ) : null}

      {visibleSections.length > 0 ? (
        <div className="relative ml-10 flex flex-col pt-4">
          {visibleSections.map((sec, secIdx) => {
            const isLastSection = secIdx === visibleSections.length - 1;
            const collapsed = collapsedSections.has(sec.id);

            return (
              <div key={sec.id} className="relative pl-10 pb-5 last:pb-0">
                {/* Main vertical trunk from root box down to each section */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 left-0 w-[1.5px] bg-slate-300"
                  style={{ height: isLastSection ? '24px' : '100%' }}
                />
                {/* Horizontal connector from trunk into dark section header */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-[23px] left-0 h-[1.5px] w-10 bg-slate-300"
                />

                {/* Dark Livebox-style Section Badge (e.g. Ethernet / Uplinks) */}
                <button
                  type="button"
                  onClick={() => onToggleSection(sec.id)}
                  className="inline-flex items-center gap-2.5 rounded-lg bg-slate-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-700"
                >
                  {sec.icon === 'router' ? (
                    <Router className="h-4 w-4 text-slate-200" />
                  ) : sec.icon === 'uplink' ? (
                    <Cable className="h-4 w-4 text-slate-200" />
                  ) : (
                    <Network className="h-4 w-4 text-slate-200" />
                  )}
                  <span>{sec.title}</span>
                  <span className="rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] font-medium text-slate-100">
                    {sec.ports.length}
                  </span>
                  {collapsed ? (
                    <ChevronRight className="h-3.5 w-3.5 text-slate-300" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-slate-300" />
                  )}
                </button>

                {/* Ports list dropping vertically under the dark section badge */}
                {!collapsed ? (
                  <div className="relative ml-6 flex flex-col pt-3">
                    {sec.ports.length === 0 ? (
                      <div className="pl-4 text-xs text-slate-400 italic">
                        Aucun port actif dans cette section.
                      </div>
                    ) : (
                      sec.ports.map((port, pIdx) => {
                        const isLastPort = pIdx === sec.ports.length - 1;
                        const linkedChildren =
                          childrenByParentPort.get(`${node.deviceId}|${port.name}`) ?? [];
                        const linkedChildIds = new Set(linkedChildren.map((c) => c.deviceId));
                        // Filter out endpoints that are already rendered as full nested child switch trees
                        const leafEndpoints = port.endpoints.filter(
                          (ep) => !ep.linkedDeviceId || !linkedChildIds.has(ep.linkedDeviceId),
                        );
                        const hasBranches = leafEndpoints.length > 0 || linkedChildren.length > 0;
                        const pillLabel = formatPortPillLabel(port, node.role);

                        return (
                          <div
                            key={port.name}
                            className={`relative pl-6 ${isLastPort ? 'pb-1' : 'pb-4'}`}
                          >
                            {/* Vertical spine connecting Port 1 -> Port 2 -> Port 3... */}
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute top-0 left-0 w-[1.5px] bg-slate-300"
                              style={{ height: isLastPort ? '16px' : '100%' }}
                            />
                            {/* Short horizontal tick into port pill */}
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute top-[15px] left-0 h-[1.5px] w-6 bg-slate-300"
                            />

                            {/* Port Row */}
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium shadow-2xs ${
                                  port.state === 'up'
                                    ? 'border-slate-300 bg-white text-slate-800'
                                    : port.state === 'disabled'
                                      ? 'border-rose-200 bg-rose-50/70 text-rose-700'
                                      : 'border-slate-200 bg-slate-50 text-slate-500'
                                }`}
                                title={`${port.name} · ${port.stateText}${port.hardware ? ` · ${port.hardware}` : ''}`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    port.state === 'up'
                                      ? 'bg-emerald-500'
                                      : port.state === 'disabled'
                                        ? 'bg-rose-500'
                                        : 'bg-slate-300'
                                  }`}
                                />
                                <span>{pillLabel}</span>
                              </span>

                              {port.ip ? (
                                <span className="font-mono text-[11px] text-slate-500">
                                  {port.ip}
                                </span>
                              ) : null}

                              {port.vlan && port.vlan !== 1 ? (
                                <span className="rounded-md bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                                  VLAN {port.vlan}
                                </span>
                              ) : null}

                              {port.description ? (
                                <span className="text-[11px] text-slate-500">
                                  · {port.description}
                                </span>
                              ) : null}

                              {port.state === 'up' && !hasBranches && node.role === 'switch' ? (
                                <span className="text-[11px] text-emerald-600">
                                  · Lien actif (aucune MAC apprise)
                                </span>
                              ) : null}
                            </div>

                            {/* Horizontal Livebox-style branch for endpoints connected to this port */}
                            {leafEndpoints.length > 0 ? (
                              <div className="relative mt-2 ml-4 flex flex-wrap items-start gap-4 pt-1 pl-6">
                                {/* Vertical drop from port pill + horizontal rail */}
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute top-0 left-0 h-[28px] w-[1.5px] bg-slate-300"
                                />
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute top-[27px] left-0 h-[1.5px] w-6 bg-slate-300"
                                />

                                {leafEndpoints.map((ep, epIdx) => (
                                  <div
                                    key={`${port.name}:${ep.mac}`}
                                    className="relative flex items-center"
                                  >
                                    {epIdx > 0 ? (
                                      <span
                                        aria-hidden="true"
                                        className="pointer-events-none -ml-4 mr-0 h-[1.5px] w-4 bg-slate-300"
                                      />
                                    ) : null}

                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (ep.linkedDeviceId) {
                                          onOpenDevice(ep.linkedDeviceId);
                                        } else {
                                          onSelectEndpoint({ node, port, endpoint: ep });
                                        }
                                      }}
                                      className="group flex flex-col items-center rounded-xl border border-transparent px-3 py-2 text-center transition hover:border-slate-200 hover:bg-slate-50"
                                      title={
                                        ep.linkedDeviceId
                                          ? `Ouvrir ${ep.displayName}`
                                          : 'Cliquer pour voir les détails ou renommer'
                                      }
                                    >
                                      <div className="relative flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-700 transition group-hover:bg-blue-50 group-hover:text-blue-700">
                                        <EndpointIconGraphic icon={ep.icon} className="h-5 w-5" />
                                        {ep.panelUrl ? (
                                          <span
                                            className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-blue-600 text-white shadow-xs ring-2 ring-white"
                                            title={`Panel configuré : ${ep.panelUrl}`}
                                          >
                                            <Globe className="h-2.5 w-2.5" />
                                          </span>
                                        ) : null}
                                        {!ep.linkedDeviceId ? (
                                          <span className="absolute -top-1 -right-1 hidden h-4 w-4 items-center justify-center rounded-full bg-white text-slate-500 shadow-xs ring-1 ring-slate-200 group-hover:flex">
                                            <Edit3 className="h-2.5 w-2.5" />
                                          </span>
                                        ) : null}
                                      </div>

                                      <span className="mt-1.5 max-w-[132px] truncate text-xs font-semibold text-slate-800">
                                        {ep.displayName}
                                      </span>

                                      <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-500">
                                        <span className="font-mono">
                                          {ep.ip ??
                                            (ep.neighborInfo
                                              ? ep.neighborInfo.remotePort
                                              : ep.mac.slice(-8).toUpperCase())}
                                        </span>
                                        <LinkBars active={port.state === 'up'} />
                                      </span>
                                    </button>
                                  </div>
                                ))}
                              </div>
                            ) : null}

                            {/* Nested managed child switches hanging off this router/switch port */}
                            {linkedChildren.length > 0 ? (
                              <div className="relative mt-3 ml-4 space-y-6 pl-8">
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute top-0 left-0 h-10 w-[1.5px] bg-slate-300"
                                />
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute top-10 left-0 h-[1.5px] w-8 bg-slate-300"
                                />
                                {linkedChildren.map((child) => (
                                  <DeviceTree
                                    key={child.deviceId}
                                    node={child}
                                    childrenByParentPort={childrenByParentPort}
                                    showEmptyPorts={showEmptyPorts}
                                    searchQuery={searchQuery}
                                    collapsedSections={collapsedSections}
                                    onToggleSection={onToggleSection}
                                    onOpenDevice={onOpenDevice}
                                    onSelectEndpoint={onSelectEndpoint}
                                    nested
                                  />
                                ))}
                              </div>
                            ) : null}
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function TopologyPage({ onNavigate, onToast }: TopologyPageProps) {
  const [topology, setTopology] = useState<NetworkTopologyDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showEmptyPorts, setShowEmptyPorts] = useState(false);
  const [search, setSearch] = useState('');
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());

  // Endpoint details / rename modal state
  const [selected, setSelected] = useState<SelectedEndpointCtx | null>(null);
  const [aliasLabel, setAliasLabel] = useState('');
  const [aliasIcon, setAliasIcon] = useState<EndpointIcon>('unknown');
  const [aliasNotes, setAliasNotes] = useState('');
  const [aliasPanelUrl, setAliasPanelUrl] = useState('');
  const [savingAlias, setSavingAlias] = useState(false);
  const [sendingWol, setSendingWol] = useState(false);

  const loadTopology = useCallback(async (force = false) => {
    setLoading(true);
    setError(null);
    const res = await api.getTopology(!force);
    setLoading(false);
    if (res.ok && res.data) {
      setTopology(res.data);
    } else {
      setError(res.error ?? 'Impossible de charger la carte réseau.');
    }
  }, []);

  useEffect(() => {
    void loadTopology(false);
  }, [loadTopology]);

  function handleToggleSection(sectionId: string) {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionId)) {
        next.delete(sectionId);
      } else {
        next.add(sectionId);
      }
      return next;
    });
  }

  function openEndpointModal(ctx: SelectedEndpointCtx) {
    setSelected(ctx);
    setAliasLabel(ctx.endpoint.customLabel ?? ctx.endpoint.hostname ?? '');
    setAliasIcon(ctx.endpoint.icon);
    setAliasNotes(ctx.endpoint.notes ?? '');
    setAliasPanelUrl(ctx.endpoint.panelUrl ?? '');
  }

  async function handleSaveAlias(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const trimmedUrl = aliasPanelUrl.trim();
    if (trimmedUrl && !isSafeHttpUrl(trimmedUrl)) {
      onToast("L'URL du panel doit commencer par http:// ou https://.", 'ko');
      return;
    }
    setSavingAlias(true);
    const res = await api.saveEndpointAlias({
      mac: selected.endpoint.mac,
      label: aliasLabel.trim(),
      icon: aliasIcon,
      notes: aliasNotes.trim(),
      panelUrl: trimmedUrl,
    });
    setSavingAlias(false);
    if (res.ok) {
      onToast('Fiche de l’appareil enregistrée.', 'ok');
      setSelected(null);
      void loadTopology(true);
    } else {
      onToast(res.error ?? "Impossible d'enregistrer ces réglages.", 'ko');
    }
  }

  async function handleSendWol() {
    if (!selected || selected.endpoint.mac.startsWith('neighbor:')) return;
    setSendingWol(true);
    const res = await api.sendWol(selected.endpoint.mac, selected.endpoint.ip ?? undefined);
    setSendingWol(false);
    if (res.ok && res.data) {
      onToast(res.data.message, 'ok');
    } else {
      onToast(res.error ?? 'Échec de l’envoi Wake-on-LAN.', 'ko');
    }
  }

  async function handleResetAlias() {
    if (!selected) return;
    setSavingAlias(true);
    const res = await api.deleteEndpointAlias(selected.endpoint.mac);
    setSavingAlias(false);
    if (res.ok) {
      onToast('Nom personnalisé supprimé.', 'info');
      setSelected(null);
      void loadTopology(true);
    } else {
      onToast(res.error ?? 'Suppression impossible.', 'ko');
    }
  }

  const { rootNodes, childrenByParentPort } = useMemo(() => {
    const nodes = topology?.nodes ?? [];
    const byId = new Map(nodes.map((n) => [n.deviceId, n]));
    const childMap = new Map<string, TopologyNodeDTO[]>();
    const attachedChildIds = new Set<string>();

    for (const node of nodes) {
      if (!node.uplinkDeviceId || node.uplinkDeviceId === node.deviceId) continue;
      const parent = byId.get(node.uplinkDeviceId);
      if (!parent || !parent.reachable) continue;

      const matchedParentPort =
        parent.ports.find(
          (p) =>
            node.parentPort &&
            (p.name.toLowerCase() === node.parentPort.toLowerCase() ||
              p.short.toLowerCase() === node.parentPort.toLowerCase() ||
              p.name.replace(/\s+/g, '').toLowerCase() ===
                node.parentPort.replace(/\s+/g, '').toLowerCase() ||
              p.endpoints.some((e) => e.linkedDeviceId === node.deviceId)),
        ) ??
        parent.ports.find((p) => p.endpoints.some((e) => e.linkedDeviceId === node.deviceId));

      if (matchedParentPort) {
        const key = `${parent.deviceId}|${matchedParentPort.name}`;
        const list = childMap.get(key) ?? [];
        list.push(node);
        childMap.set(key, list);
        attachedChildIds.add(node.deviceId);
      }
    }

    const roots = nodes.filter((n) => !attachedChildIds.has(n.deviceId));
    // Routers first, then switches
    roots.sort((a, b) => (a.role === b.role ? 0 : a.role === 'router' ? -1 : 1));
    return { rootNodes: roots, childrenByParentPort: childMap };
  }, [topology]);

  const searchQuery = search.trim().toLowerCase();

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Carte réseau</h1>
            <p className="mt-1 text-sm text-slate-500">
              Vue arborescente des équipements branchés sur chaque routeur, switch et port.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadTopology(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              {loading ? 'Analyse en cours…' : 'Actualiser la carte'}
            </button>
          </div>
        </div>

        {/* Filter bar + summary */}
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrer par nom, IP, MAC, port, VLAN…"
              className="w-full rounded-xl border border-slate-200 py-2 pr-3 pl-9 text-xs focus:border-blue-500 focus:outline-none"
            />
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 select-none hover:bg-slate-100">
            <input
              type="checkbox"
              checked={showEmptyPorts}
              onChange={(e) => setShowEmptyPorts(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            Afficher les ports libres
          </label>

          {topology ? (
            <div className="ml-auto flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
              <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                {topology.summary.reachableDevices}/{topology.summary.managedDevices} appareils Cisco
              </span>
              <span className="rounded-lg bg-emerald-50 px-2.5 py-1 font-medium text-emerald-700">
                {topology.summary.activePorts} ports actifs
              </span>
              <span className="rounded-lg bg-blue-50 px-2.5 py-1 font-medium text-blue-700">
                {topology.summary.connectedEndpoints} équipements branchés
              </span>
              <span>· {topology.fetchedAt}</span>
            </div>
          ) : null}
        </div>
      </div>

      {/* Loading State */}
      {loading && !topology ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white p-14 text-sm text-slate-600 shadow-xs">
          <RefreshCw className="h-6 w-6 animate-spin text-blue-600" />
          <span>Lecture des tables MAC, ARP, DHCP et voisins CDP/LLDP…</span>
        </div>
      ) : null}

      {/* Error State */}
      {error && !topology ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6">
          <div className="font-semibold text-rose-900">Impossible de construire la carte réseau.</div>
          <p className="mt-1 text-sm text-rose-700">{error}</p>
          <button
            type="button"
            onClick={() => void loadTopology(true)}
            className="mt-4 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            Réessayer
          </button>
        </div>
      ) : null}

      {/* Livebox-style Clean Tree Canvas */}
      {topology ? (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
          {rootNodes.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              Aucun équipement Cisco configuré. Ajoutez-en un dans les Paramètres.
            </div>
          ) : (
            <div className="flex flex-col gap-10">
              {rootNodes.map((rootNode) => (
                <DeviceTree
                  key={rootNode.deviceId}
                  node={rootNode}
                  childrenByParentPort={childrenByParentPort}
                  showEmptyPorts={showEmptyPorts}
                  searchQuery={searchQuery}
                  collapsedSections={collapsedSections}
                  onToggleSection={handleToggleSection}
                  onOpenDevice={(id) => onNavigate(`device:${id}`)}
                  onSelectEndpoint={openEndpointModal}
                />
              ))}
            </div>
          )}

          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-[11px] text-slate-400">
            <span>
              Astuce : cliquez sur un équipement branché pour le renommer et choisir son icône, ou sur un routeur/switch pour ouvrir sa façade.
            </span>
            <span className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-emerald-500" /> Actif
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-slate-300" /> Libre
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-rose-500" /> Désactivé
              </span>
            </span>
          </div>
        </div>
      ) : null}

      {/* Endpoint Details & Rename Modal */}
      {selected ? (
        <Modal
          title={selected.endpoint.displayName}
          subtitle={`${selected.node.name} · ${formatPortPillLabel(selected.port, selected.node.role)}`}
          icon={<EndpointIconGraphic icon={aliasIcon} className="h-5 w-5" />}
          onClose={() => setSelected(null)}
          size="md"
        >
          <div className="space-y-4">
            {isSafeHttpUrl(aliasPanelUrl) ? (
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] font-semibold text-blue-700 uppercase">
                    Interface web
                  </div>
                  <div className="truncate font-mono text-xs text-blue-950">
                    {aliasPanelUrl.trim()}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const opened = openPanelPopup(aliasPanelUrl, selected.endpoint.mac);
                      if (!opened) {
                        onToast(
                          'Le navigateur a bloqué la fenêtre pop-up : autorisez les pop-ups pour localhost.',
                          'ko',
                        );
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Ouvrir le panel
                  </button>
                  <a
                    href={aliasPanelUrl.trim()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center rounded-lg border border-blue-200 bg-white p-1.5 text-blue-700 transition hover:bg-blue-100"
                    title="Ouvrir dans un nouvel onglet"
                  >
                    <Globe className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-slate-50 p-3 text-xs">
              <div>
                <div className="text-[10px] font-semibold text-slate-400 uppercase">Branché sur</div>
                <div className="mt-0.5 font-semibold text-slate-800">
                  {selected.node.name} · {formatPortPillLabel(selected.port, selected.node.role)}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold text-slate-400 uppercase">Adresse IP</div>
                <div className="mt-0.5 font-mono text-slate-800">
                  {selected.endpoint.ip ?? 'Non connue'}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold text-slate-400 uppercase">Adresse MAC</div>
                <div className="mt-0.5 font-mono text-slate-800">
                  {selected.endpoint.mac.toUpperCase()}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold text-slate-400 uppercase">Fabricant</div>
                <div className="mt-0.5 text-slate-800">
                  {selected.endpoint.vendor ?? 'Inconnu'}
                </div>
              </div>
              {selected.endpoint.vlan ? (
                <div>
                  <div className="text-[10px] font-semibold text-slate-400 uppercase">VLAN</div>
                  <div className="mt-0.5 font-semibold text-blue-700">
                    VLAN {selected.endpoint.vlan}
                  </div>
                </div>
              ) : null}
              {selected.endpoint.hostname ? (
                <div>
                  <div className="text-[10px] font-semibold text-slate-400 uppercase">Nom détecté</div>
                  <div className="mt-0.5 font-mono text-slate-700">
                    {selected.endpoint.hostname}
                  </div>
                </div>
              ) : null}
            </div>

            {!selected.endpoint.mac.startsWith('neighbor:') ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                <div className="text-xs text-slate-600">
                  <span className="font-semibold text-slate-800">Wake-on-LAN</span> · Allumer cette machine à distance
                </div>
                <button
                  type="button"
                  disabled={sendingWol}
                  onClick={() => void handleSendWol()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Power className="h-3.5 w-3.5" />
                  {sendingWol ? 'Envoi…' : 'Allumer (WoL)'}
                </button>
              </div>
            ) : null}

            <form onSubmit={handleSaveAlias} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Nom personnalisé
                </label>
                <input
                  type="text"
                  value={aliasLabel}
                  onChange={(e) => setAliasLabel(e.target.value)}
                  placeholder="ex. PC Bureau, Caméra entrée, NAS…"
                  maxLength={60}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Icône</label>
                <div className="mt-1.5 grid grid-cols-4 gap-1.5">
                  {ICON_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setAliasIcon(opt.value)}
                      className={`flex flex-col items-center gap-1 rounded-xl border p-2 text-[10px] font-medium transition ${
                        aliasIcon === opt.value
                          ? 'border-blue-500 bg-blue-50 text-blue-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <EndpointIconGraphic icon={opt.value} className="h-4 w-4" />
                      <span className="truncate">{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  URL du panel web (facultatif)
                </label>
                <input
                  type="url"
                  value={aliasPanelUrl}
                  onChange={(e) => setAliasPanelUrl(e.target.value)}
                  placeholder="ex. https://192.168.10.5:8006 ou http://192.168.10.10"
                  maxLength={240}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
                />
                {selected.endpoint.ip ? (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {(
                      [
                        ['HTTP', `http://${selected.endpoint.ip}`],
                        ['HTTPS', `https://${selected.endpoint.ip}`],
                        ['Proxmox (:8006)', `https://${selected.endpoint.ip}:8006`],
                        ['Port 8080', `http://${selected.endpoint.ip}:8080`],
                      ] as const
                    ).map(([label, presetUrl]) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setAliasPanelUrl(presetUrl)}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Note (facultatif)
                </label>
                <input
                  type="text"
                  value={aliasNotes}
                  onChange={(e) => setAliasNotes(e.target.value)}
                  placeholder="ex. Salon, bureau 2e étage…"
                  maxLength={120}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-2">
                {selected.endpoint.customLabel ||
                selected.endpoint.notes ||
                selected.endpoint.panelUrl ? (
                  <button
                    type="button"
                    disabled={savingAlias}
                    onClick={() => void handleResetAlias()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Réinitialiser
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={savingAlias}
                    className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {savingAlias ? 'Enregistrement…' : 'Enregistrer'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
