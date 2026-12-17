import type { EndpointIcon, NetworkTopologyDTO } from './schemas.js';

export type SandboxFirewallMode = 'standard' | 'block_intervlan' | 'block_wan';

export interface SandboxVlan {
  readonly id: number;
  readonly name: string;
  readonly interfaceName: string;
  readonly gatewayIp: string;
  readonly subnetPrefix: string; // e.g. "192.168.10"
  readonly dhcpEnabled: boolean;
  readonly up: boolean;
}

export interface SandboxPort {
  readonly name: string;
  readonly label: string;
  readonly vlanId: number;
  readonly adminUp: boolean;
  readonly linkUp: boolean;
  readonly portfast: boolean;
  readonly description: string;
  readonly isUplink: boolean;
}

export interface SandboxEndpoint {
  readonly id: string;
  readonly name: string;
  readonly icon: EndpointIcon;
  readonly mac: string;
  readonly ip: string;
  readonly gateway: string;
  readonly ipMode: 'static' | 'dhcp';
  readonly portName: string;
  readonly isAdminPc?: boolean;
}

export interface SandboxConfig {
  readonly sourceLabel: string;
  readonly clonedFromReal: boolean;
  readonly router: {
    readonly name: string;
    readonly hostname: string;
    readonly model: string;
    readonly mgmtIp: string;
    readonly wanInterface: string;
    readonly wanIp: string;
    readonly wanUp: boolean;
    readonly trunkInterface: string;
    readonly trunkUp: boolean;
    readonly natEnabled: boolean;
    readonly firewallMode: SandboxFirewallMode;
    readonly vlans: readonly SandboxVlan[];
  };
  readonly sw: {
    readonly name: string;
    readonly hostname: string;
    readonly model: string;
    readonly mgmtIp: string;
    readonly mgmtVlan: number;
    readonly uplinkPort: string;
    readonly uplinkUp: boolean;
    readonly allowedTrunkVlans: readonly number[];
    readonly ports: readonly SandboxPort[];
  };
  readonly endpoints: readonly SandboxEndpoint[];
}

export interface SandboxAlert {
  readonly id: string;
  readonly severity: 'critical' | 'warn' | 'info';
  readonly title: string;
  readonly detail: string;
  readonly remedy: string;
}

export type EndpointHealthStatus = 'ok' | 'local_only' | 'isolated' | 'conflict';

export interface SandboxHealthReport {
  readonly adminCanReachSwitch: boolean;
  readonly adminCanReachRouter: boolean;
  readonly interVlanWorking: boolean;
  readonly internetWorking: boolean;
  readonly alerts: readonly SandboxAlert[];
  readonly endpointStatus: Record<string, EndpointHealthStatus>;
  readonly ipConflicts: ReadonlyArray<{ ip: string; endpointIds: string[] }>;
}

export interface PacketHop {
  readonly step: number;
  readonly title: string;
  readonly subtitle: string;
  readonly status: 'ok' | 'warn' | 'blocked';
  readonly detail: string;
}

export interface PacketTraceResult {
  readonly ok: boolean;
  readonly sourceLabel: string;
  readonly destinationLabel: string;
  readonly pathKind: 'l2_same_vlan' | 'l3_inter_vlan' | 'wan_internet' | 'mgmt_device';
  readonly hops: readonly PacketHop[];
  readonly summary: string;
  readonly remedy?: string;
}

export type SandboxScenarioId =
  | 'wan_down'
  | 'trunk_cut'
  | 'admin_port_shutdown'
  | 'wrong_vlan_server'
  | 'ip_conflict'
  | 'firewall_block_intervlan'
  | 'nat_disabled'
  | 'stp_no_portfast_dhcp';

export interface SandboxScenarioMeta {
  readonly id: SandboxScenarioId;
  readonly title: string;
  readonly shortDesc: string;
  readonly severity: 'critical' | 'warn';
  readonly recommendedSourceId: string;
  readonly recommendedDestId: string;
}

export const INTERNET_TARGET_ID = '__internet__';
export const ROUTER_TARGET_ID = '__router__';
export const SWITCH_TARGET_ID = '__switch__';

export const SANDBOX_SCENARIOS: readonly SandboxScenarioMeta[] = [
  {
    id: 'trunk_cut',
    title: 'Câble Trunk R1 ↔ SW1 coupé',
    shortDesc: 'Coupe gi25 entre le switch et le routeur : le L2 local survit, tout l’inter-VLAN et Internet tombent.',
    severity: 'critical',
    recommendedSourceId: 'admin-pc',
    recommendedDestId: 'truenas',
  },
  {
    id: 'admin_port_shutdown',
    title: 'Couper son propre port Admin',
    shortDesc: 'Simule un shutdown accidentel sur le port de ton PC : perte totale du contrôle SSH/web.',
    severity: 'critical',
    recommendedSourceId: 'admin-pc',
    recommendedDestId: SWITCH_TARGET_ID,
  },
  {
    id: 'wrong_vlan_server',
    title: 'Erreur de VLAN sur un serveur',
    shortDesc: 'Déplace le port de TrueNAS (192.168.10.10) dans le VLAN 20 par erreur.',
    severity: 'warn',
    recommendedSourceId: 'admin-pc',
    recommendedDestId: 'truenas',
  },
  {
    id: 'wan_down',
    title: 'Box / câble WAN débranché',
    shortDesc: 'Coupe Gi0/0 vers la box : tes serveurs locaux restent accessibles mais Internet est coupé.',
    severity: 'warn',
    recommendedSourceId: 'truenas',
    recommendedDestId: INTERNET_TARGET_ID,
  },
  {
    id: 'ip_conflict',
    title: 'Conflit d’adresse IP',
    shortDesc: 'Une deuxième machine prend la même IP fixe (192.168.10.10) que le serveur.',
    severity: 'critical',
    recommendedSourceId: 'admin-pc',
    recommendedDestId: 'truenas',
  },
  {
    id: 'firewall_block_intervlan',
    title: 'Pare-feu trop strict (inter-VLAN)',
    shortDesc: 'Une règle de zone bloque le trafic entre le VLAN Admin et le VLAN Serveurs.',
    severity: 'warn',
    recommendedSourceId: 'admin-pc',
    recommendedDestId: 'proxmox',
  },
  {
    id: 'nat_disabled',
    title: 'NAT désactivé sur le routeur',
    shortDesc: 'Le routage local marche, mais les paquets privés ne sont plus traduits vers Internet.',
    severity: 'warn',
    recommendedSourceId: 'proxmox',
    recommendedDestId: INTERNET_TARGET_ID,
  },
  {
    id: 'stp_no_portfast_dhcp',
    title: 'PortFast désactivé (piège DHCP 30 s)',
    shortDesc: 'Retire PortFast sur un port en DHCP : Spanning-Tree bloque les requêtes DHCP au démarrage.',
    severity: 'warn',
    recommendedSourceId: 'poste-1',
    recommendedDestId: ROUTER_TARGET_ID,
  },
];

function subnetPrefixOf(ip: string): string {
  const parts = ip.split('.');
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}` : '192.168.1';
}

export function createDefaultSandboxConfig(): SandboxConfig {
  return {
    sourceLabel: 'Modèle Lab Cisco (R1 + SW1 + VLAN 10/20/99)',
    clonedFromReal: false,
    router: {
      name: 'Routeur Cisco 1921',
      hostname: 'R1',
      model: 'CISCO1921/K9',
      mgmtIp: '192.168.99.1',
      wanInterface: 'Gi0/0',
      wanIp: '192.168.1.41',
      wanUp: true,
      trunkInterface: 'Gi0/1',
      trunkUp: true,
      natEnabled: true,
      firewallMode: 'standard',
      vlans: [
        {
          id: 10,
          name: 'SERVEURS',
          interfaceName: 'Gi0/1.10',
          gatewayIp: '192.168.10.1',
          subnetPrefix: '192.168.10',
          dhcpEnabled: true,
          up: true,
        },
        {
          id: 20,
          name: 'POSTES',
          interfaceName: 'Gi0/1.20',
          gatewayIp: '192.168.20.1',
          subnetPrefix: '192.168.20',
          dhcpEnabled: true,
          up: true,
        },
        {
          id: 99,
          name: 'ADMIN',
          interfaceName: 'Gi0/1.99',
          gatewayIp: '192.168.99.1',
          subnetPrefix: '192.168.99',
          dhcpEnabled: false,
          up: true,
        },
      ],
    },
    sw: {
      name: 'Switch SG350-28MP',
      hostname: 'SW1',
      model: 'SG350-28MP',
      mgmtIp: '192.168.99.2',
      mgmtVlan: 99,
      uplinkPort: 'gi25',
      uplinkUp: true,
      allowedTrunkVlans: [10, 20, 99],
      ports: [
        {
          name: 'gi1',
          label: 'Port 1',
          vlanId: 10,
          adminUp: true,
          linkUp: true,
          portfast: true,
          description: 'PROXMOX',
          isUplink: false,
        },
        {
          name: 'gi2',
          label: 'Port 2',
          vlanId: 10,
          adminUp: true,
          linkUp: true,
          portfast: true,
          description: 'TRUENAS',
          isUplink: false,
        },
        {
          name: 'gi5',
          label: 'Port 5',
          vlanId: 20,
          adminUp: true,
          linkUp: true,
          portfast: true,
          description: 'POSTE-BUREAU',
          isUplink: false,
        },
        {
          name: 'gi24',
          label: 'Port 24',
          vlanId: 99,
          adminUp: true,
          linkUp: true,
          portfast: true,
          description: 'ADMIN',
          isUplink: false,
        },
        {
          name: 'gi25',
          label: 'Port 25',
          vlanId: 99,
          adminUp: true,
          linkUp: true,
          portfast: false,
          description: 'TRUNK-R1',
          isUplink: true,
        },
      ],
    },
    endpoints: [
      {
        id: 'proxmox',
        name: 'Proxmox (Fixe)',
        icon: 'server',
        mac: 'bc:24:11:00:10:05',
        ip: '192.168.10.5',
        gateway: '192.168.10.1',
        ipMode: 'static',
        portName: 'gi1',
      },
      {
        id: 'truenas',
        name: 'TrueNAS (Fixe)',
        icon: 'server',
        mac: '00:11:32:00:10:10',
        ip: '192.168.10.10',
        gateway: '192.168.10.1',
        ipMode: 'static',
        portName: 'gi2',
      },
      {
        id: 'poste-1',
        name: 'PC Bureau (DHCP)',
        icon: 'pc',
        mac: '4c:72:b9:00:20:50',
        ip: '192.168.20.100',
        gateway: '192.168.20.1',
        ipMode: 'dhcp',
        portName: 'gi5',
      },
      {
        id: 'admin-pc',
        name: 'PC Admin',
        icon: 'laptop',
        mac: '00:1e:67:00:99:10',
        ip: '192.168.99.10',
        gateway: '192.168.99.1',
        ipMode: 'static',
        portName: 'gi24',
        isAdminPc: true,
      },
    ],
  };
}

export function createSandboxFromTopology(topology: NetworkTopologyDTO | null): SandboxConfig {
  if (!topology || topology.nodes.length === 0) {
    return createDefaultSandboxConfig();
  }

  const routerNode = topology.nodes.find((n) => n.role === 'router' && n.reachable);
  const switchNode = topology.nodes.find((n) => n.role === 'switch' && n.reachable);

  if (!routerNode && !switchNode) {
    return createDefaultSandboxConfig();
  }

  const fallback = createDefaultSandboxConfig();

  // Extract router VLAN subinterfaces from real router if available
  const vlans: SandboxVlan[] = [];
  let wanInterface = fallback.router.wanInterface;
  let wanIp = fallback.router.wanIp;
  let wanUp = true;
  let trunkInterface = fallback.router.trunkInterface;
  let trunkUp = true;

  if (routerNode) {
    for (const p of routerNode.ports) {
      if (/wan|box|internet/i.test(p.description) || (!p.name.includes('.') && p.ip && p.short === 'Gi0/0')) {
        wanInterface = p.short || p.label;
        wanIp = p.ip ?? wanIp;
        wanUp = p.state === 'up';
      } else if (/trunk|sw/i.test(p.description) && !p.name.includes('.')) {
        trunkInterface = p.short || p.label;
        trunkUp = p.state === 'up';
      } else if (p.vlan && p.ip) {
        vlans.push({
          id: p.vlan,
          name: p.description || `VLAN ${p.vlan}`,
          interfaceName: p.short || p.name,
          gatewayIp: p.ip,
          subnetPrefix: subnetPrefixOf(p.ip),
          dhcpEnabled: p.vlan !== 99,
          up: p.state === 'up',
        });
      }
    }
  }

  const resolvedVlans = vlans.length > 0 ? vlans : [...fallback.router.vlans];
  const mgmtVlan =
    resolvedVlans.find((v) => /admin|mgmt/i.test(v.name) || v.id === 99)?.id ??
    resolvedVlans[0]!.id;
  const routerMgmtIp =
    routerNode?.mgmtIp ??
    resolvedVlans.find((v) => v.id === mgmtVlan)?.gatewayIp ??
    fallback.router.mgmtIp;

  // Extract active switch ports & endpoints
  const ports: SandboxPort[] = [];
  const endpoints: SandboxEndpoint[] = [];
  let uplinkPort = fallback.sw.uplinkPort;
  let uplinkUp = true;

  if (switchNode) {
    const interestingPorts = switchNode.ports.filter(
      (p) => p.state === 'up' || p.endpoints.length > 0 || p.isUplink || Boolean(p.description),
    );
    const sourcePorts = interestingPorts.length > 0 ? interestingPorts : switchNode.ports.slice(0, 8);

    for (const p of sourcePorts) {
      const portLabel = /^\d+$/.test(p.label) ? `Port ${p.label}` : p.label;
      if (p.isUplink) {
        uplinkPort = p.name;
        uplinkUp = p.state === 'up';
      }
      ports.push({
        name: p.name,
        label: portLabel,
        vlanId: p.vlan ?? mgmtVlan,
        adminUp: p.state !== 'disabled',
        linkUp: p.state === 'up',
        portfast: !p.isUplink,
        description: p.description,
        isUplink: p.isUplink,
      });

      if (!p.isUplink) {
        for (const ep of p.endpoints) {
          if (ep.linkedDeviceId) continue;
          const vlanObj = resolvedVlans.find((v) => v.id === (ep.vlan ?? p.vlan));
          const isAdmin =
            (ep.vlan ?? p.vlan) === mgmtVlan &&
            !/switch|sw\d|sg\d|routeur|r1/i.test(ep.displayName);
          const epId = ep.mac.replace(/[^a-z0-9]/gi, '').slice(-8) || `ep-${endpoints.length + 1}`;
          endpoints.push({
            id: isAdmin && !endpoints.some((e) => e.isAdminPc) ? 'admin-pc' : epId,
            name: ep.displayName,
            icon: ep.icon,
            mac: ep.mac,
            ip: ep.ip ?? `${vlanObj?.subnetPrefix ?? '192.168.10'}.${50 + endpoints.length}`,
            gateway: vlanObj?.gatewayIp ?? routerMgmtIp,
            ipMode: /fixe|proxmox|truenas|nas|admin/i.test(ep.displayName) ? 'static' : 'dhcp',
            portName: p.name,
            isAdminPc: isAdmin && !endpoints.some((e) => e.isAdminPc),
          });
        }
      }
    }
  }

  // Ensure there is at least an Admin PC and an uplink in the sandbox so scenarios always work
  const finalPorts = ports.length > 0 ? ports : [...fallback.sw.ports];
  const finalEndpoints = endpoints.length > 0 ? endpoints : [...fallback.endpoints];
  if (!finalPorts.some((p) => p.isUplink)) {
    finalPorts.push({
      name: uplinkPort,
      label: uplinkPort.startsWith('gi') ? `Port ${uplinkPort.slice(2)}` : uplinkPort,
      vlanId: mgmtVlan,
      adminUp: true,
      linkUp: uplinkUp,
      portfast: false,
      description: 'TRUNK-R1',
      isUplink: true,
    });
  }
  if (!finalEndpoints.some((e) => e.isAdminPc)) {
    const adminPort =
      finalPorts.find((p) => !p.isUplink && p.vlanId === mgmtVlan) ??
      finalPorts.find((p) => !p.isUplink) ??
      finalPorts[0]!;
    const adminVlan = resolvedVlans.find((v) => v.id === adminPort.vlanId);
    finalEndpoints.push({
      id: 'admin-pc',
      name: 'PC Admin',
      icon: 'laptop',
      mac: '00:1e:67:00:99:10',
      ip: `${adminVlan?.subnetPrefix ?? '192.168.99'}.10`,
      gateway: adminVlan?.gatewayIp ?? routerMgmtIp,
      ipMode: 'static',
      portName: adminPort.name,
      isAdminPc: true,
    });
  }

  return {
    sourceLabel: topology.demoMode
      ? 'Clone du mode démo'
      : `Clone de ton réseau réel (${[routerNode?.hostname, switchNode?.hostname].filter(Boolean).join(' + ')})`,
    clonedFromReal: !topology.demoMode,
    router: {
      name: routerNode?.name ?? fallback.router.name,
      hostname: routerNode?.hostname ?? fallback.router.hostname,
      model: routerNode?.model ?? fallback.router.model,
      mgmtIp: routerMgmtIp,
      wanInterface,
      wanIp,
      wanUp,
      trunkInterface,
      trunkUp,
      natEnabled: true,
      firewallMode: 'standard',
      vlans: resolvedVlans,
    },
    sw: {
      name: switchNode?.name ?? fallback.sw.name,
      hostname: switchNode?.hostname ?? fallback.sw.hostname,
      model: switchNode?.model ?? fallback.sw.model,
      mgmtIp: switchNode?.mgmtIp ?? fallback.sw.mgmtIp,
      mgmtVlan,
      uplinkPort,
      uplinkUp,
      allowedTrunkVlans: resolvedVlans.map((v) => v.id),
      ports: finalPorts,
    },
    endpoints: finalEndpoints,
  };
}

export function applySandboxScenario(
  base: SandboxConfig,
  scenarioId: SandboxScenarioId,
): SandboxConfig {
  const clone: SandboxConfig = JSON.parse(JSON.stringify(base)) as SandboxConfig;

  switch (scenarioId) {
    case 'wan_down':
      return {
        ...clone,
        router: { ...clone.router, wanUp: false },
      };

    case 'trunk_cut':
      return {
        ...clone,
        sw: {
          ...clone.sw,
          uplinkUp: false,
          ports: clone.sw.ports.map((p) =>
            p.name === clone.sw.uplinkPort || p.isUplink
              ? { ...p, adminUp: false, linkUp: false }
              : p,
          ),
        },
      };

    case 'admin_port_shutdown': {
      const adminEp = clone.endpoints.find((e) => e.isAdminPc) ?? clone.endpoints[0];
      if (!adminEp) return clone;
      return {
        ...clone,
        sw: {
          ...clone.sw,
          ports: clone.sw.ports.map((p) =>
            p.name === adminEp.portName ? { ...p, adminUp: false, linkUp: false } : p,
          ),
        },
      };
    }

    case 'wrong_vlan_server': {
      const targetEp =
        clone.endpoints.find((e) => !e.isAdminPc && /truenas|nas/i.test(e.name)) ??
        clone.endpoints.find((e) => !e.isAdminPc && /proxmox|serveur/i.test(e.name)) ??
        clone.endpoints.find((e) => !e.isAdminPc);
      if (!targetEp) return clone;
      const currentPort = clone.sw.ports.find((p) => p.name === targetEp.portName);
      const otherVlan =
        clone.router.vlans.find((v) => v.id !== currentPort?.vlanId && v.id !== clone.sw.mgmtVlan)
          ?.id ??
        clone.router.vlans.find((v) => v.id !== currentPort?.vlanId)?.id ??
        20;
      return {
        ...clone,
        sw: {
          ...clone.sw,
          ports: clone.sw.ports.map((p) =>
            p.name === targetEp.portName ? { ...p, vlanId: otherVlan } : p,
          ),
        },
      };
    }

    case 'ip_conflict': {
      const victim =
        clone.endpoints.find((e) => !e.isAdminPc && /truenas|nas/i.test(e.name)) ??
        clone.endpoints.find((e) => !e.isAdminPc && /proxmox|serveur/i.test(e.name)) ??
        clone.endpoints.find((e) => !e.isAdminPc);
      if (!victim) return clone;
      const victimPort = clone.sw.ports.find((p) => p.name === victim.portName);
      const roguePortName = 'gi18';
      const hasRoguePort = clone.sw.ports.some((p) => p.name === roguePortName);
      return {
        ...clone,
        sw: {
          ...clone.sw,
          ports: hasRoguePort
            ? clone.sw.ports
            : [
                ...clone.sw.ports,
                {
                  name: roguePortName,
                  label: 'Port 18',
                  vlanId: victimPort?.vlanId ?? 10,
                  adminUp: true,
                  linkUp: true,
                  portfast: true,
                  description: 'CONFLIT-TEST',
                  isUplink: false,
                },
              ],
        },
        endpoints: [
          ...clone.endpoints.filter((e) => e.id !== 'rogue-conflict'),
          {
            id: 'rogue-conflict',
            name: 'Appareil en conflit IP',
            icon: 'unknown',
            mac: 'de:ad:be:ef:00:99',
            ip: victim.ip,
            gateway: victim.gateway,
            ipMode: 'static',
            portName: roguePortName,
          },
        ],
      };
    }

    case 'firewall_block_intervlan':
      return {
        ...clone,
        router: { ...clone.router, firewallMode: 'block_intervlan' },
      };

    case 'nat_disabled':
      return {
        ...clone,
        router: { ...clone.router, natEnabled: false },
      };

    case 'stp_no_portfast_dhcp': {
      const dhcpEp =
        clone.endpoints.find((e) => e.ipMode === 'dhcp') ??
        clone.endpoints.find((e) => !e.isAdminPc);
      if (!dhcpEp) return clone;
      return {
        ...clone,
        sw: {
          ...clone.sw,
          ports: clone.sw.ports.map((p) =>
            p.name === dhcpEp.portName ? { ...p, portfast: false } : p,
          ),
        },
      };
    }
  }
}

function findIpConflicts(
  endpoints: readonly SandboxEndpoint[],
): Array<{ ip: string; endpointIds: string[] }> {
  const byIp = new Map<string, string[]>();
  for (const ep of endpoints) {
    const list = byIp.get(ep.ip) ?? [];
    list.push(ep.id);
    byIp.set(ep.ip, list);
  }
  const conflicts: Array<{ ip: string; endpointIds: string[] }> = [];
  for (const [ip, ids] of byIp.entries()) {
    if (ids.length > 1) {
      conflicts.push({ ip, endpointIds: ids });
    }
  }
  return conflicts;
}

function isTrunkHealthy(config: SandboxConfig, vlanId?: number): { ok: boolean; reason: string } {
  const uplink = config.sw.ports.find((p) => p.name === config.sw.uplinkPort || p.isUplink);
  if (!config.sw.uplinkUp || (uplink && (!uplink.adminUp || !uplink.linkUp))) {
    return {
      ok: false,
      reason: `Le port uplink ${uplink?.label ?? config.sw.uplinkPort} du switch ${config.sw.hostname} est coupé.`,
    };
  }
  if (!config.router.trunkUp) {
    return {
      ok: false,
      reason: `L'interface ${config.router.trunkInterface} du routeur ${config.router.hostname} est désactivée.`,
    };
  }
  if (vlanId !== undefined && !config.sw.allowedTrunkVlans.includes(vlanId)) {
    return {
      ok: false,
      reason: `Le VLAN ${vlanId} n'est pas autorisé sur le trunk ${uplink?.label ?? config.sw.uplinkPort}.`,
    };
  }
  return { ok: true, reason: '' };
}

export function simulatePacketFlow(
  config: SandboxConfig,
  sourceId: string,
  destinationId: string,
): PacketTraceResult {
  const src = config.endpoints.find((e) => e.id === sourceId);
  if (!src) {
    return {
      ok: false,
      sourceLabel: sourceId,
      destinationLabel: destinationId,
      pathKind: 'l3_inter_vlan',
      hops: [],
      summary: 'Source introuvable dans le bac à sable.',
    };
  }

  const destEp = config.endpoints.find((e) => e.id === destinationId);
  const destinationLabel =
    destinationId === INTERNET_TARGET_ID
      ? 'Internet (8.8.8.8)'
      : destinationId === ROUTER_TARGET_ID
        ? `${config.router.name} (${config.router.mgmtIp})`
        : destinationId === SWITCH_TARGET_ID
          ? `${config.sw.name} (${config.sw.mgmtIp})`
          : destEp
            ? `${destEp.name} (${destEp.ip})`
            : destinationId;

  const hops: PacketHop[] = [];
  const conflicts = findIpConflicts(config.endpoints);
  const srcConflict = conflicts.find((c) => c.endpointIds.includes(src.id));
  const destConflict = destEp ? conflicts.find((c) => c.endpointIds.includes(destEp.id)) : undefined;

  // Step 1: Source machine
  hops.push({
    step: 1,
    title: `${src.name}`,
    subtitle: `${src.ip} · passerelle ${src.gateway}`,
    status: srcConflict ? 'blocked' : 'ok',
    detail: srcConflict
      ? `Conflit d'adresse IP ! Une autre machine utilise aussi ${src.ip}, les réponses ARP partent au mauvais endroit.`
      : `Émission d'un paquet vers ${destinationLabel}.`,
  });
  if (srcConflict) {
    return {
      ok: false,
      sourceLabel: src.name,
      destinationLabel,
      pathKind: 'l2_same_vlan',
      hops,
      summary: `Conflit d'IP sur ${src.ip} : communication instable ou coupée.`,
      remedy: `Attribuez une IP unique à chaque machine (ou supprimez l'appareil en doublon sur ${src.ip}).`,
    };
  }

  // Step 2: Source switch port
  const srcPort = config.sw.ports.find((p) => p.name === src.portName);
  if (!srcPort || !srcPort.adminUp || !srcPort.linkUp) {
    hops.push({
      step: 2,
      title: `${config.sw.hostname} · ${srcPort?.label ?? src.portName}`,
      subtitle: 'Port désactivé / lien coupé',
      status: 'blocked',
      detail: `Le port ${srcPort?.label ?? src.portName} est éteint (shutdown) ou débranché : aucune trame Ethernet ne peut entrer dans le switch.`,
    });
    return {
      ok: false,
      sourceLabel: src.name,
      destinationLabel,
      pathKind: 'l2_same_vlan',
      hops,
      summary: `Bloqué dès le ${srcPort?.label ?? src.portName} : le port est coupé.`,
      remedy: src.isAdminPc
        ? `Tu as coupé le port de ton propre PC Admin ! En vrai, il faudrait rebrancher le câble console sur ${config.sw.hostname} pour exécuter "no shutdown".`
        : `Réactive le port ${srcPort?.label ?? src.portName} (no shutdown) sur ${config.sw.hostname}.`,
    };
  }

  const srcVlanObj = config.router.vlans.find((v) => v.id === srcPort.vlanId);
  const srcSubnetMatchesVlan = srcVlanObj ? subnetPrefixOf(src.ip) === srcVlanObj.subnetPrefix : true;
  const stpDhcpWarn = src.ipMode === 'dhcp' && !srcPort.portfast;

  hops.push({
    step: 2,
    title: `${config.sw.hostname} · ${srcPort.label}`,
    subtitle: `VLAN ${srcPort.vlanId}${srcPort.description ? ` · ${srcPort.description}` : ''}`,
    status: !srcSubnetMatchesVlan ? 'blocked' : stpDhcpWarn ? 'warn' : 'ok',
    detail: !srcSubnetMatchesVlan
      ? `Incohérence VLAN/IP : ${src.name} a l'IP ${src.ip}, mais son port est dans le VLAN ${srcPort.vlanId} (attendu : ${srcVlanObj?.subnetPrefix}.x) !`
      : stpDhcpWarn
        ? `PortFast est désactivé sur ce port en DHCP : au démarrage ou branchement, Spanning-Tree bloque les paquets DHCP pendant 30 s.`
        : `Trame reçue sur ${srcPort.label} et étiquetée VLAN ${srcPort.vlanId}.`,
  });

  if (!srcSubnetMatchesVlan) {
    return {
      ok: false,
      sourceLabel: src.name,
      destinationLabel,
      pathKind: 'l3_inter_vlan',
      hops,
      summary: `${src.name} (${src.ip}) est dans le mauvais VLAN (${srcPort.vlanId}).`,
      remedy: `Remets ${srcPort.label} dans le VLAN correspondant à ${subnetPrefixOf(src.ip)}.0/24, ou passe la machine en DHCP.`,
    };
  }

  // Case A: Destination is the Switch itself
  if (destinationId === SWITCH_TARGET_ID) {
    if (srcPort.vlanId === config.sw.mgmtVlan) {
      hops.push({
        step: 3,
        title: `${config.sw.name} (SVI VLAN ${config.sw.mgmtVlan})`,
        subtitle: config.sw.mgmtIp,
        status: 'ok',
        detail: `Accès direct en couche 2 dans le VLAN ${config.sw.mgmtVlan} — même sans le routeur ${config.router.hostname}, tu gardes la main sur ${config.sw.hostname} !`,
      });
      return {
        ok: true,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'mgmt_device',
        hops,
        summary: `Connexion directe OK vers ${config.sw.hostname} (${config.sw.mgmtIp}) en VLAN ${config.sw.mgmtVlan}.`,
      };
    }
    // Needs router to reach mgmtVlan
    const trunk = isTrunkHealthy(config, srcPort.vlanId);
    hops.push({
      step: 3,
      title: `Trunk ${config.sw.hostname} ${config.sw.uplinkPort} ↔ ${config.router.hostname} ${config.router.trunkInterface}`,
      subtitle: `VLAN ${srcPort.vlanId} → VLAN ${config.sw.mgmtVlan}`,
      status: trunk.ok ? 'ok' : 'blocked',
      detail: trunk.ok ? 'Le paquet monte vers le routeur pour changer de VLAN.' : trunk.reason,
    });
    if (!trunk.ok) {
      return {
        ok: false,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'mgmt_device',
        hops,
        summary: `Impossible de joindre ${config.sw.hostname} depuis le VLAN ${srcPort.vlanId} : trunk coupé.`,
        remedy: `Rétablis le câble trunk (${config.sw.uplinkPort} ↔ ${config.router.trunkInterface}) ou branche-toi sur un port VLAN ${config.sw.mgmtVlan}.`,
      };
    }
    if (config.router.firewallMode === 'block_intervlan') {
      hops.push({
        step: 4,
        title: `Pare-feu ${config.router.hostname}`,
        subtitle: 'Politique inter-VLAN stricte',
        status: 'blocked',
        detail: `Le pare-feu du routeur bloque le passage du VLAN ${srcPort.vlanId} vers le VLAN ${config.sw.mgmtVlan}.`,
      });
      return {
        ok: false,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'mgmt_device',
        hops,
        summary: `Bloqué par le pare-feu inter-VLAN de ${config.router.hostname}.`,
        remedy: `Autorise le flux depuis le VLAN ${srcPort.vlanId} vers le VLAN ${config.sw.mgmtVlan} ou passe le pare-feu en mode standard.`,
      };
    }
    hops.push({
      step: 4,
      title: `${config.sw.name} (${config.sw.mgmtIp})`,
      subtitle: `Routé via ${config.router.hostname}`,
      status: 'ok',
      detail: `Paquet routé de VLAN ${srcPort.vlanId} vers VLAN ${config.sw.mgmtVlan} avec succès.`,
    });
    return {
      ok: true,
      sourceLabel: src.name,
      destinationLabel,
      pathKind: 'mgmt_device',
      hops,
      summary: `Accès OK à ${config.sw.hostname} (${config.sw.mgmtIp}) via ${config.router.hostname}.`,
    };
  }

  // Case B: Destination is another endpoint on the SAME VLAN (pure L2 switching on SW1!)
  if (destEp) {
    const destPort = config.sw.ports.find((p) => p.name === destEp.portName);
    const destVlanObj = config.router.vlans.find((v) => v.id === destPort?.vlanId);
    const destSubnetMatchesVlan =
      destPort && destVlanObj ? subnetPrefixOf(destEp.ip) === destVlanObj.subnetPrefix : true;

    if (destPort && destPort.vlanId === srcPort.vlanId && subnetPrefixOf(src.ip) === subnetPrefixOf(destEp.ip)) {
      if (!destPort.adminUp || !destPort.linkUp) {
        hops.push({
          step: 3,
          title: `${config.sw.hostname} · ${destPort.label}`,
          subtitle: 'Port destination coupé',
          status: 'blocked',
          detail: `Le port ${destPort.label} de ${destEp.name} est éteint (shutdown).`,
        });
        return {
          ok: false,
          sourceLabel: src.name,
          destinationLabel,
          pathKind: 'l2_same_vlan',
          hops,
          summary: `${destEp.name} est injoignable car ${destPort.label} est coupé.`,
          remedy: `Réactive ${destPort.label} sur ${config.sw.hostname}.`,
        };
      }
      if (destConflict) {
        hops.push({
          step: 3,
          title: `${destEp.name} (${destEp.ip})`,
          subtitle: 'Conflit IP détecté',
          status: 'blocked',
          detail: `Deux machines répondent pour ${destEp.ip} sur le VLAN ${destPort.vlanId} : pertes de paquets et connexion cassée.`,
        });
        return {
          ok: false,
          sourceLabel: src.name,
          destinationLabel,
          pathKind: 'l2_same_vlan',
          hops,
          summary: `Conflit d'adresse IP sur ${destEp.ip} !`,
          remedy: `Change l'IP de l'appareil en doublon (dans le DHCP, garde une plage exclue pour les IP fixes).`,
        };
      }

      hops.push({
        step: 3,
        title: `Commutation locale L2 (${config.sw.hostname})`,
        subtitle: `Même VLAN ${srcPort.vlanId} → ${destPort.label}`,
        status: 'ok',
        detail: `Les deux machines sont dans le même VLAN ${srcPort.vlanId} : ${config.sw.hostname} transmet directement de ${srcPort.label} à ${destPort.label} sans même passer par le routeur ${config.router.hostname} !`,
      });
      hops.push({
        step: 4,
        title: `${destEp.name}`,
        subtitle: destEp.ip,
        status: 'ok',
        detail: `Réponse reçue (< 1 ms, trafic 100 % local au switch).`,
      });
      return {
        ok: true,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'l2_same_vlan',
        hops,
        summary: `Communication directe L2 OK dans le VLAN ${srcPort.vlanId} (indépendante du routeur).`,
      };
    }

    // Otherwise: Inter-VLAN traffic -> must go through Trunk + Router R1!
    const trunkIn = isTrunkHealthy(config, srcPort.vlanId);
    hops.push({
      step: 3,
      title: `Trunk ${config.sw.hostname} ${config.sw.uplinkPort} → ${config.router.hostname} ${config.router.trunkInterface}`,
      subtitle: `802.1Q VLAN ${srcPort.vlanId}`,
      status: trunkIn.ok ? 'ok' : 'blocked',
      detail: trunkIn.ok
        ? `Changement de VLAN nécessaire : la trame taguée VLAN ${srcPort.vlanId} remonte vers ${config.router.hostname}.`
        : trunkIn.reason,
    });
    if (!trunkIn.ok) {
      return {
        ok: false,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'l3_inter_vlan',
        hops,
        summary: `Routage inter-VLAN impossible : le lien trunk entre ${config.sw.hostname} et ${config.router.hostname} est coupé.`,
        remedy: `Rétablis le port ${config.sw.uplinkPort} sur ${config.sw.hostname} et ${config.router.trunkInterface} sur ${config.router.hostname}.`,
      };
    }

    const expectedDestVlan = config.router.vlans.find((v) => v.subnetPrefix === subnetPrefixOf(destEp.ip));
    if (!srcVlanObj?.up) {
      hops.push({
        step: 4,
        title: `${config.router.hostname} · ${srcVlanObj?.interfaceName ?? `VLAN ${srcPort.vlanId}`}`,
        subtitle: 'Sous-interface routeur désactivée',
        status: 'blocked',
        detail: `La passerelle ${srcVlanObj?.gatewayIp ?? ''} est coupée sur ${config.router.hostname}.`,
      });
      return {
        ok: false,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'l3_inter_vlan',
        hops,
        summary: `Passerelle du VLAN ${srcPort.vlanId} inactive sur ${config.router.hostname}.`,
        remedy: `Active la sous-interface ${srcVlanObj?.interfaceName ?? ''} sur ${config.router.hostname}.`,
      };
    }

    if (config.router.firewallMode === 'block_intervlan') {
      hops.push({
        step: 4,
        title: `Pare-feu ${config.router.hostname}`,
        subtitle: `VLAN ${srcPort.vlanId} → VLAN ${expectedDestVlan?.id ?? destPort?.vlanId ?? '?'}`,
        status: 'blocked',
        detail: `La politique de sécurité inter-VLAN bloque le trafic entre ${srcVlanObj.name} et ${expectedDestVlan?.name ?? 'destination'}.`,
      });
      return {
        ok: false,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'l3_inter_vlan',
        hops,
        summary: `Paquet bloqué par le pare-feu de ${config.router.hostname}.`,
        remedy: `Ajoute une règle autorisant ${srcVlanObj.name} → ${expectedDestVlan?.name ?? 'destination'} (ou repasse le pare-feu en mode standard).`,
      };
    }

    hops.push({
      step: 4,
      title: `Routage ${config.router.hostname}`,
      subtitle: `${srcVlanObj.interfaceName} (${srcVlanObj.gatewayIp}) → ${expectedDestVlan?.interfaceName ?? '?'} (${expectedDestVlan?.gatewayIp ?? '?'})`,
      status: expectedDestVlan?.up ? 'ok' : 'blocked',
      detail: expectedDestVlan?.up
        ? `${config.router.hostname} route le paquet vers le réseau ${expectedDestVlan.subnetPrefix}.0/24 (VLAN ${expectedDestVlan.id}).`
        : `La sous-interface de destination est introuvable ou désactivée sur ${config.router.hostname}.`,
    });
    if (!expectedDestVlan?.up) {
      return {
        ok: false,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'l3_inter_vlan',
        hops,
        summary: `Routeur ${config.router.hostname} incapable d'atteindre le réseau de ${destEp.name}.`,
        remedy: `Vérifie que la sous-interface du VLAN destination est bien active sur ${config.router.hostname}.`,
      };
    }

    const trunkOut = isTrunkHealthy(config, expectedDestVlan.id);
    if (!trunkOut.ok) {
      hops.push({
        step: 5,
        title: `Retour Trunk VLAN ${expectedDestVlan.id}`,
        subtitle: 'VLAN filtré sur le trunk',
        status: 'blocked',
        detail: trunkOut.reason,
      });
      return {
        ok: false,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'l3_inter_vlan',
        hops,
        summary: `Le VLAN ${expectedDestVlan.id} ne passe pas sur le trunk.`,
        remedy: `Autorise le VLAN ${expectedDestVlan.id} sur le port trunk ${config.sw.uplinkPort}.`,
      };
    }

    if (!destPort || !destPort.adminUp || !destPort.linkUp) {
      hops.push({
        step: 5,
        title: `${config.sw.hostname} · ${destPort?.label ?? destEp.portName}`,
        subtitle: 'Port destination coupé',
        status: 'blocked',
        detail: `Le port ${destPort?.label ?? destEp.portName} est éteint : impossible de livrer le paquet à ${destEp.name}.`,
      });
      return {
        ok: false,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'l3_inter_vlan',
        hops,
        summary: `Bloqué à l'arrivée : ${destPort?.label ?? destEp.portName} est désactivé.`,
        remedy: `Active ${destPort?.label ?? destEp.portName} sur ${config.sw.hostname}.`,
      };
    }

    if (!destSubnetMatchesVlan || destPort.vlanId !== expectedDestVlan.id) {
      hops.push({
        step: 5,
        title: `${config.sw.hostname} · ${destPort.label}`,
        subtitle: `Port en VLAN ${destPort.vlanId} au lieu de VLAN ${expectedDestVlan.id}`,
        status: 'blocked',
        detail: `${config.router.hostname} envoie le paquet dans le VLAN ${expectedDestVlan.id} (${expectedDestVlan.name}), mais ${destPort.label} de ${destEp.name} est configuré en VLAN ${destPort.vlanId} ! ${destEp.name} ne le reçoit jamais.`,
      });
      return {
        ok: false,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'l3_inter_vlan',
        hops,
        summary: `Erreur de VLAN sur ${destPort.label} : en VLAN ${destPort.vlanId} alors que ${destEp.name} (${destEp.ip}) attend le VLAN ${expectedDestVlan.id}.`,
        remedy: `Sur ${config.sw.hostname}, remets ${destPort.label} dans le VLAN ${expectedDestVlan.id} (switchport access vlan ${expectedDestVlan.id}).`,
      };
    }

    if (destConflict) {
      hops.push({
        step: 5,
        title: `${destEp.name} (${destEp.ip})`,
        subtitle: 'Conflit d’adresse IP',
        status: 'blocked',
        detail: `Deux équipements répondent à l'ARP pour ${destEp.ip} sur le VLAN ${destPort.vlanId} : connexion cassée ou intermittente.`,
      });
      return {
        ok: false,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'l3_inter_vlan',
        hops,
        summary: `Conflit d'IP détecté sur ${destEp.ip} !`,
        remedy: `Attribuez une IP unique à chaque machine sur le VLAN ${destPort.vlanId} (et vérifiez les adresses exclues du DHCP).`,
      };
    }

    hops.push({
      step: 5,
      title: `${config.sw.hostname} · ${destPort.label} → ${destEp.name}`,
      subtitle: `VLAN ${destPort.vlanId} · ${destEp.ip}`,
      status: 'ok',
      detail: `Trame détaguée sur ${destPort.label} et livrée à ${destEp.name} (${destEp.ip}) — réponse OK !`,
    });
    return {
      ok: true,
      sourceLabel: src.name,
      destinationLabel,
      pathKind: 'l3_inter_vlan',
      hops,
      summary: `Routage inter-VLAN OK (${srcVlanObj.name} ↔ ${expectedDestVlan.name}) via ${config.router.hostname}.`,
    };
  }

  // Case C: Destination is Router R1 itself
  if (destinationId === ROUTER_TARGET_ID) {
    const trunk = isTrunkHealthy(config, srcPort.vlanId);
    hops.push({
      step: 3,
      title: `Trunk ${config.sw.hostname} ${config.sw.uplinkPort} → ${config.router.hostname} ${config.router.trunkInterface}`,
      subtitle: `VLAN ${srcPort.vlanId}`,
      status: trunk.ok ? 'ok' : 'blocked',
      detail: trunk.ok ? `Paquet acheminé jusqu'à ${config.router.hostname}.` : trunk.reason,
    });
    if (!trunk.ok) {
      return {
        ok: false,
        sourceLabel: src.name,
        destinationLabel,
        pathKind: 'mgmt_device',
        hops,
        summary: `Impossible de joindre ${config.router.hostname} : lien trunk coupé.`,
        remedy: `Vérifie le câble et l'état des ports ${config.sw.uplinkPort} et ${config.router.trunkInterface}.`,
      };
    }
    hops.push({
      step: 4,
      title: `${config.router.name}`,
      subtitle: config.router.mgmtIp,
      status: 'ok',
      detail: stpDhcpWarn
        ? `${config.router.hostname} répond, mais attention : sans PortFast sur ${srcPort.label}, un redémarrage de ${src.name} risque de rater son DHCP pendant 30 s.`
        : `Réponse SSH / Ping OK depuis ${config.router.hostname}.`,
    });
    return {
      ok: true,
      sourceLabel: src.name,
      destinationLabel,
      pathKind: 'mgmt_device',
      hops,
      summary: stpDhcpWarn
        ? `${config.router.hostname} joignable, mais PortFast manque sur ${srcPort.label} (risque DHCP au reboot).`
        : `${config.router.hostname} (${config.router.mgmtIp}) répond parfaitement.`,
      remedy: stpDhcpWarn
        ? `Active "spanning-tree portfast" sur ${srcPort.label} pour éviter les 30 s de blocage au démarrage.`
        : undefined,
    };
  }

  // Case D: Destination is Internet (8.8.8.8 via WAN + NAT + ZBFW)
  const trunk = isTrunkHealthy(config, srcPort.vlanId);
  hops.push({
    step: 3,
    title: `Trunk ${config.sw.hostname} ${config.sw.uplinkPort} → ${config.router.hostname} ${config.router.trunkInterface}`,
    subtitle: `VLAN ${srcPort.vlanId}`,
    status: trunk.ok ? 'ok' : 'blocked',
    detail: trunk.ok
      ? `Le paquet remonte vers la passerelle ${srcVlanObj?.gatewayIp ?? config.router.mgmtIp}.`
      : trunk.reason,
  });
  if (!trunk.ok) {
    return {
      ok: false,
      sourceLabel: src.name,
      destinationLabel,
      pathKind: 'wan_internet',
      hops,
      summary: `Pas d'Internet : le lien trunk vers ${config.router.hostname} est coupé.`,
      remedy: `Rétablis le trunk ${config.sw.uplinkPort} ↔ ${config.router.trunkInterface}.`,
    };
  }

  if (config.router.firewallMode === 'block_wan') {
    hops.push({
      step: 4,
      title: `Pare-feu ZBFW ${config.router.hostname}`,
      subtitle: 'INSIDE → OUTSIDE bloqué',
      status: 'blocked',
      detail: `La politique sortante du pare-feu bloque la sortie vers Internet.`,
    });
    return {
      ok: false,
      sourceLabel: src.name,
      destinationLabel,
      pathKind: 'wan_internet',
      hops,
      summary: `Sortie Internet bloquée par le pare-feu de ${config.router.hostname}.`,
      remedy: `Vérifie la zone-pair IN-OUT (INSIDE → OUTSIDE) sur ${config.router.hostname}.`,
    };
  }

  if (!config.router.natEnabled) {
    hops.push({
      step: 4,
      title: `Traduction NAT (${config.router.hostname})`,
      subtitle: 'NAT désactivé',
      status: 'blocked',
      detail: `L'adresse privée ${src.ip} n'est pas traduite en ${config.router.wanIp} : la Box ne sait pas renvoyer la réponse vers le réseau ${subnetPrefixOf(src.ip)}.0/24 !`,
    });
    return {
      ok: false,
      sourceLabel: src.name,
      destinationLabel,
      pathKind: 'wan_internet',
      hops,
      summary: `Pas d'Internet : le NAT est désactivé sur ${config.router.hostname}.`,
      remedy: `Active le partage de connexion NAT (ip nat inside source list ... overload) sur ${config.router.hostname}.`,
    };
  }

  if (!config.router.wanUp) {
    hops.push({
      step: 4,
      title: `Interface WAN ${config.router.wanInterface}`,
      subtitle: `${config.router.wanIp} · Lien coupé`,
      status: 'blocked',
      detail: `L'interface ${config.router.wanInterface} vers la Box est coupée ou débranchée. Ton réseau local (Proxmox, TrueNAS) continue de marcher normalement.`,
    });
    return {
      ok: false,
      sourceLabel: src.name,
      destinationLabel,
      pathKind: 'wan_internet',
      hops,
      summary: `Lien WAN (${config.router.wanInterface}) coupé : plus d'Internet, mais le LAN reste 100 % opérationnel.`,
      remedy: `Vérifie le câble entre ${config.router.wanInterface} et ta Box, puis vérifie que ${config.router.wanInterface} est bien activée.`,
    };
  }

  hops.push({
    step: 4,
    title: `NAT & Sortie WAN (${config.router.hostname})`,
    subtitle: `${src.ip} → ${config.router.wanIp} (${config.router.wanInterface})`,
    status: 'ok',
    detail: `Pare-feu IN-OUT autorisé + NAT appliqué (${src.ip} traduit vers ${config.router.wanIp}).`,
  });
  hops.push({
    step: 5,
    title: 'Box Opérateur → Internet (8.8.8.8)',
    subtitle: 'Route par défaut 0.0.0.0/0',
    status: 'ok',
    detail: 'Réponse Internet reçue (~9 ms).',
  });

  return {
    ok: true,
    sourceLabel: src.name,
    destinationLabel,
    pathKind: 'wan_internet',
    hops,
    summary: `Accès Internet OK pour ${src.name} via NAT sur ${config.router.hostname}.`,
  };
}

export function evaluateSandboxHealth(config: SandboxConfig): SandboxHealthReport {
  const alerts: SandboxAlert[] = [];
  const ipConflicts = findIpConflicts(config.endpoints);
  const adminPc = config.endpoints.find((e) => e.isAdminPc) ?? config.endpoints[0];

  const adminToSw = adminPc
    ? simulatePacketFlow(config, adminPc.id, SWITCH_TARGET_ID).ok
    : false;
  const adminToR1 = adminPc
    ? simulatePacketFlow(config, adminPc.id, ROUTER_TARGET_ID).ok
    : false;
  const trunk = isTrunkHealthy(config);
  const interVlanWorking = trunk.ok && config.router.firewallMode !== 'block_intervlan';
  const internetWorking =
    trunk.ok && config.router.wanUp && config.router.natEnabled && config.router.firewallMode !== 'block_wan';

  if (!adminToSw) {
    alerts.push({
      id: 'admin-lost-switch',
      severity: 'critical',
      title: 'Accès Admin coupé au switch !',
      detail: `Ton PC Admin ne peut plus joindre ${config.sw.hostname} (${config.sw.mgmtIp}). En réel, l'interface web ne répondrait plus.`,
      remedy: 'Seul le câble console (COM4) permettrait de réactiver le port coupé.',
    });
  }
  if (!trunk.ok) {
    alerts.push({
      id: 'trunk-down',
      severity: 'critical',
      title: `Trunk ${config.sw.hostname} ↔ ${config.router.hostname} coupé`,
      detail: `${trunk.reason} Les échanges entre VLANs différents et l'accès Internet sont coupés (les machines d'un même VLAN sur ${config.sw.hostname} se parlent encore).`,
      remedy: `Réactive ${config.sw.uplinkPort} sur ${config.sw.hostname} et ${config.router.trunkInterface} sur ${config.router.hostname}.`,
    });
  }
  if (!config.router.wanUp) {
    alerts.push({
      id: 'wan-down',
      severity: 'warn',
      title: `Lien Box / WAN (${config.router.wanInterface}) coupé`,
      detail: 'Plus aucun appareil n’a accès à Internet, mais tout ton réseau local (Proxmox, TrueNAS, Admin) fonctionne toujours.',
      remedy: `Vérifie le câble vers la Box et l'état de ${config.router.wanInterface}.`,
    });
  }
  if (!config.router.natEnabled) {
    alerts.push({
      id: 'nat-off',
      severity: 'warn',
      title: 'NAT désactivé sur le routeur',
      detail: `Les paquets privés (192.168.x.x) ne sont plus traduits en ${config.router.wanIp} vers la Box → Internet est coupé.`,
      remedy: `Réactive le NAT sur ${config.router.hostname}.`,
    });
  }
  if (config.router.firewallMode === 'block_intervlan') {
    alerts.push({
      id: 'fw-intervlan',
      severity: 'warn',
      title: 'Pare-feu inter-VLAN bloquant',
      detail: 'Les VLANs ne peuvent plus communiquer entre eux (ex. Admin VLAN 99 ne peut plus ouvrir Proxmox / TrueNAS en VLAN 10).',
      remedy: 'Repasse le pare-feu en mode standard ou autorise le flux Admin → Serveurs.',
    });
  }
  for (const conflict of ipConflicts) {
    const names = conflict.endpointIds
      .map((id) => config.endpoints.find((e) => e.id === id)?.name ?? id)
      .join(' & ');
    alerts.push({
      id: `conflict-${conflict.ip}`,
      severity: 'critical',
      title: `Conflit d'IP sur ${conflict.ip}`,
      detail: `${names} utilisent la même adresse IP ${conflict.ip} !`,
      remedy: 'Change l’adresse IP de l’un des deux appareils et vérifie la plage exclue du DHCP.',
    });
  }

  const endpointStatus: Record<string, EndpointHealthStatus> = {};
  for (const ep of config.endpoints) {
    const hasConflict = ipConflicts.some((c) => c.endpointIds.includes(ep.id));
    if (hasConflict) {
      endpointStatus[ep.id] = 'conflict';
      continue;
    }
    const port = config.sw.ports.find((p) => p.name === ep.portName);
    const vlanObj = config.router.vlans.find((v) => v.id === port?.vlanId);
    const subnetOk = vlanObj ? subnetPrefixOf(ep.ip) === vlanObj.subnetPrefix : true;
    if (!port || !port.adminUp || !port.linkUp || !subnetOk) {
      endpointStatus[ep.id] = 'isolated';
      if (port && port.adminUp && port.linkUp && !subnetOk) {
        alerts.push({
          id: `vlan-mismatch-${ep.id}`,
          severity: 'warn',
          title: `Mauvais VLAN pour ${ep.name}`,
          detail: `${ep.name} a l'IP ${ep.ip}, mais ${port.label} est dans le VLAN ${port.vlanId} (${vlanObj?.subnetPrefix ?? '?'}.x).`,
          remedy: `Remets ${port.label} dans le VLAN de ${subnetPrefixOf(ep.ip)}.0/24.`,
        });
      }
      continue;
    }
    if (ep.ipMode === 'dhcp' && !port.portfast) {
      alerts.push({
        id: `stp-${ep.id}`,
        severity: 'info',
        title: `PortFast désactivé sur ${port.label} (${ep.name})`,
        detail: 'Au redémarrage ou branchement, Spanning-Tree bloque 30 s et peut faire échouer la demande DHCP.',
        remedy: `Active "spanning-tree portfast" sur ${port.label}.`,
      });
    }
    endpointStatus[ep.id] = internetWorking ? 'ok' : 'local_only';
  }

  return {
    adminCanReachSwitch: adminToSw,
    adminCanReachRouter: adminToR1,
    interVlanWorking,
    internetWorking,
    alerts,
    endpointStatus,
    ipConflicts,
  };
}
