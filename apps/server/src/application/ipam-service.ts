import {
  DEVICE_KINDS,
  type DhcpPoolDTO,
  type IpamPlanDTO,
  type IpamSubnetDTO,
} from '@gr/shared';
import { parseCiscoDhcpPools } from '../infrastructure/cisco/cisco-parsers.js';
import type { AppDatabase } from '../infrastructure/db/database.js';
import type { SessionManager } from './session-manager.js';
import type { TopologyService } from './topology-service.js';

function ipToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return 0;
  }
  return (((parts[0]! << 24) >>> 0) + (parts[1]! << 16) + (parts[2]! << 8) + parts[3]!) >>> 0;
}

function subnetPrefixOf(ip: string): string {
  return ip.split('.').slice(0, 3).join('.');
}

function computeNextStaticIp(
  prefix: string,
  usedIps: Set<string>,
  excludedRanges: ReadonlyArray<{ from: string; to: string }>,
): string | null {
  // Prefer inside an excluded static range (e.g. .2..20) when configured
  for (const range of excludedRanges) {
    const startOctet = Number(range.from.split('.')[3] ?? 2);
    const endOctet = Number(range.to.split('.')[3] ?? 20);
    for (let oct = Math.max(2, startOctet); oct <= Math.min(253, endOctet); oct += 1) {
      const candidate = `${prefix}.${oct}`;
      if (!usedIps.has(candidate)) {
        return candidate;
      }
    }
  }

  // Fallback: first free host starting at .2
  for (let oct = 2; oct <= 253; oct += 1) {
    const candidate = `${prefix}.${oct}`;
    if (!usedIps.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

export class IpamService {
  private readonly db: AppDatabase;
  private readonly sessions: SessionManager;
  private readonly topology: TopologyService;

  constructor(db: AppDatabase, sessions: SessionManager, topology: TopologyService) {
    this.db = db;
    this.sessions = sessions;
    this.topology = topology;
  }

  async buildPlan(): Promise<IpamPlanDTO> {
    const topo = await this.topology.getTopology(true);
    const devices = this.db.listDevices();

    // Fetch DHCP pools from reachable router(s)
    const allPools: DhcpPoolDTO[] = [];
    for (const dev of devices) {
      if (DEVICE_KINDS[dev.type].role !== 'router') continue;
      try {
        const cfg = await this.sessions.call(dev.id, async (sess) => {
          await sess.ensureEnable();
          return sess.run('show running-config', 45000);
        });
        allPools.push(...parseCiscoDhcpPools(cfg));
      } catch {
        // Non-fatal if router is unreachable
      }
    }

    const subnetsMap = new Map<string, IpamSubnetDTO>();

    // 1) Seed subnets from router interfaces/subinterfaces
    for (const node of topo.nodes) {
      if (node.role !== 'router') continue;
      for (const port of node.ports) {
        if (!port.ip) continue;
        const prefix = subnetPrefixOf(port.ip);
        if (subnetsMap.has(prefix)) continue;

        const matchingPool = allPools.find((p) => subnetPrefixOf(p.network) === prefix);
        const subnet: IpamSubnetDTO = {
          vlanId: port.vlan,
          name: port.description || (port.vlan ? `VLAN ${port.vlan}` : port.short),
          interfaceName: port.short,
          gatewayIp: port.ip,
          cidr: `${prefix}.0/24`,
          subnetPrefix: prefix,
          excludedRanges: matchingPool?.excludedRanges ?? [],
          dhcpEnabled: Boolean(matchingPool),
          entries: [
            {
              ip: port.ip,
              mac: null,
              name: `${node.name} (${port.short})`,
              source: 'router',
              port: port.short,
              kind: 'gateway',
              panelUrl: null,
            },
          ],
          nextSuggestedStaticIp: null,
        };
        subnetsMap.set(prefix, subnet);
      }
    }

    const ensureSubnet = (ip: string, vlanId: number | null): IpamSubnetDTO => {
      const prefix = subnetPrefixOf(ip);
      const existing = subnetsMap.get(prefix);
      if (existing) return existing;
      const matchingPool = allPools.find((p) => subnetPrefixOf(p.network) === prefix);
      const created: IpamSubnetDTO = {
        vlanId,
        name: vlanId ? `VLAN ${vlanId}` : `Réseau ${prefix}.0/24`,
        interfaceName: '—',
        gatewayIp: `${prefix}.1`,
        cidr: `${prefix}.0/24`,
        subnetPrefix: prefix,
        excludedRanges: matchingPool?.excludedRanges ?? [],
        dhcpEnabled: Boolean(matchingPool),
        entries: [],
        nextSuggestedStaticIp: null,
      };
      subnetsMap.set(prefix, created);
      return created;
    };

    // 2) Add managed switches
    for (const node of topo.nodes) {
      if (node.role === 'switch' && node.mgmtIp) {
        const sub = ensureSubnet(node.mgmtIp, null);
        if (!sub.entries.some((e) => e.ip === node.mgmtIp)) {
          sub.entries.push({
            ip: node.mgmtIp,
            mac: null,
            name: `${node.name} (${node.hostname})`,
            source: 'switch',
            port: node.uplinkPort,
            kind: 'managed',
            panelUrl: null,
          });
        }
      }
    }

    // 3) Add every discovered endpoint with an IP
    for (const node of topo.nodes) {
      for (const port of node.ports) {
        for (const ep of port.endpoints) {
          if (!ep.ip || ep.linkedDeviceId) continue;
          const sub = ensureSubnet(ep.ip, ep.vlan ?? port.vlan);
          const existing = sub.entries.find((e) => e.ip === ep.ip);
          const portDesc = `${node.hostname} · ${/^\d+$/.test(port.label) ? `Port ${port.label}` : port.label}`;
          if (existing) {
            // Upgrade entry if switch port info is richer than router ARP
            if (node.role === 'switch' && existing.source !== 'switch' && existing.source !== 'router') {
              existing.port = portDesc;
              existing.name = ep.displayName;
              existing.panelUrl = ep.panelUrl;
            }
            continue;
          }

          const inExcluded = sub.excludedRanges.some((r) => {
            const val = ipToInt(ep.ip!);
            return val >= ipToInt(r.from) && val <= ipToInt(r.to);
          });

          sub.entries.push({
            ip: ep.ip,
            mac: ep.mac.startsWith('neighbor:') ? null : ep.mac,
            name: ep.displayName,
            source: ep.source === 'arp' ? 'arp' : 'endpoint',
            port: portDesc,
            kind: sub.dhcpEnabled && !inExcluded ? 'dhcp' : 'static',
            panelUrl: ep.panelUrl,
          });
        }
      }
    }

    // 4) Sort entries by numeric IP and compute next suggested static IP per subnet
    const subnets = Array.from(subnetsMap.values())
      .map((sub) => {
        sub.entries.sort((a, b) => ipToInt(a.ip) - ipToInt(b.ip));
        const used = new Set(sub.entries.map((e) => e.ip));
        if (sub.gatewayIp) used.add(sub.gatewayIp);
        return {
          ...sub,
          nextSuggestedStaticIp: computeNextStaticIp(sub.subnetPrefix, used, sub.excludedRanges),
        };
      })
      .sort((a, b) => (a.vlanId ?? 9999) - (b.vlanId ?? 9999) || a.cidr.localeCompare(b.cidr));

    return {
      generatedAt: new Date().toLocaleTimeString('fr-FR', { hour12: false }),
      demoMode: topo.demoMode,
      subnets,
    };
  }
}
