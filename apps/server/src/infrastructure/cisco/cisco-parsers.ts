import {
  isVirtualInterface,
  shortenInterfaceName,
  type CdpNeighborDTO,
  type DeviceKind,
  type DeviceOverviewDTO,
  type DevicePoeSummaryDTO,
  type DhcpLeaseDTO,
  type DhcpPoolDTO,
  type InterfaceInfoDTO,
  type InterfaceMediaKind,
  type InterfaceVisualState,
  type PingResultDTO,
  type PortPoeDTO,
  type TracerouteHopDTO,
  type VlanInfoDTO,
} from '@gr/shared';
import type { CiscoSession } from './cisco-session.js';

export function formatFrenchUptime(raw: string): string {
  let s = raw.trim();
  const replacements: ReadonlyArray<readonly [RegExp, string]> = [
    [/\byears\b/g, 'ans'],
    [/\byear\b/g, 'an'],
    [/\bweeks\b/g, 'semaines'],
    [/\bweek\b/g, 'semaine'],
    [/\bdays\b/g, 'jours'],
    [/\bday\b/g, 'jour'],
    [/\bhours\b/g, 'heures'],
    [/\bhour\b/g, 'heure'],
    [/\bminutes\b/g, 'minutes'],
    [/\bminute\b/g, 'minute'],
    [/\bseconds\b/g, 'secondes'],
    [/\bsecond\b/g, 'seconde'],
    [/(\d+)jour\(s\)/g, '$1 j'],
    [/(\d+)day\(s\)/g, '$1 j'],
    [/(\d+)hour\(s\)/g, '$1 h'],
    [/(\d+)minute\(s\)/g, '$1 min'],
    [/\s*(\d+)second\(s\)/g, ''],
  ];
  for (const [re, rep] of replacements) {
    s = s.replace(re, rep);
  }
  return s.trim();
}

export function resolveInterfaceState(
  adminUp: boolean,
  linkUp: boolean,
): { state: InterfaceVisualState; stateText: string } {
  if (!adminUp) {
    return { state: 'disabled', stateText: 'Désactivé' };
  }
  if (linkUp) {
    return { state: 'up', stateText: 'Connecté' };
  }
  return { state: 'down', stateText: 'Pas de câble / pas de signal' };
}

function detectMediaKind(
  name: string,
  short: string,
  hardware = '',
  physical = true,
): InterfaceMediaKind {
  if (!physical) {
    return 'virtual';
  }
  const hwLow = hardware.toLowerCase();
  const nameLow = name.toLowerCase();
  if (hwLow.includes('sfp') || hwLow.includes('1000base-sx') || hwLow.includes('fiber') || nameLow.includes('sfp')) {
    return 'sfp';
  }
  if (hwLow.includes('aui')) {
    return 'aui';
  }
  if (short.startsWith('Gi') || short.startsWith('Te') || hwLow.includes('1000base')) {
    return 'gigabit';
  }
  return 'copper';
}

export function parseVersion(
  text: string,
  kind: DeviceKind,
): { model: string; version: string; uptime: string } {
  const info = { model: '', version: '', uptime: '' };
  const upMatch = /uptime is ([^\n]+)/.exec(text);
  if (upMatch?.[1]) {
    info.uptime = formatFrenchUptime(upMatch[1]);
  }
  const verMatch = /Version[:\s]+([^\s,]+)/.exec(text);
  if (verMatch?.[1]) {
    info.version = verMatch[1];
  }
  if (kind === 'cat1900') {
    const modelMatch = /(Catalyst \d{4}[^\n,]*)/.exec(text);
    info.model = modelMatch?.[1]?.trim() || 'Catalyst 1900';
  } else if (kind === 'cisco_smb' || /Active-image:/i.test(text)) {
    const imgMatch = /(Sx\d+[-X\d]+|SG\d+[-\w]*|SF\d+[-\w]*|CBS\d+[-\w]*)/i.exec(text);
    info.model = imgMatch?.[1] ? `Cisco ${imgMatch[1]}` : 'Cisco Small Business';
  } else {
    const modelMatch = /^[Cc]isco (\S+) \(.+\) (?:processor|with)/m.exec(text);
    if (modelMatch?.[1]) {
      info.model = modelMatch[1];
    }
  }
  return info;
}

export function parseSmbSystem(text: string): { model: string; uptime: string } {
  const modelMatch = /System Description:\s*([^\n]+)/i.exec(text);
  const upMatch = /System Up Time[^:]*:\s*(\d+),(\d+):(\d+):(\d+)/i.exec(text);
  let uptime = '';
  if (upMatch) {
    const days = Number(upMatch[1]);
    const hours = Number(upMatch[2]);
    const mins = Number(upMatch[3]);
    const parts: string[] = [];
    if (days > 0) parts.push(`${days} j`);
    if (hours > 0 || days > 0) parts.push(`${hours} h`);
    parts.push(`${mins} min`);
    uptime = parts.join(' ');
  }
  return {
    model: modelMatch?.[1]?.trim() ?? '',
    uptime,
  };
}

export function parseSmbInterfacesStatus(
  text: string,
  adminMap: Map<string, boolean> = new Map(),
): InterfaceInfoDTO[] {
  const out: InterfaceInfoDTO[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('-') || line.startsWith('Port') || line.startsWith('Ch')) {
      continue;
    }
    // Matches e.g.:
    // gi1      1G-Copper    Full    1000  Enabled  Off  Up          Disabled Off
    // gi25     1G-Combo-C   Full    1000  Enabled  Off  Up          Disabled Off
    // gi27     1G-Fiber       --      --     --     --  Down           --     --
    // gi1/0/1  1G-Copper    Full    1000  Enabled  Off  Up          Disabled Off
    const m =
      /^((?:gi|fa|te|ge)\d+(?:\/\d+)*)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(Up|Down|Not Present)/i.exec(
        line,
      );
    if (!m) {
      continue;
    }
    const name = m[1]!;
    const mediaType = m[2]!;
    const duplex = m[3]!;
    const speed = m[4]!;
    const linkState = m[7]!.toLowerCase();

    const numMatch = /(\d+)$/.exec(name);
    const label = numMatch?.[1] ?? name;
    const adminUp = adminMap.get(name.toLowerCase()) ?? true;
    const linkUp = adminUp && linkState === 'up';
    const { state, stateText } = resolveInterfaceState(adminUp, linkUp);

    const typeLow = mediaType.toLowerCase();
    const mediaKind: InterfaceMediaKind =
      typeLow.includes('fiber') || typeLow.includes('sfp')
        ? 'sfp'
        : typeLow.includes('1g') || typeLow.includes('10g') || typeLow.includes('combo')
          ? 'gigabit'
          : 'copper';

    const hwParts = [mediaType];
    if (speed !== '--') hwParts.push(`${speed} Mb/s`);
    if (duplex !== '--') hwParts.push(duplex);

    out.push({
      name,
      short: name,
      label,
      physical: true,
      adminUp,
      linkUp,
      state,
      stateText,
      ip: null,
      description: '',
      vlan: 1,
      mediaKind,
      hardware: hwParts.join(' · '),
    });
  }
  return out;
}

export function parseSmbInterfacesConfig(text: string): Map<string, boolean> {
  const adminMap = new Map<string, boolean>();
  for (const rawLine of text.split('\n')) {
    const m = /^((?:gi|fa|te|ge)\d+(?:\/\d+)*)\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+(Up|Down)/i.exec(
      rawLine.trim(),
    );
    if (m?.[1] && m[2]) {
      adminMap.set(m[1].toLowerCase(), m[2].toLowerCase() === 'up');
    }
  }
  return adminMap;
}

export function parseSmbInterfacesDescription(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of text.split('\n')) {
    const m = /^((?:gi|fa|te|ge)\d+(?:\/\d+)*)\s+(.+)$/i.exec(rawLine.trimEnd());
    if (m?.[1] && m[2]) {
      const desc = m[2].trim();
      if (desc && !desc.startsWith('--')) {
        map.set(m[1].toLowerCase(), desc);
      }
    }
  }
  return map;
}

export function parseSmbIpInterface(text: string): string | null {
  const m = /(\d+\.\d+\.\d+\.\d+)\/\d+\s+vlan\s+\d+/i.exec(text);
  if (m?.[1]) {
    return m[1];
  }
  const alt = /vlan\s+\d+\s+(\d+\.\d+\.\d+\.\d+)/i.exec(text);
  return alt?.[1] ?? null;
}

function expandSmbPortRanges(spec: string): string[] {
  const ports: string[] = [];
  for (const token of spec.split(/[\s,]+/)) {
    const t = token.trim();
    if (!t) continue;
    const rangeMatch = /^([a-z]+(?:\d+\/\d+\/)?)(\d+)-(\d+)$/i.exec(t);
    if (rangeMatch) {
      const prefix = rangeMatch[1]!.toLowerCase();
      const start = Number(rangeMatch[2]!);
      const end = Number(rangeMatch[3]!);
      for (let n = start; n <= end && n - start <= 128; n += 1) {
        ports.push(`${prefix}${n}`);
      }
    } else if (/^(?:gi|fa|te|ge)\d+(?:\/\d+)*$/i.test(t)) {
      ports.push(t.toLowerCase());
    }
  }
  return ports;
}

export function parseSmbVlans(text: string): {
  vlans: VlanInfoDTO[];
  portVlan: Map<string, number>;
} {
  const vlans: VlanInfoDTO[] = [];
  const portVlan = new Map<string, number>();
  let currentVlan: number | null = null;

  for (const rawLine of text.split('\n')) {
    const m = /^\s*(\d{1,4})\s+(\S+)\s+(.*)$/.exec(rawLine);
    if (m && !rawLine.trim().startsWith('-')) {
      const id = Number(m[1]!);
      if (id >= 1 && id <= 4094 && !(id >= 1002 && id <= 1005)) {
        currentVlan = id;
        vlans.push({ id, name: m[2]! });
        for (const p of expandSmbPortRanges(m[3] ?? '')) {
          portVlan.set(p, id);
        }
        continue;
      }
    }
    if (currentVlan !== null && /^\s{10,}/.test(rawLine)) {
      for (const p of expandSmbPortRanges(rawLine.trim())) {
        portVlan.set(p, currentVlan);
      }
    }
  }

  return { vlans, portVlan };
}

export function parseIpInterfaceBrief(text: string): InterfaceInfoDTO[] {
  const out: InterfaceInfoDTO[] = [];
  for (const line of text.split('\n')) {
    const m =
      /^(\S+)\s+(\S+)\s+(YES|NO)\s+(\S+)\s+(administratively down|up|down|deleted)\s+(up|down)\s*$/.exec(
        line.trim(),
      );
    if (!m) {
      continue;
    }
    const [, name = '', ip = '', , method = '', status = '', protocol = ''] = m;
    const short = shortenInterfaceName(name);
    const physical = !isVirtualInterface(short);
    const adminUp = status !== 'administratively down';
    const linkUp = status === 'up';
    const { state, stateText } = resolveInterfaceState(adminUp, linkUp);

    out.push({
      name,
      short,
      label: short,
      physical,
      adminUp,
      linkUp,
      state,
      stateText,
      ip: ip === 'unassigned' ? null : ip,
      method,
      protocol,
      description: '',
      vlan: null,
      mediaKind: detectMediaKind(name, short, '', physical),
    });
  }
  return out;
}

export function parseInterfaceDescriptions(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of text.split('\n')) {
    const m = /^(\S+)\s+(admin down|up|down|deleted)\s+(up|down)\s?(.*)$/.exec(line.trimEnd());
    if (m?.[1]) {
      map.set(m[1], (m[4] ?? '').trim());
    }
  }
  return map;
}

export function parseCat1900Interfaces(text: string): InterfaceInfoDTO[] {
  const out: InterfaceInfoDTO[] = [];
  const blocks = ('\n' + text).split(
    /\n(?=[ \t]*(?:Ethernet|FastEthernet|GigabitEthernet)\s*\d+\/\d+\s+is\s)/,
  );
  for (const block of blocks) {
    const m = /^\s*(Ethernet|FastEthernet|GigabitEthernet)\s*(\d+)\/(\d+)\s+is\s+([\w-]+)/.exec(
      block,
    );
    if (!m) {
      continue;
    }
    const typ = m[1]!;
    const slot = m[2]!;
    const num = Number(m[3]!);
    const rawStatus = m[4]!;
    const statusLow = rawStatus.toLowerCase();

    const adminUp = !statusLow.startsWith('disabled') && !statusLow.startsWith('administratively');
    let linkUp = adminUp && !statusLow.includes('suspend') && !statusLow.includes('linkbeat');
    const linkMatch = /Link\s+(?:is\s+)?(up|down)/i.exec(block);
    if (linkMatch?.[1] && adminUp) {
      linkUp = linkMatch[1].toLowerCase() === 'up';
    }

    const hwMatch = /Hardware is ([^\n]+)/.exec(block);
    const hardware = hwMatch?.[1]?.trim() ?? '';
    const descMatch = /(?:Description|Port name)\s*:[ \t]*([^\n]*)/.exec(block);
    const description = descMatch?.[1]?.trim().replace(/^"|"$/g, '') ?? '';
    const stpMatch = /STP State:\s*(\w+)/.exec(block);
    const stp = stpMatch?.[1] ?? '';

    const name = `${typ} ${slot}/${num}`;
    let label: string;
    if (typ === 'GigabitEthernet') {
      label = String(num);
    } else if (typ === 'FastEthernet') {
      label = num === 26 ? 'A' : num === 27 ? 'B' : `F${num}`;
    } else if (num === 25 && hardware.includes('AUI')) {
      label = 'AUI';
    } else {
      label = String(num);
    }

    const { state, stateText } = resolveInterfaceState(adminUp, linkUp);
    const mediaKind = detectMediaKind(name, shortenInterfaceName(name), hardware, true);

    out.push({
      name,
      short: name,
      label,
      physical: true,
      adminUp,
      linkUp,
      state,
      stateText,
      rawStatus,
      stp,
      ip: null,
      description,
      vlan: 1,
      mediaKind,
      hardware,
    });
  }
  return out;
}

export function parseCat1900Ip(text: string): { ip: string; mask: string; gateway: string } {
  const grab = (label: string): string => {
    const m = new RegExp(`${label}\\s*:\\s*(\\S+)`, 'i').exec(text);
    return m?.[1] ?? '';
  };
  return {
    ip: grab('IP address'),
    mask: grab('Subnet mask'),
    gateway: grab('Default gateway'),
  };
}

export function parseCat1900VlanMembership(text: string): Map<string, number> {
  const res = new Map<string, number>();
  const re = /(?<!\S)(\d{1,2}|AUI|A|B)\s+(\d+(?:,\d+)*)\s+(Static|Dynamic)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const port = match[1]!;
    const firstVlan = Number(match[2]!.split(',')[0]);
    if (Number.isInteger(firstVlan)) {
      res.set(port, firstVlan);
    }
  }
  return res;
}

export function parseCat1900Vlans(text: string): VlanInfoDTO[] {
  const vlans: VlanInfoDTO[] = [];
  const re = /^\s*(\d{1,4})\s+(\S+)\s+(Enabled|Suspended|Active|Operational)/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const id = Number(match[1]!);
    if (id >= 1002 && id <= 1005) {
      continue;
    }
    vlans.push({ id, name: match[2]!.replace(/^"|"$/g, '') });
  }
  return vlans;
}

export function parseIosVlanBrief(
  text: string,
): { vlans: VlanInfoDTO[]; portVlan: Map<string, number> } {
  const vlans: VlanInfoDTO[] = [];
  const portVlan = new Map<string, number>();
  let currentVlan: number | null = null;

  for (const line of text.split('\n')) {
    const m = /^(\d{1,4})\s+(\S+)\s+(active|act\/unsup|act\/lshut|suspend\S*|sus\/lshut)\s*(.*)$/.exec(
      line,
    );
    let portsText = '';
    if (m) {
      const id = Number(m[1]!);
      if (id >= 1002 && id <= 1005) {
        currentVlan = null;
        continue;
      }
      currentVlan = id;
      vlans.push({ id, name: m[2]! });
      portsText = m[4] ?? '';
    } else if (currentVlan !== null && /^\s{20,}\S/.test(line)) {
      portsText = line.trim();
    } else {
      continue;
    }

    for (const part of portsText.split(',')) {
      const trimmed = part.trim();
      if (trimmed && currentVlan !== null) {
        portVlan.set(trimmed, currentVlan);
      }
    }
  }

  return { vlans, portVlan };
}

export function parseCiscoPing(text: string): PingResultDTO {
  const rateMatch = /Success rate is (\d+) percent \((\d+)\/(\d+)\)/.exec(text);
  const patMatch = /seconds:\s*\n?([!.UQM?&]+)/.exec(text);
  const rttMatch = /min\/avg\/max = [\d.]+\/([\d.]+)\//.exec(text);
  if (!rateMatch) {
    return {
      ok: false,
      percent: 0,
      received: 0,
      sent: 0,
      pattern: '',
      avgMs: null,
      output: text,
    };
  }
  const percent = Number(rateMatch[1]!);
  return {
    ok: percent > 0,
    percent,
    received: Number(rateMatch[2]!),
    sent: Number(rateMatch[3]!),
    pattern: patMatch?.[1] ?? '',
    avgMs: rttMatch?.[1] ? Number(rttMatch[1]) : null,
    output: text,
  };
}

export function parseCiscoTraceroute(text: string, target: string): {
  hops: TracerouteHopDTO[];
  reached: boolean;
} {
  const hops: TracerouteHopDTO[] = [];
  const re = /^\s*(\d+)\s+(.*)$/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const rest = match[2] ?? '';
    const ipMatch = /(\d+\.\d+\.\d+\.\d+)/.exec(rest);
    const msMatch = /(\d+)\s*msec/.exec(rest);
    hops.push({
      hop: Number(match[1]!),
      ip: ipMatch?.[1] ?? null,
      ms: msMatch?.[1] ? Number(msMatch[1]) : null,
    });
  }
  return {
    hops,
    reached: hops.some((h) => h.ip === target),
  };
}

export function parseCdpNeighbors(text: string): CdpNeighborDTO[] {
  const res: CdpNeighborDTO[] = [];
  const lines = text.split('\n');
  const startIdx = lines.findIndex((line) => line.startsWith('Device ID'));
  if (startIdx < 0) {
    return res;
  }

  let pending: string | null = null;
  for (const line of lines.slice(startIdx + 1)) {
    if (!line.trim() || line.startsWith('Total')) {
      continue;
    }
    const parts = line.trim().split(/\s{2,}/);
    if (parts.length === 1 && !line.startsWith(' ')) {
      pending = parts[0]!;
      continue;
    }
    const combined = pending ? [pending, ...parts] : parts;
    pending = null;
    if (combined.length >= 4) {
      let platform = combined[combined.length - 2]!;
      let remote = combined[combined.length - 1]!;
      // Handle single-space separation between Platform and Port ID (e.g. "SG350-28M gi25")
      const mergedMatch = /^(\S+)\s+((?:gi|fa|te|ge|et|gig|fas|ten|eth|port|po)\S*(?:\s+\d+\/\d+(?:\/\d+)?)?)$/i.exec(
        remote,
      );
      if (mergedMatch?.[1] && mergedMatch[2]) {
        platform = mergedMatch[1];
        remote = mergedMatch[2];
      }
      res.push({
        device: combined[0]!,
        local: combined[1]!,
        platform,
        remote,
      });
    }
  }
  return res;
}

export interface MacTableEntry {
  readonly vlan: number | null;
  readonly mac: string;
  readonly port: string;
  readonly type: string;
}

export interface DhcpBindingEntry {
  readonly ip: string;
  readonly mac: string;
  readonly hostname: string | null;
}

export function normalizeMac(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase().replace(/[^0-9a-f]/g, '');
  if (cleaned.length === 14 && cleaned.startsWith('01')) {
    // Cisco DHCP client-id often prefixes Ethernet MACs with hardware type 01
    const hex = cleaned.slice(2);
    return hex.match(/.{2}/g)?.join(':') ?? null;
  }
  if (cleaned.length !== 12) {
    return null;
  }
  return cleaned.match(/.{2}/g)?.join(':') ?? null;
}

export function parseMacAddressTable(text: string): MacTableEntry[] {
  const out: MacTableEntry[] = [];
  const seen = new Set<string>();

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('-') || line.startsWith('Vlan') || line.startsWith('Flags')) {
      continue;
    }

    // Format 1: Cisco Small Business (SG250/SG350/CBS)
    // e.g. "  1   00:11:22:33:44:55   gi1   dynamic"
    const smb =
      /^(\d{1,4})\s+([0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2})\s+(\S+)\s+(\S+)/i.exec(
        line,
      );
    if (smb) {
      const vlan = Number(smb[1]!);
      const mac = normalizeMac(smb[2]!);
      const port = smb[3]!;
      const type = smb[4]!.toLowerCase();
      if (
        mac &&
        port !== '0' &&
        !/^(self|cpu|drop|router|switch)$/i.test(port) &&
        !/^(self|cpu|drop)$/i.test(type)
      ) {
        const key = `${mac}|${port.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ vlan, mac, port, type });
        }
      }
      continue;
    }

    // Format 2: Cisco IOS Switch (2950/2960/3560)
    // e.g. "  1    0011.2233.4455    DYNAMIC     Fa0/1" or "* 10  aabb.ccdd.eeff  DYNAMIC  Gi0/1"
    const ios =
      /^(?:\*\s*)?(\d{1,4}|All)\s+([0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4})\s+(\S+)\s+(\S+)/i.exec(
        line,
      );
    if (ios) {
      const vlan = ios[1]!.toLowerCase() === 'all' ? null : Number(ios[1]!);
      const mac = normalizeMac(ios[2]!);
      const type = ios[3]!.toLowerCase();
      const port = ios[4]!;
      if (mac && !/^(cpu|drop|router|switch|none)$/i.test(port) && type !== 'static') {
        const key = `${mac}|${port.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ vlan, mac, port, type });
        }
      }
      continue;
    }

    // Format 3: Catalyst 1900 ("show mac-address-table")
    // e.g. "0011.2233.4455   Ethernet 0/1   Dynamic   1" or "00-11-22-33-44-55  Ethernet 0/1  Dynamic"
    const cat =
      /^([0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}|(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2})\s+((?:Ethernet|FastEthernet|GigabitEthernet)\s*\d+\/\d+|AUI|A|B)\s+(\S+)(?:\s+(\d{1,4}))?/i.exec(
        line,
      );
    if (cat) {
      const mac = normalizeMac(cat[1]!);
      const port = cat[2]!.replace(/\s+/g, ' ').trim();
      const type = cat[3]!.toLowerCase();
      const vlan = cat[4] ? Number(cat[4]) : null;
      if (mac && type !== 'permanent' && type !== 'self') {
        const key = `${mac}|${port.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ vlan, mac, port, type });
        }
      }
    }
  }

  return out;
}

export interface ArpEntry {
  readonly ip: string;
  readonly mac: string;
  readonly iface: string | null;
  readonly isSelf: boolean;
  readonly ageMin: number | null;
}

export function parseCiscoArpEntries(text: string): ArpEntry[] {
  const out: ArpEntry[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    // IOS: "Internet  192.168.1.10   2   aabb.ccdd.eeff  ARPA   GigabitEthernet0/0"
    // Own interface has Age "-"
    const ios =
      /^Internet\s+(\d+\.\d+\.\d+\.\d+)\s+(\S+)\s+([0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4})\s+ARPA(?:\s+(\S+))?/i.exec(
        line,
      );
    if (ios) {
      const mac = normalizeMac(ios[3]!);
      if (mac) {
        const ageRaw = ios[2]!;
        const ageNum = /^\d+$/.test(ageRaw) ? Number(ageRaw) : null;
        out.push({
          ip: ios[1]!,
          mac,
          iface: ios[4] ?? null,
          isSelf: ageRaw === '-',
          ageMin: ageNum,
        });
      }
      continue;
    }

    // Cisco SMB ("show arp"): "vlan 1   gi1   192.168.1.10   aa:bb:cc:dd:ee:ff   dynamic"
    const smb =
      /^(?:vlan\s+\d+\s+)?((?:gi|fa|te|ge)\d+(?:\/\d+)*)?\s*(\d+\.\d+\.\d+\.\d+)\s+([0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2})(?:\s+(\S+))?/i.exec(
        line,
      );
    if (smb) {
      const mac = normalizeMac(smb[3]!);
      if (mac) {
        out.push({
          ip: smb[2]!,
          mac,
          iface: smb[1] ?? null,
          isSelf: (smb[4] ?? '').toLowerCase() === 'static' && !smb[1],
          ageMin: null,
        });
      }
    }
  }
  return out;
}

export function parseCiscoArpTable(text: string): Map<string, string> {
  const macToIp = new Map<string, string>();
  for (const entry of parseCiscoArpEntries(text)) {
    macToIp.set(entry.mac, entry.ip);
  }
  return macToIp;
}

export function parseCiscoDhcpBindings(text: string): DhcpBindingEntry[] {
  const out: DhcpBindingEntry[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('IP') || line.startsWith('Bindings')) continue;
    // IOS: "192.168.1.10   01aa.bbcc.ddee.ff   Dec 17 2026 10:00 AM   Automatic  [hostname]"
    // or  "192.168.1.10   aabb.ccdd.eeff      Infinite               Manual"
    const m =
      /^(\d+\.\d+\.\d+\.\d+)\s+([0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}(?:\.[0-9a-f]{2})?|(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2})\s+(.*)$/i.exec(
        line,
      );
    if (!m) continue;
    const ip = m[1]!;
    const mac = normalizeMac(m[2]!);
    if (!mac) continue;
    const rest = m[3] ?? '';
    const hostMatch = /(?:\bAutomatic|\bManual|\bActive)\s+([A-Za-z0-9._-]{2,63})\s*$/i.exec(rest);
    out.push({ ip, mac, hostname: hostMatch?.[1] ?? null });
  }
  return out;
}

export function parseCiscoDhcpBindingsDetailed(text: string): DhcpLeaseDTO[] {
  const out: DhcpLeaseDTO[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('IP') || line.startsWith('Bindings')) continue;
    const m =
      /^(\d+\.\d+\.\d+\.\d+)\s+([0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}(?:\.[0-9a-f]{2})?|(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2})\s+(.*)$/i.exec(
        line,
      );
    if (!m) continue;
    const ip = m[1]!;
    const mac = normalizeMac(m[2]!);
    if (!mac) continue;
    const rest = m[3] ?? '';
    const typeMatch = /\b(Automatic|Manual|Active)\b/i.exec(rest);
    const type = typeMatch?.[1] ?? 'Automatic';
    const expiration = typeMatch
      ? rest.slice(0, typeMatch.index).trim() || 'Actif'
      : rest.trim() || 'Actif';
    const afterType = typeMatch ? rest.slice(typeMatch.index + typeMatch[0].length).trim() : '';
    const hostMatch = /^([A-Za-z0-9._-]{2,63})/.exec(afterType);
    out.push({
      ip,
      mac,
      hostname: hostMatch?.[1] ?? null,
      expiration,
      type,
    });
  }
  return out;
}

export function parseCiscoDhcpPools(runningConfig: string): DhcpPoolDTO[] {
  const excluded: Array<{ from: string; to: string }> = [];
  const pools: DhcpPoolDTO[] = [];
  let current: {
    name: string;
    network: string;
    mask: string;
    gateway: string | null;
    dns: string[];
  } | null = null;

  for (const rawLine of runningConfig.split('\n')) {
    const line = rawLine.trim();
    const exc = /^ip dhcp excluded-address\s+(\d+\.\d+\.\d+\.\d+)(?:\s+(\d+\.\d+\.\d+\.\d+))?/i.exec(
      line,
    );
    if (exc) {
      excluded.push({ from: exc[1]!, to: exc[2] ?? exc[1]! });
      continue;
    }

    const poolStart = /^ip dhcp pool\s+(\S+)/i.exec(line);
    if (poolStart) {
      if (current && current.network) {
        pools.push({ ...current, excludedRanges: [] });
      }
      current = { name: poolStart[1]!, network: '', mask: '255.255.255.0', gateway: null, dns: [] };
      continue;
    }

    if (current) {
      if (line === '!' || (!rawLine.startsWith(' ') && !rawLine.startsWith('\t') && line.length > 0)) {
        if (current.network) {
          pools.push({ ...current, excludedRanges: [] });
        }
        current = null;
        continue;
      }
      const net = /^network\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+\.\d+\.\d+\.\d+)/i.exec(line);
      if (net) {
        current.network = net[1]!;
        current.mask = net[2]!;
      }
      const gw = /^default-router\s+(\d+\.\d+\.\d+\.\d+)/i.exec(line);
      if (gw) {
        current.gateway = gw[1]!;
      }
      const dns = /^dns-server\s+(.+)$/i.exec(line);
      if (dns) {
        current.dns = dns[1]!.trim().split(/\s+/).filter((s) => /^\d+\.\d+\.\d+\.\d+$/.test(s));
      }
    }
  }
  if (current && current.network) {
    pools.push({ ...current, excludedRanges: [] });
  }

  for (const pool of pools) {
    const prefix = pool.network.split('.').slice(0, 3).join('.');
    pool.excludedRanges = excluded.filter((r) => r.from.startsWith(`${prefix}.`));
  }

  return pools;
}

function normalizeWatts(rawValue: number, unitHint = ''): number {
  if (!Number.isFinite(rawValue)) return 0;
  if (/mw/i.test(unitHint) || rawValue > 2000) {
    return Math.round((rawValue / 1000) * 10) / 10;
  }
  return Math.round(rawValue * 10) / 10;
}

export function parsePowerInline(text: string): DevicePoeSummaryDTO {
  if (!text.trim() || /%(?:\s*Unrecognized|\s*Invalid|Wrong number)/i.test(text)) {
    return { supported: false, totalWatts: 0, usedWatts: 0, remainingWatts: 0, ports: [] };
  }

  const ports: PortPoeDTO[] = [];
  let totalWatts = 0;
  let usedWatts = 0;
  let remainingWatts = 0;

  // IOS summary row: "1     370.0     15.4     354.6"
  const iosSummary = /^\s*\d+\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*$/m.exec(text);
  if (iosSummary) {
    totalWatts = Number(iosSummary[1]!);
    usedWatts = Number(iosSummary[2]!);
    remainingWatts = Number(iosSummary[3]!);
  }

  // Cisco SMB summary lines (e.g. "Nominal Power: 382 W", "Power limit: 382 W", "Consumed Power: 12.4 W" or mW)
  const nomMatch = /(?:Nominal|Max|Total|Available)\s+Power\s*[:=]\s*(\d+(?:\.\d+)?)\s*(m?W)?/i.exec(text);
  if (nomMatch && totalWatts === 0) {
    totalWatts = normalizeWatts(Number(nomMatch[1]!), nomMatch[2] ?? '');
  }
  const consMatch = /(?:Consumed|Used)\s+Power\s*[:=]\s*(\d+(?:\.\d+)?)\s*(m?W)?/i.exec(text);
  if (consMatch && usedWatts === 0) {
    usedWatts = normalizeWatts(Number(consMatch[1]!), consMatch[2] ?? '');
  }

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('-') || /^Interface|^Port|^Module/i.test(line)) continue;

    // Match e.g.:
    // gi1   Auto   On    4.200   30.000   2
    // gi1   auto   on    4.2     Class 2  ...
    // Fa0/1 auto   on    15.4    IP Phone 3   15.4
    // gi2   never  off   0.0     n/a      0.0
    const m =
      /^((?:gi|fa|te|ge|Gi|Fa|Te)\d+(?:\/\d+)*)\s+(auto|never|static|off|on|enabled|disabled)\s+(on|off|searching|fault|deny|delivering|disabled)\s+(\d+(?:\.\d+)?)(.*)$/i.exec(
        line,
      );
    if (!m) continue;

    const port = m[1]!;
    const admin = m[2]!.toLowerCase();
    const status = m[3]!.toLowerCase();
    const powerWatts = normalizeWatts(Number(m[4]!));
    const tail = m[5]?.trim() ?? '';

    const nums = Array.from(tail.matchAll(/\b(\d+(?:\.\d+)?)\b/g)).map((x) => Number(x[1]!));
    const maxCandidate = nums.find((n) => n >= 4 && (n <= 90 || n >= 4000));
    const maxWatts = maxCandidate !== undefined ? normalizeWatts(maxCandidate) : null;
    const classMatch = /\b(?:class\s*)?([0-4])\b/i.exec(tail);
    const deviceClass = classMatch?.[1] ? `Classe ${classMatch[1]}` : '';

    ports.push({
      port,
      admin,
      status,
      powerWatts,
      maxWatts,
      deviceClass,
    });
  }

  if (ports.length === 0 && totalWatts === 0) {
    return { supported: false, totalWatts: 0, usedWatts: 0, remainingWatts: 0, ports: [] };
  }

  if (usedWatts === 0) {
    usedWatts = Math.round(ports.reduce((acc, p) => acc + p.powerWatts, 0) * 10) / 10;
  }
  if (totalWatts === 0 && ports.length > 0) {
    totalWatts = 382; // Standard SG350-28MP fallback if summary header omitted
  }
  if (remainingWatts === 0 && totalWatts > 0) {
    remainingWatts = Math.max(0, Math.round((totalWatts - usedWatts) * 10) / 10);
  }

  return {
    supported: true,
    totalWatts,
    usedWatts,
    remainingWatts,
    ports,
  };
}

export function parseLldpNeighbors(text: string): CdpNeighborDTO[] {
  const res: CdpNeighborDTO[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('-') || /^Port\s+/i.test(line) || /^System\s+/i.test(line)) {
      continue;
    }
    // Cisco SMB: "gi25   00:11:22:33:44:55   Gi0/0   Routeur-1921   R   120"
    const m = /^((?:gi|fa|te|ge)\d+(?:\/\d+)*)\s+(\S+)\s+(\S+)\s+(\S+)/i.exec(line);
    if (m) {
      const local = m[1]!;
      const devId = m[2]!;
      const remote = m[3]!;
      const sysName = m[4]!;
      const device = sysName && sysName !== '--' ? sysName : devId;
      res.push({
        device,
        local,
        platform: 'LLDP',
        remote,
      });
    }
  }
  return res;
}

export async function fetchDeviceOverview(
  session: CiscoSession,
  deviceId: string,
  kind: DeviceKind,
): Promise<DeviceOverviewDTO> {
  await session.ensureEnable();
  const verRaw = await session.run('show version', 20000);
  const ver = parseVersion(verRaw, kind);
  const hostname = session.hostname || '(sans nom)';

  let interfaces: InterfaceInfoDTO[] = [];
  let vlans: VlanInfoDTO[] = [];
  let mgmtIp: string | null = null;
  let mgmtMask: string | undefined;
  let gateway: string | undefined;

  const isDetectedSmb =
    kind === 'cisco_smb' || (kind !== 'ios_router' && /Active-image:/i.test(verRaw));

  if (isDetectedSmb) {
    if (kind !== 'cisco_smb') {
      try {
        await session.run('terminal datadump', 8000);
      } catch {
        // optional
      }
    }
    try {
      const sysInfo = parseSmbSystem(await session.run('show system', 20000));
      if (sysInfo.model) ver.model = sysInfo.model;
      if (sysInfo.uptime) ver.uptime = sysInfo.uptime;
    } catch {
      // optional
    }

    let adminMap = new Map<string, boolean>();
    try {
      adminMap = parseSmbInterfacesConfig(
        await session.run('show interfaces configuration', 30000),
      );
    } catch {
      // optional
    }

    interfaces = parseSmbInterfacesStatus(
      await session.run('show interfaces status', 30000),
      adminMap,
    );

    try {
      const descMap = parseSmbInterfacesDescription(
        await session.run('show interfaces description', 30000),
      );
      for (const iface of interfaces) {
        const desc = descMap.get(iface.name.toLowerCase());
        if (desc) iface.description = desc;
      }
    } catch {
      // optional
    }

    try {
      mgmtIp = parseSmbIpInterface(await session.run('show ip interface', 20000));
    } catch {
      // optional
    }

    try {
      const parsedVlan = parseSmbVlans(await session.run('show vlan', 25000));
      vlans = parsedVlan.vlans;
      for (const iface of interfaces) {
        const vid = parsedVlan.portVlan.get(iface.name.toLowerCase());
        if (vid !== undefined) iface.vlan = vid;
      }
    } catch {
      vlans = [];
    }
  } else if (kind === 'cat1900') {
    interfaces = parseCat1900Interfaces(await session.run('show interface', 60000));
    const ipInfo = parseCat1900Ip(await session.run('show ip', 20000));
    mgmtIp = ipInfo.ip || null;
    mgmtMask = ipInfo.mask || undefined;
    gateway = ipInfo.gateway || undefined;
    try {
      const membership = parseCat1900VlanMembership(
        await session.run('show vlan-membership', 20000),
      );
      for (const iface of interfaces) {
        const assigned = membership.get(iface.label);
        if (assigned !== undefined) {
          iface.vlan = assigned;
        }
      }
      vlans = parseCat1900Vlans(await session.run('show vlan', 20000));
    } catch {
      vlans = [];
    }
  } else {
    interfaces = parseIpInterfaceBrief(await session.run('show ip interface brief', 30000));
    if (interfaces.length === 0 && kind === 'ios_switch') {
      interfaces = parseSmbInterfacesStatus(await session.run('show interfaces status', 30000));
    }
    try {
      const descMap = parseInterfaceDescriptions(
        await session.run('show interfaces description', 30000),
      );
      for (const iface of interfaces) {
        const desc = descMap.get(iface.short);
        if (desc !== undefined) {
          iface.description = desc;
        }
      }
    } catch {
      // Optional descriptions
    }

    if (kind === 'ios_switch') {
      try {
        const parsedVlan = parseIosVlanBrief(await session.run('show vlan brief', 30000));
        vlans = parsedVlan.vlans;
        for (const iface of interfaces) {
          if (iface.physical) {
            iface.vlan = parsedVlan.portVlan.get(iface.short) ?? 1;
          }
        }
      } catch {
        vlans = [];
      }
      const vl1 = interfaces.find((i) => i.short === 'Vl1');
      mgmtIp = vl1?.ip ?? null;
    }
  }

  const physical = interfaces.filter((i) => i.physical);
  const summary = {
    up: physical.filter((i) => i.state === 'up').length,
    down: physical.filter((i) => i.state === 'down').length,
    disabled: physical.filter((i) => i.state === 'disabled').length,
    total: physical.length,
  };

  return {
    deviceId,
    hostname,
    kind,
    model: ver.model,
    version: ver.version,
    uptime: ver.uptime,
    mgmtIp,
    mgmtMask,
    gateway,
    vlans,
    interfaces,
    summary,
    fetchedAt: new Date().toLocaleTimeString('fr-FR', { hour12: false }),
  };
}
