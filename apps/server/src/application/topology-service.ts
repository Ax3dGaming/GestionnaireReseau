import { execFile } from 'node:child_process';
import dns from 'node:dns/promises';
import { promisify } from 'node:util';
import {
  DEVICE_KINDS,
  shortenInterfaceName,
  type CdpNeighborDTO,
  type DeviceOverviewDTO,
  type EndpointAliasDTO,
  type EndpointIcon,
  type InterfaceInfoDTO,
  type NetworkTopologyDTO,
  type TopologyEndpointDTO,
  type TopologyNodeDTO,
  type TopologyPortDTO,
} from '@gr/shared';
import type { StoredDevice } from '../domain/ports.js';
import {
  fetchDeviceOverview,
  normalizeMac,
  parseCdpNeighbors,
  parseCiscoArpEntries,
  parseCiscoDhcpBindings,
  parseLldpNeighbors,
  parseMacAddressTable,
  type ArpEntry,
  type MacTableEntry,
} from '../infrastructure/cisco/cisco-parsers.js';
import type { AppDatabase } from '../infrastructure/db/database.js';
import type { SessionManager } from './session-manager.js';

const execFileAsync = promisify(execFile);

interface OuiInfo {
  readonly vendor: string;
  readonly icon: EndpointIcon;
}

// Compact offline OUI registry covering common consumer, SMB, and lab hardware
const OUI_TABLE: Record<string, OuiInfo> = {
  '00:0c:29': { vendor: 'VMware', icon: 'server' },
  '00:50:56': { vendor: 'VMware', icon: 'server' },
  '00:15:5d': { vendor: 'Hyper-V', icon: 'server' },
  '52:54:00': { vendor: 'QEMU / Proxmox', icon: 'server' },
  'bc:24:11': { vendor: 'Proxmox VE', icon: 'server' },
  '00:11:32': { vendor: 'Synology', icon: 'server' },
  '90:09:d0': { vendor: 'Synology', icon: 'server' },
  '24:5e:be': { vendor: 'QNAP', icon: 'server' },
  'b8:27:eb': { vendor: 'Raspberry Pi', icon: 'server' },
  'dc:a6:32': { vendor: 'Raspberry Pi', icon: 'server' },
  'e4:5f:01': { vendor: 'Raspberry Pi', icon: 'server' },
  '2c:cf:67': { vendor: 'Raspberry Pi', icon: 'server' },
  'd8:3a:dd': { vendor: 'Raspberry Pi', icon: 'server' },
  '00:1a:a0': { vendor: 'Dell', icon: 'pc' },
  '14:fe:b5': { vendor: 'Dell', icon: 'pc' },
  '18:03:73': { vendor: 'Dell', icon: 'pc' },
  '4c:72:b9': { vendor: 'Dell', icon: 'pc' },
  'f8:b1:56': { vendor: 'Dell', icon: 'pc' },
  '3c:d9:2b': { vendor: 'HP', icon: 'pc' },
  '9c:8e:99': { vendor: 'HP', icon: 'pc' },
  'ec:b1:d7': { vendor: 'HP', icon: 'pc' },
  '10:60:4b': { vendor: 'HP', icon: 'pc' },
  '00:1e:67': { vendor: 'Intel', icon: 'pc' },
  'a0:36:9f': { vendor: 'Intel', icon: 'pc' },
  'd8:cb:8a': { vendor: 'MSI', icon: 'pc' },
  '04:d4:c4': { vendor: 'ASUS', icon: 'pc' },
  '1c:87:2c': { vendor: 'ASUS', icon: 'pc' },
  '00:e0:4c': { vendor: 'Realtek', icon: 'pc' },
  '54:e1:ad': { vendor: 'Lenovo', icon: 'laptop' },
  'c8:5b:76': { vendor: 'Lenovo', icon: 'laptop' },
  '28:d2:44': { vendor: 'Lenovo', icon: 'laptop' },
  '00:17:f2': { vendor: 'Apple', icon: 'phone' },
  '3c:07:54': { vendor: 'Apple', icon: 'laptop' },
  'a4:83:e7': { vendor: 'Apple', icon: 'laptop' },
  'f0:18:98': { vendor: 'Apple', icon: 'phone' },
  'd0:81:7a': { vendor: 'Apple', icon: 'phone' },
  'ac:bc:32': { vendor: 'Apple', icon: 'phone' },
  '28:6c:07': { vendor: 'Xiaomi', icon: 'phone' },
  '64:cc:2e': { vendor: 'Xiaomi', icon: 'phone' },
  '9c:99:a0': { vendor: 'Xiaomi', icon: 'phone' },
  '34:23:ba': { vendor: 'Samsung', icon: 'phone' },
  'cc:07:ab': { vendor: 'Samsung', icon: 'phone' },
  'f4:f5:d8': { vendor: 'Google', icon: 'phone' },
  '00:1b:54': { vendor: 'Cisco', icon: 'switch' },
  '00:26:0b': { vendor: 'Cisco', icon: 'router' },
  '6c:20:56': { vendor: 'Cisco', icon: 'switch' },
  'c4:71:fe': { vendor: 'Cisco', icon: 'router' },
  'fc:ec:da': { vendor: 'Ubiquiti', icon: 'wifi' },
  '78:8a:20': { vendor: 'Ubiquiti', icon: 'wifi' },
  '24:a4:3c': { vendor: 'Ubiquiti', icon: 'wifi' },
  '50:c7:bf': { vendor: 'TP-Link', icon: 'wifi' },
  'b0:be:76': { vendor: 'TP-Link', icon: 'wifi' },
  'c0:25:e9': { vendor: 'TP-Link', icon: 'wifi' },
  'a0:04:60': { vendor: 'Netgear', icon: 'switch' },
  '48:e1:e9': { vendor: 'Meross', icon: 'iot' },
  '34:29:8f': { vendor: 'Meross', icon: 'iot' },
  '24:6f:28': { vendor: 'Espressif (IoT)', icon: 'iot' },
  'a4:cf:12': { vendor: 'Espressif (IoT)', icon: 'iot' },
  '00:17:88': { vendor: 'Philips Hue', icon: 'iot' },
  '00:0e:58': { vendor: 'Sonos', icon: 'iot' },
  '00:80:77': { vendor: 'Brother', icon: 'printer' },
  '30:05:5c': { vendor: 'Brother', icon: 'printer' },
  '00:26:ab': { vendor: 'Epson', icon: 'printer' },
  '00:1e:8f': { vendor: 'Canon', icon: 'printer' },
  '44:19:b6': { vendor: 'Hikvision', icon: 'camera' },
  'bc:ad:28': { vendor: 'Hikvision', icon: 'camera' },
  'ec:71:db': { vendor: 'Reolink', icon: 'camera' },
  'ac:cc:8e': { vendor: 'Axis Camera', icon: 'camera' },
  '38:01:97': { vendor: 'LG TV', icon: 'tv' },
  '00:1e:c9': { vendor: 'Dell', icon: 'pc' },
  '04:03:d6': { vendor: 'Nintendo', icon: 'tv' },
  '00:d9:d1': { vendor: 'Sony PlayStation', icon: 'tv' },
};

export function lookupOui(mac: string): OuiInfo | null {
  const prefix = mac.toLowerCase().slice(0, 8);
  return OUI_TABLE[prefix] ?? null;
}

export function inferEndpointIcon(
  hostname: string | null,
  vendor: string | null,
  fallback: EndpointIcon = 'unknown',
): EndpointIcon {
  const hay = `${hostname ?? ''} ${vendor ?? ''}`.toLowerCase();
  if (/iphone|android|redmi|pixel|galaxy|phone|mobile|samsung|xiaomi/.test(hay)) return 'phone';
  if (/ipad|tablet/.test(hay)) return 'tablet';
  if (/imprim|print|brother|epson|canon|laserjet|deskjet/.test(hay)) return 'printer';
  if (/cam|hikvision|reolink|axis|dahua/.test(hay)) return 'camera';
  if (/wifi|ap-|unifi|ubiquiti|borne|access-point|deco/.test(hay)) return 'wifi';
  if (/nas|synology|qnap|server|srv|proxmox|esxi|vmware|raspberry|pi\b/.test(hay)) return 'server';
  if (/tv|chromecast|appletv|playstation|xbox|nintendo|roku/.test(hay)) return 'tv';
  if (/plug|meross|hue|sonos|espressif|tuya|shelly|iot|thermostat/.test(hay)) return 'iot';
  if (/routeur|router|livebox|freebox|bbox|gateway|1921/.test(hay)) return 'router';
  if (/switch|sw\d|catalyst|sg250|sg350|cbs/.test(hay)) return 'switch';
  if (/macbook|laptop|portable|thinkpad|lenovo/.test(hay)) return 'laptop';
  if (/pc|desktop|workstation|windows|dell|hp|intel|realtek|asus|msi/.test(hay)) return 'pc';
  return fallback;
}

export async function readLocalHostArpTable(): Promise<Map<string, string>> {
  const macToIp = new Map<string, string>();
  try {
    const { stdout } = await execFileAsync('arp', ['-a'], {
      timeout: 3000,
      windowsHide: true,
      encoding: 'utf8',
    });
    for (const line of stdout.split('\n')) {
      const m =
        /(\d+\.\d+\.\d+\.\d+)\s+([0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2})/i.exec(
          line,
        );
      if (m) {
        const ip = m[1]!;
        const mac = normalizeMac(m[2]!);
        if (mac && mac !== 'ff:ff:ff:ff:ff:ff' && !ip.endsWith('.255') && !ip.startsWith('224.') && !ip.startsWith('239.')) {
          macToIp.set(mac, ip);
        }
      }
    }
  } catch {
    // Non-fatal if arp command is unavailable
  }
  return macToIp;
}

async function resolveHostnameFast(ip: string, timeoutMs = 350): Promise<string | null> {
  try {
    const names = await Promise.race([
      dns.reverse(ip),
      new Promise<string[]>((resolve) => setTimeout(() => resolve([]), timeoutMs)),
    ]);
    const first = names[0]?.trim();
    if (!first) return null;
    // Drop trailing domain suffix like .home or .local for cleaner Livebox-style labels
    return first.replace(/\.$/, '').split('.')[0] ?? first;
  } catch {
    return null;
  }
}

function normalizePortKey(name: string): string {
  const compact = name.replace(/\s+/g, '').toLowerCase();
  const short = shortenInterfaceName(name).replace(/\s+/g, '').toLowerCase();
  // Also normalize e.g. "gig0/25" -> "gi0/25", "eth0/1" -> "et0/1"
  if (compact.startsWith('gigabitethernet')) return `gi${compact.slice(15)}`;
  if (compact.startsWith('gig')) return `gi${compact.slice(3)}`;
  if (compact.startsWith('fastethernet')) return `fa${compact.slice(12)}`;
  if (compact.startsWith('fas')) return `fa${compact.slice(3)}`;
  if (compact.startsWith('ethernet')) return `et${compact.slice(8)}`;
  if (compact.startsWith('eth')) return `et${compact.slice(3)}`;
  return short;
}

function matchInterfaceByPort(
  interfaces: readonly InterfaceInfoDTO[],
  rawPort: string,
): InterfaceInfoDTO | undefined {
  const target = normalizePortKey(rawPort);
  const exact = interfaces.find(
    (iface) =>
      normalizePortKey(iface.name) === target ||
      normalizePortKey(iface.short) === target ||
      iface.label.toLowerCase() === rawPort.trim().toLowerCase(),
  );
  if (exact) return exact;

  // Fallback by trailing port number for physical switch ports only (never match router subinterfaces like Gi0/1.999)
  if (!rawPort.includes('.')) {
    const numMatch = /(\d+)$/.exec(rawPort.trim());
    if (numMatch?.[1]) {
      const num = numMatch[1];
      return interfaces.find((iface) => iface.physical && !iface.name.includes('.') && iface.label === num);
    }
  }
  return undefined;
}

interface RawDeviceDiscovery {
  readonly device: StoredDevice;
  readonly overview: DeviceOverviewDTO | null;
  readonly macTable: MacTableEntry[];
  readonly arpEntries: ArpEntry[];
  readonly arpMap: Map<string, string>;
  readonly dhcpIpMap: Map<string, string>;
  readonly dhcpHostnames: Map<string, string>;
  readonly neighbors: CdpNeighborDTO[];
  readonly error: string | null;
}

export class TopologyService {
  private readonly db: AppDatabase;
  private readonly sessions: SessionManager;
  private cached: NetworkTopologyDTO | null = null;

  constructor(db: AppDatabase, sessions: SessionManager) {
    this.db = db;
    this.sessions = sessions;
  }

  clearCache(): void {
    this.cached = null;
  }

  async getTopology(useCache = false): Promise<NetworkTopologyDTO> {
    if (useCache && this.cached) {
      return this.cached;
    }

    const settings = this.db.getSettings();
    const devices = this.db.listDevices();
    const aliases = this.db.listEndpointAliases();

    // Global correlation tables built from router(s), switches, and local PC ARP table
    const globalMacToIp = settings.demoMode ? new Map<string, string>() : await readLocalHostArpTable();
    const globalMacToHostname = new Map<string, string>();

    const discoveries: RawDeviceDiscovery[] = await Promise.all(
      devices.map((dev) => this.discoverDevice(dev)),
    );

    // Merge live ARP first (preferring freshest ARP age), then fallback to DHCP bindings only if MAC has no live ARP.
    // This prevents stale non-expired DHCP leases (e.g. .21) from overriding a machine's new static IP (e.g. .10).
    const bestArpAgeByMac = new Map<string, number>();
    for (const d of discoveries) {
      for (const entry of d.arpEntries) {
        if (entry.isSelf) continue;
        const age = entry.ageMin ?? Number.MAX_SAFE_INTEGER;
        const prevAge = bestArpAgeByMac.get(entry.mac);
        if (prevAge === undefined || age <= prevAge) {
          globalMacToIp.set(entry.mac, entry.ip);
          bestArpAgeByMac.set(entry.mac, age);
        }
      }
      for (const [mac, ip] of d.arpMap.entries()) {
        if (!bestArpAgeByMac.has(mac)) {
          globalMacToIp.set(mac, ip);
        }
      }
    }
    for (const d of discoveries) {
      for (const [mac, ip] of d.dhcpIpMap.entries()) {
        if (!globalMacToIp.has(mac)) {
          globalMacToIp.set(mac, ip);
        }
      }
      for (const [mac, host] of d.dhcpHostnames.entries()) {
        globalMacToHostname.set(mac, host);
      }
    }

    // Optional fast reverse-DNS for discovered IPs without a hostname (real mode only)
    if (!settings.demoMode) {
      const ipsToResolve = new Set<string>();
      for (const [mac, ip] of globalMacToIp.entries()) {
        if (!globalMacToHostname.has(mac) && !aliases.get(mac)?.label) {
          ipsToResolve.add(ip);
        }
      }
      const ipToHost = new Map<string, string>();
      await Promise.all(
        Array.from(ipsToResolve)
          .slice(0, 32)
          .map(async (ip) => {
            const name = await resolveHostnameFast(ip, 350);
            if (name) ipToHost.set(ip, name);
          }),
      );
      for (const [mac, ip] of globalMacToIp.entries()) {
        if (!globalMacToHostname.has(mac) && ipToHost.has(ip)) {
          globalMacToHostname.set(mac, ipToHost.get(ip)!);
        }
      }
    }

    // Collect MACs already placed on a reachable switch's physical port so router ARP doesn't duplicate them
    const switchLearnedMacs = new Set<string>();
    for (const d of discoveries) {
      if (DEVICE_KINDS[d.device.type].role === 'switch' && d.overview) {
        for (const entry of d.macTable) {
          switchLearnedMacs.add(entry.mac);
        }
      }
    }

    // Build lookup for managed devices to resolve CDP/LLDP links between managed switches & routers
    const findManagedDevice = (neighborName: string, excludeId: string): RawDeviceDiscovery | undefined => {
      const target = neighborName.toLowerCase().split('.')[0] ?? neighborName.toLowerCase();
      const nbMac = normalizeMac(neighborName);
      const nbIp = nbMac ? globalMacToIp.get(nbMac) ?? null : null;

      return discoveries.find((cand) => {
        if (cand.device.id === excludeId) return false;
        const host = (cand.overview?.hostname ?? '').toLowerCase().split('.')[0] ?? '';
        const name = cand.device.name.toLowerCase();
        if (nbIp && (cand.device.host === nbIp || cand.overview?.mgmtIp === nbIp)) {
          return true;
        }
        return (
          (host && (host === target || host.includes(target) || target.includes(host))) ||
          name.includes(target) ||
          target.includes(cand.device.id.toLowerCase())
        );
      });
    };

    const nodes: TopologyNodeDTO[] = discoveries.map((disc) => {
      const role = DEVICE_KINDS[disc.device.type].role;
      const physicalIfaces = (disc.overview?.interfaces ?? []).filter((i) => i.physical);

      // Index MACs, router ARP entries, and CDP/LLDP neighbors by matched interface name
      const macsByPort = new Map<string, MacTableEntry[]>();
      for (const entry of disc.macTable) {
        const matched = matchInterfaceByPort(physicalIfaces, entry.port);
        const key = matched ? matched.name : entry.port;
        const list = macsByPort.get(key) ?? [];
        list.push(entry);
        macsByPort.set(key, list);
      }

      const arpsByPort = new Map<string, ArpEntry[]>();
      if (role === 'router') {
        for (const entry of disc.arpEntries) {
          if (entry.isSelf || !entry.iface) continue;
          const matched = matchInterfaceByPort(physicalIfaces, entry.iface);
          const key = matched ? matched.name : entry.iface;
          const list = arpsByPort.get(key) ?? [];
          if (!list.some((a) => a.mac === entry.mac)) {
            list.push(entry);
          }
          arpsByPort.set(key, list);
        }
      }

      const neighborsByPort = new Map<string, CdpNeighborDTO[]>();
      for (const nb of disc.neighbors) {
        let matched = matchInterfaceByPort(physicalIfaces, nb.local);
        // On IOS router-on-a-stick, CDP may arrive on native subinterface (e.g. Gi0/1.999);
        // attach to parent physical trunk (Gi0/1) when present
        if (matched && role === 'router' && matched.name.includes('.')) {
          const baseName = matched.name.split('.')[0]!;
          const parentPhysical = physicalIfaces.find((i) => i.name === baseName);
          if (parentPhysical) {
            matched = parentPhysical;
          }
        }
        const key = matched ? matched.name : nb.local;
        const list = neighborsByPort.get(key) ?? [];
        list.push(nb);
        neighborsByPort.set(key, list);
      }

      let uplinkDeviceId: string | null = null;
      let uplinkPort: string | null = null;
      let parentPort: string | null = null;

      const ports: TopologyPortDTO[] = physicalIfaces.map((iface) => {
        const portNeighbors = neighborsByPort.get(iface.name) ?? [];
        const portMacs = macsByPort.get(iface.name) ?? [];
        const portArps = arpsByPort.get(iface.name) ?? [];
        const endpoints: TopologyEndpointDTO[] = [];
        let isUplink = false;

        // Infer VLAN ID from router subinterface name (e.g. GigabitEthernet0/1.10 -> VLAN 10)
        const subVlanMatch = /\.(\d+)$/.exec(iface.name);
        const inferredVlan = iface.vlan ?? (subVlanMatch ? Number(subVlanMatch[1]) : null);

        // 1) Process CDP / LLDP neighbors on this port
        for (const nb of portNeighbors) {
          const linked = findManagedDevice(nb.device, disc.device.id);
          const linkedRole = linked ? DEVICE_KINDS[linked.device.type].role : null;
          const nbMac = normalizeMac(nb.device);
          const resolvedNbIp =
            linked?.overview?.mgmtIp ??
            (linked?.device.host || null) ??
            (nbMac ? globalMacToIp.get(nbMac) ?? null : null);
          const nbAlias = nbMac ? aliases.get(nbMac) : undefined;

          if (linked && role === 'switch' && linkedRole === 'router' && !uplinkDeviceId) {
            uplinkDeviceId = linked.device.id;
            uplinkPort = iface.name;
            parentPort = nb.remote;
            isUplink = true;
          } else if (linked && role === 'router') {
            isUplink = true;
          } else if (/router|switch|catalyst|sg250|sg350|cbs|c1900|1921/i.test(`${nb.device} ${nb.platform}`)) {
            isUplink = true;
          }

          const displayName =
            linked?.device.name ??
            (nbAlias?.label || (nbMac && nb.platform && nb.platform !== 'LLDP' ? `${nb.platform} (${nb.device})` : nb.device));

          endpoints.push({
            mac: nbMac ?? `neighbor:${nb.device.toLowerCase()}`,
            ip: resolvedNbIp,
            hostname: nb.device,
            customLabel: nbAlias?.label || null,
            notes: nbAlias?.notes ?? '',
            panelUrl: nbAlias?.panelUrl || null,
            displayName,
            vendor: nb.platform || 'Cisco',
            icon:
              nbAlias && nbAlias.icon !== 'unknown'
                ? nbAlias.icon
                : linkedRole === 'router' || /1921|router/i.test(nb.platform)
                  ? 'router'
                  : 'switch',
            vlan: inferredVlan,
            source: nb.platform === 'LLDP' ? 'lldp' : 'cdp',
            linkedDeviceId: linked?.device.id ?? null,
            neighborInfo: {
              device: nb.device,
              platform: nb.platform,
              remotePort: nb.remote,
            },
          });
        }

        // 2) Process learned MAC addresses on switch ports (skip flooding uplink ports with remote router MACs)
        if (!isUplink || portMacs.length <= 2) {
          for (const entry of portMacs) {
            const alias: EndpointAliasDTO | undefined = aliases.get(entry.mac);
            const ip = globalMacToIp.get(entry.mac) ?? null;
            const hostname = globalMacToHostname.get(entry.mac) ?? null;
            const oui = lookupOui(entry.mac);
            const vendor = oui?.vendor ?? null;

            // Avoid duplicating a managed device already shown as CDP/LLDP neighbor on this same port
            if (isUplink && ip && endpoints.some((e) => e.ip === ip)) {
              continue;
            }

            const autoIcon = inferEndpointIcon(hostname, vendor, oui?.icon ?? 'unknown');
            const icon: EndpointIcon =
              alias && alias.icon !== 'unknown' ? alias.icon : autoIcon;
            const customLabel = alias?.label ? alias.label : null;
            const shortMac = entry.mac.slice(-8).toUpperCase();
            const displayName =
              customLabel ??
              hostname ??
              (vendor ? `${vendor} (${shortMac})` : ip ?? entry.mac.toUpperCase());

            endpoints.push({
              mac: entry.mac,
              ip,
              hostname,
              customLabel,
              notes: alias?.notes ?? '',
              panelUrl: alias?.panelUrl || null,
              displayName,
              vendor,
              icon,
              vlan: entry.vlan ?? inferredVlan,
              source: 'mac',
              linkedDeviceId: null,
            });
          }
        }

        // 3) Process router ARP entries on router interfaces / VLAN subinterfaces
        //    (skip MACs already mapped to a physical switch port or already listed as a neighbor)
        for (const arp of portArps) {
          if (switchLearnedMacs.has(arp.mac)) continue;
          if (endpoints.some((e) => e.mac === arp.mac || (e.ip && e.ip === arp.ip))) continue;

          const alias: EndpointAliasDTO | undefined = aliases.get(arp.mac);
          const hostname = globalMacToHostname.get(arp.mac) ?? null;
          const oui = lookupOui(arp.mac);
          const vendor = oui?.vendor ?? null;
          const isWanIface = /wan|box|internet/i.test(iface.description);
          const isLikelyGateway = isWanIface && /\.(1|254)$/.test(arp.ip);
          const autoIcon = inferEndpointIcon(
            hostname,
            vendor,
            isLikelyGateway ? 'router' : oui?.icon ?? 'unknown',
          );
          const icon: EndpointIcon =
            alias && alias.icon !== 'unknown' ? alias.icon : autoIcon;
          const customLabel = alias?.label ? alias.label : null;
          const displayName =
            customLabel ??
            hostname ??
            (isLikelyGateway
              ? `Passerelle / Box (${arp.ip})`
              : vendor
                ? `${vendor} (${arp.ip})`
                : arp.ip);

          endpoints.push({
            mac: arp.mac,
            ip: arp.ip,
            hostname,
            customLabel,
            notes: alias?.notes ?? '',
            panelUrl: alias?.panelUrl || null,
            displayName,
            vendor,
            icon,
            vlan: inferredVlan,
            source: 'arp',
            linkedDeviceId: null,
          });
        }

        return {
          name: iface.name,
          short: iface.short,
          label: iface.label,
          state: iface.state,
          stateText: iface.stateText,
          ip: iface.ip,
          vlan: inferredVlan,
          description: iface.description,
          mediaKind: iface.mediaKind,
          hardware: iface.hardware,
          isUplink,
          endpoints,
        };
      });

      return {
        deviceId: disc.device.id,
        name: disc.device.name,
        hostname: disc.overview?.hostname ?? disc.device.name,
        kind: disc.device.type,
        role,
        model: disc.overview?.model ?? DEVICE_KINDS[disc.device.type].label,
        version: disc.overview?.version ?? '',
        mgmtIp: disc.overview?.mgmtIp ?? (disc.device.host || null),
        reachable: disc.overview !== null,
        error: disc.error,
        ports,
        uplinkDeviceId,
        uplinkPort,
        parentPort,
      };
    });

    // Fallback hierarchy: if there is a single reachable router and a switch without CDP/LLDP uplink,
    // link via matching port description ("uplink" / "routeur") when unambiguous
    const routers = nodes.filter((n) => n.role === 'router' && n.reachable);
    if (routers.length === 1) {
      const router = routers[0]!;
      const lanPort =
        router.ports.find((p) => p.state === 'up' && p.ip && !/internet|wan|box/i.test(p.description)) ??
        router.ports.find((p) => p.state === 'up');

      for (const node of nodes) {
        if (node.role === 'switch' && !node.uplinkDeviceId && lanPort) {
          const guessedUplink = node.ports.find(
            (p) => p.state === 'up' && /uplink|routeur|router/i.test(p.description),
          );
          if (guessedUplink) {
            node.uplinkDeviceId = router.deviceId;
            node.uplinkPort = guessedUplink.name;
            node.parentPort = lanPort.name;
            guessedUplink.isUplink = true;
          }
        }
      }
    }

    // Compute unique connected endpoints summary (excluding internal managed switch/router links)
    const uniqueEndpointMacs = new Set<string>();
    let activePorts = 0;
    let totalPorts = 0;
    for (const node of nodes) {
      for (const port of node.ports) {
        totalPorts += 1;
        if (port.state === 'up') activePorts += 1;
        for (const ep of port.endpoints) {
          if (!ep.linkedDeviceId) {
            uniqueEndpointMacs.add(ep.mac);
          }
        }
      }
    }

    const topology: NetworkTopologyDTO = {
      fetchedAt: new Date().toLocaleTimeString('fr-FR', { hour12: false }),
      demoMode: settings.demoMode,
      nodes,
      summary: {
        managedDevices: nodes.length,
        reachableDevices: nodes.filter((n) => n.reachable).length,
        activePorts,
        totalPorts,
        connectedEndpoints: uniqueEndpointMacs.size,
      },
    };

    this.cached = topology;
    return topology;
  }

  private async discoverDevice(device: StoredDevice): Promise<RawDeviceDiscovery> {
    try {
      return await this.sessions.call(device.id, async (sess, dev) => {
        const overview = await fetchDeviceOverview(sess, dev.id, dev.type);
        this.sessions.overviews.set(dev.id, overview);

        const role = DEVICE_KINDS[dev.type].role;
        let macTable: MacTableEntry[] = [];
        const arpEntries: ArpEntry[] = [];
        const arpMap = new Map<string, string>();
        const dhcpIpMap = new Map<string, string>();
        const dhcpHostnames = new Map<string, string>();
        const neighbors: CdpNeighborDTO[] = [];

        if (role === 'switch') {
          // 1) MAC address table (covers SG250/SG350/CBS, IOS Switch, Catalyst 1900)
          const macCmds =
            dev.type === 'cat1900'
              ? ['show mac-address-table', 'show mac address-table']
              : ['show mac address-table', 'show mac-address-table'];
          for (const cmd of macCmds) {
            try {
              const raw = await sess.run(cmd, 25000);
              const parsed = parseMacAddressTable(raw);
              if (parsed.length > 0) {
                macTable = parsed;
                break;
              }
            } catch {
              // try next syntax
            }
          }

          // 2) Switch ARP table (Cisco SMB supports "show arp")
          try {
            const parsedArp = parseCiscoArpEntries(await sess.run('show arp', 15000));
            arpEntries.push(...parsedArp);
            for (const entry of parsedArp) {
              arpMap.set(entry.mac, entry.ip);
            }
          } catch {
            // optional
          }

          // 3) CDP & LLDP neighbors
          try {
            neighbors.push(...parseCdpNeighbors(await sess.run('show cdp neighbors', 15000)));
          } catch {
            // optional
          }
          try {
            const lldp = parseLldpNeighbors(await sess.run('show lldp neighbors', 15000));
            for (const item of lldp) {
              if (!neighbors.some((n) => normalizePortKey(n.local) === normalizePortKey(item.local))) {
                neighbors.push(item);
              }
            }
          } catch {
            // optional
          }
        } else {
          // Router: ARP + DHCP bindings + CDP neighbors
          try {
            const parsedArp = parseCiscoArpEntries(await sess.run('show ip arp', 15000));
            arpEntries.push(...parsedArp);
            for (const entry of parsedArp) {
              arpMap.set(entry.mac, entry.ip);
            }
          } catch {
            // optional
          }
          try {
            const bindings = parseCiscoDhcpBindings(await sess.run('show ip dhcp binding', 15000));
            for (const b of bindings) {
              dhcpIpMap.set(b.mac, b.ip);
              if (b.hostname) {
                dhcpHostnames.set(b.mac, b.hostname);
              }
            }
          } catch {
            // optional
          }
          try {
            neighbors.push(...parseCdpNeighbors(await sess.run('show cdp neighbors', 15000)));
          } catch {
            // optional
          }
        }

        return {
          device,
          overview,
          macTable,
          arpEntries,
          arpMap,
          dhcpIpMap,
          dhcpHostnames,
          neighbors,
          error: null,
        };
      });
    } catch (err) {
      return {
        device,
        overview: this.sessions.overviews.get(device.id) ?? null,
        macTable: [],
        arpEntries: [],
        arpMap: new Map(),
        dhcpIpMap: new Map(),
        dhcpHostnames: new Map(),
        neighbors: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
