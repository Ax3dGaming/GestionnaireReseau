import {
  shortenInterfaceName,
  type ChassisLayout,
  type DeviceKind,
} from '@gr/shared';
import { TransportError } from '../../domain/errors.js';
import type { DeviceTransport } from '../../domain/ports.js';

interface SimIface {
  name: string;
  ip: string | null;
  mask: string | null;
  admin: boolean;
  link: boolean;
  desc: string;
  vlan: number;
  method: string;
  label: string;
  hw: string;
  extra: string[];
}

function matchCommand(line: string, pattern: string): string[] | null {
  const toks = line.trim().split(/\s+/).filter(Boolean);
  const pats = pattern.split(/\s+/);
  const args: string[] = [];
  let i = 0;

  for (const pat of pats) {
    if (pat === '**') {
      if (i >= toks.length) {
        return null;
      }
      args.push(toks.slice(i).join(' '));
      return args;
    }
    if (i >= toks.length) {
      return null;
    }
    const tok = toks[i]!;
    if (pat === '*') {
      args.push(tok);
    } else if (!pat.toLowerCase().startsWith(tok.toLowerCase())) {
      return null;
    }
    i += 1;
  }

  return i === toks.length ? args : null;
}

class SimDevice {
  readonly kind: DeviceKind;
  readonly chassisLayout: ChassisLayout;
  hostname: string;
  unsaved = false;
  extra: string[] = [];
  routes: string[] = [];
  gateway: string | null = null;
  mgmtIp = '192.168.1.2';
  mgmtMask = '255.255.255.0';
  vlans = new Map<number, string>([[1, 'default']]);
  ifaces: SimIface[] = [];
  bootMs = Date.now() - (3 * 86400 + 5 * 3600 + 17 * 60) * 1000;

  constructor(kind: DeviceKind, chassisLayout: ChassisLayout) {
    this.kind = kind;
    this.chassisLayout = chassisLayout;

    if (kind === 'ios_router') {
      this.hostname = 'Routeur-1921';
      this.ifaces = [
        {
          name: 'Embedded-Service-Engine0/0',
          ip: null,
          mask: null,
          admin: false,
          link: false,
          desc: '',
          vlan: 1,
          method: 'unset',
          label: 'Em0/0',
          hw: 'Internal',
          extra: [],
        },
        {
          name: 'GigabitEthernet0/0',
          ip: '192.168.1.1',
          mask: '255.255.255.0',
          admin: true,
          link: true,
          desc: 'Reseau local',
          vlan: 1,
          method: 'manual',
          label: 'Gi0/0',
          hw: '1000Base-T',
          extra: [' ip nat inside'],
        },
        {
          name: 'GigabitEthernet0/1',
          ip: '203.0.113.25',
          mask: '255.255.255.0',
          admin: true,
          link: true,
          desc: 'Box Internet',
          vlan: 1,
          method: 'DHCP',
          label: 'Gi0/1',
          hw: '1000Base-T',
          extra: [' ip nat outside'],
        },
      ];
      this.extra = [
        'ip dhcp excluded-address 192.168.1.1 192.168.1.20',
        'ip dhcp pool LAN',
        ' network 192.168.1.0 255.255.255.0',
        ' default-router 192.168.1.1',
        ' dns-server 8.8.8.8',
        'ip nat inside source list 1 interface GigabitEthernet0/1 overload',
        'access-list 1 permit 192.168.1.0 0.0.0.255',
      ];
    } else if (kind === 'cat1900') {
      this.hostname = 'Switch-1900';
      this.gateway = '192.168.1.1';
      this.vlans.set(10, 'Bureaux');
      for (let n = 1; n <= 24; n += 1) {
        this.ifaces.push({
          name: `Ethernet 0/${n}`,
          ip: null,
          mask: null,
          admin: n !== 12,
          link: [1, 2, 5, 9, 13, 14].includes(n),
          desc: n === 1 ? 'PC-Principal' : n === 2 ? 'Imprimante' : '',
          vlan: n === 5 ? 10 : 1,
          method: 'unset',
          label: String(n),
          hw: 'Built-in 10Base-T',
          extra: [],
        });
      }
      if (chassisLayout === 'cat1900_classic') {
        this.ifaces.push(
          {
            name: 'Ethernet 0/25',
            ip: null,
            mask: null,
            admin: true,
            link: false,
            desc: '',
            vlan: 1,
            method: 'unset',
            label: 'AUI',
            hw: 'Built-in AUI',
            extra: [],
          },
          {
            name: 'FastEthernet 0/26',
            ip: null,
            mask: null,
            admin: true,
            link: true,
            desc: 'Vers Routeur 1921',
            vlan: 1,
            method: 'unset',
            label: 'A',
            hw: 'Built-in 100Base-TX',
            extra: [],
          },
          {
            name: 'FastEthernet 0/27',
            ip: null,
            mask: null,
            admin: true,
            link: false,
            desc: '',
            vlan: 1,
            method: 'unset',
            label: 'B',
            hw: 'Built-in 100Base-TX',
            extra: [],
          },
        );
      } else {
        // User's exact 28-port switch layout: 1-12 top, 13-24 bottom, 25 top & 26 bottom Gigabit, 27 & 28 SFP
        this.ifaces.push(
          {
            name: 'GigabitEthernet 0/25',
            ip: null,
            mask: null,
            admin: true,
            link: true,
            desc: 'Uplink Routeur 1921',
            vlan: 1,
            method: 'unset',
            label: '25',
            hw: 'Built-in 1000Base-T',
            extra: [],
          },
          {
            name: 'GigabitEthernet 0/26',
            ip: null,
            mask: null,
            admin: true,
            link: false,
            desc: 'Uplink Serveur',
            vlan: 1,
            method: 'unset',
            label: '26',
            hw: 'Built-in 1000Base-T',
            extra: [],
          },
          {
            name: 'GigabitEthernet 0/27',
            ip: null,
            mask: null,
            admin: true,
            link: false,
            desc: 'Fibre SFP 1',
            vlan: 1,
            method: 'unset',
            label: '27',
            hw: 'Built-in SFP 1000Base-SX',
            extra: [],
          },
          {
            name: 'GigabitEthernet 0/28',
            ip: null,
            mask: null,
            admin: true,
            link: false,
            desc: 'Fibre SFP 2',
            vlan: 1,
            method: 'unset',
            label: '28',
            hw: 'Built-in SFP 1000Base-SX',
            extra: [],
          },
        );
      }
    } else {
      this.hostname = 'Switch-IOS';
      this.gateway = '192.168.1.1';
      this.vlans.set(10, 'Bureaux');
      for (let n = 1; n <= 24; n += 1) {
        this.ifaces.push({
          name: `FastEthernet0/${n}`,
          ip: null,
          mask: null,
          admin: n !== 12,
          link: [1, 3, 4, 10, 14].includes(n),
          desc: n === 1 ? 'PC-Admin' : '',
          vlan: n === 4 ? 10 : 1,
          method: 'unset',
          label: String(n),
          hw: '100Base-TX',
          extra: [],
        });
      }
      this.ifaces.push(
        {
          name: 'GigabitEthernet0/25',
          ip: null,
          mask: null,
          admin: true,
          link: true,
          desc: 'Uplink Routeur',
          vlan: 1,
          method: 'unset',
          label: '25',
          hw: '1000Base-T',
          extra: [],
        },
        {
          name: 'GigabitEthernet0/26',
          ip: null,
          mask: null,
          admin: true,
          link: false,
          desc: '',
          vlan: 1,
          method: 'unset',
          label: '26',
          hw: '1000Base-T',
          extra: [],
        },
        {
          name: 'GigabitEthernet0/27',
          ip: null,
          mask: null,
          admin: true,
          link: false,
          desc: 'SFP 1',
          vlan: 1,
          method: 'unset',
          label: '27',
          hw: 'SFP 1000Base-SX',
          extra: [],
        },
        {
          name: 'GigabitEthernet0/28',
          ip: null,
          mask: null,
          admin: true,
          link: false,
          desc: 'SFP 2',
          vlan: 1,
          method: 'unset',
          label: '28',
          hw: 'SFP 1000Base-SX',
          extra: [],
        },
        {
          name: 'Vlan1',
          ip: this.mgmtIp,
          mask: this.mgmtMask,
          admin: true,
          link: true,
          desc: 'Management',
          vlan: 1,
          method: 'manual',
          label: 'Vl1',
          hw: 'Virtual',
          extra: [],
        },
      );
    }
  }

  ips(): Set<string> {
    const out = new Set<string>();
    if (this.kind !== 'ios_router' && this.mgmtIp) {
      out.add(this.mgmtIp);
    }
    for (const iface of this.ifaces) {
      if (iface.ip && iface.admin) {
        out.add(iface.ip);
      }
    }
    return out;
  }

  findInterface(query: string): SimIface | undefined {
    const norm = query.replace(/\s+/g, '').toLowerCase();
    return this.ifaces.find((iface) => {
      const full = iface.name.replace(/\s+/g, '').toLowerCase();
      const short = shortenInterfaceName(iface.name).replace(/\s+/g, '').toLowerCase();
      const smb = `gi${iface.label}`.toLowerCase();
      return full === norm || short === norm || smb === norm;
    });
  }

  formatUptime(): string {
    const secs = Math.max(60, Math.floor((Date.now() - this.bootMs) / 1000));
    const days = Math.floor(secs / 86400);
    const hours = Math.floor((secs % 86400) / 3600);
    const mins = Math.floor((secs % 3600) / 60);
    if (this.kind === 'cat1900') {
      return `${days}day(s)${hours}hour(s)${mins}minute(s)12second(s)`;
    }
    return `${days} days, ${hours} hours, ${mins} minutes`;
  }

  renderVersion(): string {
    if (this.kind === 'cat1900') {
      return [
        'Cisco Catalyst 1900/2820 Enterprise Edition Software',
        'Version V9.00.07',
        'Copyright (c) Cisco Systems, Inc.  1993-2000',
        `Catalyst 1900 uptime is ${this.formatUptime()}`,
        'Hardware: 24 10Base-T + 2 Gigabit + 2 SFP (simule)',
      ].join('\n');
    }
    if (this.kind === 'ios_switch') {
      return [
        'Cisco IOS Software, C2960 Software (C2960-LANBASEK9-M), Version 15.0(2)SE11, RELEASE SOFTWARE (fc3)',
        `${this.hostname} uptime is ${this.formatUptime()}`,
        'cisco WS-C2960-24TT-L (PowerPC405) processor (revision B0) with 65536K bytes of memory.',
      ].join('\n');
    }
    return [
      'Cisco IOS Software, C1900 Software (C1900-UNIVERSALK9-M), Version 15.1(4)M12a, RELEASE SOFTWARE (fc1)',
      `${this.hostname} uptime is ${this.formatUptime()}`,
      'Cisco CISCO1921/K9 (revision 1.0) with 487424K/36864K bytes of memory.',
      '2 Gigabit Ethernet interfaces',
    ].join('\n');
  }

  renderIpIntBrief(): string {
    const header =
      'Interface                  IP-Address      OK? Method Status                Protocol';
    const rows = this.ifaces.map((i) => {
      const status = !i.admin ? 'administratively down' : i.link ? 'up' : 'down';
      const proto = i.admin && i.link ? 'up' : 'down';
      return `${i.name.padEnd(27)}${(i.ip ?? 'unassigned').padEnd(16)}YES ${i.method.padEnd(7)}${status.padEnd(22)}${proto}`;
    });
    return [header, ...rows].join('\n');
  }

  renderIntDescriptions(): string {
    if (this.kind === 'cisco_smb') {
      const header = 'Port      Description\n--------  --------------------';
      const rows = this.ifaces
        .filter((i) => !i.name.startsWith('Vlan'))
        .map((i) => `${`gi${i.label}`.padEnd(10)}${i.desc}`);
      return [header, ...rows].join('\n');
    }
    const header = 'Interface                      Status         Protocol Description';
    const rows = this.ifaces.map((i) => {
      const sh = shortenInterfaceName(i.name);
      const status = !i.admin ? 'admin down' : i.link ? 'up' : 'down';
      const proto = i.admin && i.link ? 'up' : 'down';
      return `${sh.padEnd(31)}${status.padEnd(15)}${proto.padEnd(9)}${i.desc}`;
    });
    return [header, ...rows].join('\n');
  }

  renderSmbInterfacesStatus(): string {
    const header = [
      'Port     Type         Duplex  Speed Neg      ctrl State       Pressure Mode',
      '-------- ------------ ------  ----- -------- ---- ----------- -------- -------',
    ];
    const rows = this.ifaces
      .filter((i) => !i.name.startsWith('Vlan'))
      .map((i) => {
        const port = `gi${i.label}`.padEnd(9);
        const type = i.hw.includes('SFP')
          ? '1G-Fiber    '
          : i.label === '25' || i.label === '26'
            ? '1G-Combo-C  '
            : '1G-Copper   ';
        const up = i.admin && i.link;
        return up
          ? `${port}${type} Full    1000  Enabled  Off  Up          Disabled Off`
          : `${port}${type}   --      --     --     --  Down           --     --`;
      });
    return [...header, ...rows].join('\n');
  }

  renderSmbInterfacesConfig(): string {
    const header = [
      'Port      Type         Duplex  Speed  Neg      Flow  Admin  Back',
      '--------  -----------  ------  -----  -------  ----  -----  ----',
    ];
    const rows = this.ifaces
      .filter((i) => !i.name.startsWith('Vlan'))
      .map((i) => `${`gi${i.label}`.padEnd(10)}1G-Copper    Full    1000   Enabled  Off   ${i.admin ? 'Up   ' : 'Down '}  Disabled`);
    return [...header, ...rows].join('\n');
  }

  renderCat1900Interfaces(): string {
    return this.ifaces
      .map((i) => {
        const status = !i.admin ? 'Disabled' : i.link ? 'Enabled' : 'Enabled';
        const linkStr = i.admin && i.link ? 'up' : 'down';
        return [
          `${i.name} is ${status}`,
          `  Hardware is ${i.hw}`,
          `  Link is ${linkStr}`,
          i.desc ? `  Description: ${i.desc}` : '  Description: ',
          `  STP State: ${i.admin && i.link ? 'Forwarding' : 'Disabled'}`,
        ].join('\n');
      })
      .join('\n\n');
  }

  renderCat1900Ip(): string {
    return [
      `IP address: ${this.mgmtIp}`,
      `Subnet mask: ${this.mgmtMask}`,
      `Default gateway: ${this.gateway ?? '0.0.0.0'}`,
      'Management VLAN: 1',
    ].join('\n');
  }

  renderCat1900VlanMembership(): string {
    const header = 'Port   VLAN   Membership Type\n----   ----   ---------------';
    const rows = this.ifaces.map(
      (i) => `${i.label.padEnd(7)}${String(i.vlan).padEnd(7)}Static`,
    );
    return [header, ...rows].join('\n');
  }

  renderCat1900Vlans(): string {
    const header = 'VLAN Name                             Status    Ports\n---- -------------------------------- --------- -----';
    const rows = Array.from(this.vlans.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([id, name]) => `${String(id).padEnd(5)}${name.padEnd(33)}Enabled`);
    return [header, ...rows].join('\n');
  }

  renderIosVlanBrief(): string {
    const header =
      'VLAN Name                             Status    Ports\n---- -------------------------------- --------- -------------------------------';
    const rows = Array.from(this.vlans.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([id, name]) => {
        const ports = this.ifaces
          .filter((i) => i.vlan === id && !i.name.startsWith('Vlan'))
          .map((i) => shortenInterfaceName(i.name))
          .join(', ');
        return `${String(id).padEnd(5)}${name.padEnd(33)}active    ${ports}`;
      });
    return [header, ...rows].join('\n');
  }

  renderRunningConfig(): string {
    const lines: string[] = [
      'Building configuration...',
      '',
      'Current configuration : 1240 bytes',
      '!',
      'version 15.1',
      `hostname ${this.hostname || 'Switch'}`,
      '!',
    ];
    if (this.kind === 'cat1900') {
      lines.push(`ip address ${this.mgmtIp} ${this.mgmtMask}`);
      if (this.gateway) {
        lines.push(`ip default-gateway ${this.gateway}`);
      }
      for (const [id, name] of this.vlans.entries()) {
        if (id !== 1) {
          lines.push(`vlan ${id} name ${name}`);
        }
      }
      lines.push('!');
    } else {
      for (const [id, name] of this.vlans.entries()) {
        if (id !== 1) {
          lines.push(`vlan ${id}`, ` name ${name}`, '!');
        }
      }
    }

    for (const line of this.extra) {
      lines.push(line);
    }
    if (this.extra.length > 0) {
      lines.push('!');
    }

    for (const iface of this.ifaces) {
      lines.push(`interface ${iface.name}`);
      if (iface.desc) {
        lines.push(` description ${iface.desc}`);
      }
      if (iface.ip && iface.mask) {
        lines.push(` ip address ${iface.ip} ${iface.mask}`);
      } else if (iface.method === 'DHCP') {
        lines.push(' ip address dhcp');
      }
      if (this.kind === 'cat1900' && iface.vlan !== 1) {
        lines.push(` vlan-membership static ${iface.vlan}`);
      } else if (this.kind === 'ios_switch' && iface.vlan !== 1 && !iface.name.startsWith('Vlan')) {
        lines.push(' switchport mode access', ` switchport access vlan ${iface.vlan}`);
      }
      for (const ex of iface.extra) {
        lines.push(ex);
      }
      if (!iface.admin) {
        lines.push(' shutdown');
      } else if (this.kind !== 'cat1900') {
        lines.push(' no shutdown');
      }
      lines.push('!');
    }

    for (const route of this.routes) {
      lines.push(route);
    }
    if (this.gateway && this.kind === 'ios_switch') {
      lines.push(`ip default-gateway ${this.gateway}`);
    }

    lines.push('line con 0', 'line vty 0 4', ' login', ' transport input telnet ssh', '!', 'end');
    return lines.join('\n');
  }

  renderCdpNeighbors(): string {
    const peer =
      this.kind === 'ios_router'
        ? 'Switch-1900      Gig 0/0          145              S I       WS-C1924  Gig 0/25'
        : 'Routeur-1921     Gig 0/25         152              R S I     CISCO1921 Gig 0/0';
    return [
      'Capability Codes: R - Router, T - Trans Bridge, B - Source Route Bridge',
      '                  S - Switch, H - Host, I - IGMP, r - Repeater',
      '',
      'Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID',
      peer,
      '',
      'Total cdp entries displayed : 1',
    ].join('\n');
  }

  renderMacAddressTable(): string {
    const activeByLabel = new Map<string, SimIface>();
    for (const iface of this.ifaces) {
      if (iface.admin && iface.link) {
        activeByLabel.set(iface.label, iface);
      }
    }

    const pickPort = (candidates: readonly string[]): SimIface | undefined => {
      for (const lbl of candidates) {
        const hit = activeByLabel.get(lbl);
        if (hit) return hit;
      }
      return undefined;
    };

    const demoGroups: ReadonlyArray<{
      candidates: readonly string[];
      macs: readonly string[];
      vlan?: number;
    }> = [
      { candidates: ['1'], macs: ['4c:72:b9:11:22:33'] }, // Dell — axed-pc
      { candidates: ['2', '3'], macs: ['00:80:77:44:55:66'] }, // Brother — Imprimante-Bureau
      {
        candidates: ['5', '4'],
        macs: ['fc:ec:da:77:88:01', 'f0:18:98:77:88:02', '28:6c:07:77:88:03'], // Borne-WiFi + iPhone + Redmi-Note-12
        vlan: 10,
      },
      { candidates: ['9', '10'], macs: ['00:11:32:aa:bb:10'] }, // Synology — NAS-Synology
      { candidates: ['14', '13'], macs: ['44:19:b6:cc:dd:14'] }, // Hikvision — Camera-Entree
      { candidates: ['25', 'A'], macs: ['00:26:0b:00:19:21'] }, // Cisco 1921 uplink
    ];

    const resolvedBindings: Array<{ iface: SimIface; mac: string; vlan: number }> = [];
    for (const grp of demoGroups) {
      const iface = pickPort(grp.candidates);
      if (!iface) continue;
      for (const mac of grp.macs) {
        resolvedBindings.push({ iface, mac, vlan: grp.vlan ?? iface.vlan });
      }
    }

    const rows: string[] = [];
    if (this.kind === 'cisco_smb') {
      rows.push('Flags: I - Internal usage VLAN');
      rows.push('    Vlan          Mac Address         Port       Type');
      rows.push('------------ --------------------- ---------- ----------');
      for (const item of resolvedBindings) {
        rows.push(
          `     ${String(item.vlan).padEnd(6)} ${item.mac.padEnd(21)} gi${item.iface.label.padEnd(8)} dynamic`,
        );
      }
      return rows.join('\n');
    }

    if (this.kind === 'cat1900') {
      rows.push('Address         Dest Interface  Type     VLAN');
      rows.push('---------------------------------------------');
      for (const item of resolvedBindings) {
        const dotted = item.mac.replace(/:/g, '').replace(/(.{4})(.{4})(.{4})/, '$1.$2.$3');
        rows.push(`${dotted}  ${item.iface.name.padEnd(22)} Dynamic  ${item.vlan}`);
      }
      return rows.join('\n');
    }

    rows.push('          Mac Address Table');
    rows.push('-------------------------------------------');
    rows.push('Vlan    Mac Address       Type        Ports');
    rows.push('----    -----------       --------    -----');
    for (const item of resolvedBindings) {
      const dotted = item.mac.replace(/:/g, '').replace(/(.{4})(.{4})(.{4})/, '$1.$2.$3');
      rows.push(
        `${String(item.vlan).padStart(4)}    ${dotted}    DYNAMIC     ${shortenInterfaceName(item.iface.name)}`,
      );
    }
    return rows.join('\n');
  }

  renderArpTable(): string {
    const entries: ReadonlyArray<{ ip: string; mac: string; iface: string }> = [
      { ip: '192.168.1.2', mac: '00:1b:54:00:00:02', iface: 'GigabitEthernet0/0' },
      { ip: '192.168.1.10', mac: '4c:72:b9:11:22:33', iface: 'GigabitEthernet0/0' },
      { ip: '192.168.1.20', mac: '00:80:77:44:55:66', iface: 'GigabitEthernet0/0' },
      { ip: '192.168.1.30', mac: 'fc:ec:da:77:88:01', iface: 'GigabitEthernet0/0' },
      { ip: '192.168.1.31', mac: 'f0:18:98:77:88:02', iface: 'GigabitEthernet0/0' },
      { ip: '192.168.1.32', mac: '28:6c:07:77:88:03', iface: 'GigabitEthernet0/0' },
      { ip: '192.168.1.50', mac: '00:11:32:aa:bb:10', iface: 'GigabitEthernet0/0' },
      { ip: '192.168.1.60', mac: '44:19:b6:cc:dd:14', iface: 'GigabitEthernet0/0' },
    ];
    const header = 'Protocol  Address          Age (min)  Hardware Addr   Type   Interface';
    const rows = entries.map((e) => {
      const dotted = e.mac.replace(/:/g, '').replace(/(.{4})(.{4})(.{4})/, '$1.$2.$3');
      return `Internet  ${e.ip.padEnd(16)} 2          ${dotted}  ARPA   ${e.iface}`;
    });
    return [header, ...rows].join('\n');
  }

  renderDhcpBindings(): string {
    const entries: ReadonlyArray<{ ip: string; mac: string; host: string }> = [
      { ip: '192.168.1.10', mac: '4c:72:b9:11:22:33', host: 'axed-pc' },
      { ip: '192.168.1.20', mac: '00:80:77:44:55:66', host: 'Imprimante-Bureau' },
      { ip: '192.168.1.30', mac: 'fc:ec:da:77:88:01', host: 'Borne-WiFi' },
      { ip: '192.168.1.31', mac: 'f0:18:98:77:88:02', host: 'iPhone' },
      { ip: '192.168.1.32', mac: '28:6c:07:77:88:03', host: 'Redmi-Note-12' },
      { ip: '192.168.1.50', mac: '00:11:32:aa:bb:10', host: 'NAS-Synology' },
      { ip: '192.168.1.60', mac: '44:19:b6:cc:dd:14', host: 'Camera-Entree' },
    ];
    const header = 'IP address       Client-ID/Hardware address     Lease expiration        Type       Hostname';
    const rows = entries.map((e) => {
      const raw = '01' + e.mac.replace(/:/g, '');
      const dotted = `${raw.slice(0, 4)}.${raw.slice(4, 8)}.${raw.slice(8, 12)}.${raw.slice(12, 14)}`;
      return `${e.ip.padEnd(17)}${dotted.padEnd(31)}Dec 17 2026 10:00 AM    Automatic  ${e.host}`;
    });
    return [header, ...rows].join('\n');
  }

  renderPowerInline(): string {
    if (this.kind === 'ios_router' || this.kind === 'cat1900') {
      return "% Invalid input detected at '^' marker.";
    }
    const lines = [
      'Nominal Power: 382 W',
      'Consumed Power: 11.4 W',
      '',
      'Interface   Admin   Oper    Power (W)  Max (W)  Class',
      '---------   -----   ----    ---------  -------  -----',
    ];
    for (const iface of this.ifaces) {
      if (iface.hw === 'Virtual') continue;
      const num = Number(iface.label);
      const poeOn = iface.admin && iface.link && (num === 4 || num === 5 || num === 14);
      const watts = num === 4 || num === 5 ? '6.8' : num === 14 ? '4.6' : '0.0';
      const cls = num === 4 || num === 5 ? '3' : num === 14 ? '2' : '0';
      const portName = this.kind === 'cisco_smb' ? `gi${iface.label}` : shortenInterfaceName(iface.name);
      lines.push(
        `${portName.padEnd(12)}Auto    ${(poeOn ? 'On' : 'Off').padEnd(8)}${watts.padEnd(11)}30.0     ${cls}`,
      );
    }
    return lines.join('\n');
  }
}

const REACHABLE_EXTRA = new Set(['8.8.8.8', '1.1.1.1', '192.168.1.10', '203.0.113.1']);
const simRegistry = new Map<string, SimDevice>();

export function getSimDevice(
  deviceId: string,
  kind: DeviceKind,
  chassisLayout: ChassisLayout,
): SimDevice {
  const existing = simRegistry.get(deviceId);
  if (existing && existing.kind === kind && existing.chassisLayout === chassisLayout) {
    return existing;
  }
  const created = new SimDevice(kind, chassisLayout);
  simRegistry.set(deviceId, created);
  return created;
}

export function resetSimDevices(): void {
  simRegistry.clear();
}

export function getAllSimIps(): Set<string> {
  const ips = new Set<string>(REACHABLE_EXTRA);
  for (const dev of simRegistry.values()) {
    for (const ip of dev.ips()) {
      ips.add(ip);
    }
  }
  ips.add('192.168.1.1');
  ips.add('192.168.1.2');
  return ips;
}

type SimStage = 'menu' | 'user' | 'pass' | 'exec' | 'priv' | 'config' | 'config-if' | 'config-vlan' | 'config-sub' | 'enable-pass';

export class SimulatorTransport implements DeviceTransport {
  readonly kind = 'sim' as const;
  readonly newline = '\n';

  private readonly dev: SimDevice;
  private stage: SimStage;
  private activeIface: SimIface | null = null;
  private activeVlanId: number | null = null;
  private readonly outQueue: string[] = [];
  private closed = false;
  private lineBuf = '';
  private readonly askEnable: boolean;
  private readonly askPassword: boolean;

  constructor(opts: {
    deviceId: string;
    kind: DeviceKind;
    chassisLayout: ChassisLayout;
    askPassword?: boolean;
    askEnable?: boolean;
    askUsername?: boolean;
  }) {
    this.dev = getSimDevice(opts.deviceId, opts.kind, opts.chassisLayout);
    this.askEnable = Boolean(opts.askEnable);
    this.askPassword = Boolean(opts.askPassword);

    if (opts.kind === 'cat1900') {
      this.stage = 'menu';
      this.outQueue.push(
        '\nCatalyst 1900 Management Console\n[M] Menus\n[K] Command Line\n[I] IP Configuration\n\nEnter Selection: ',
      );
    } else if (opts.askUsername) {
      this.stage = 'user';
      this.outQueue.push('\nUser Access Verification\n\nUsername: ');
    } else if (opts.askPassword) {
      this.stage = 'pass';
      this.outQueue.push('\nUser Access Verification\n\nPassword: ');
    } else {
      this.stage = 'exec';
      this.outQueue.push(`\n${this.promptString()}`);
    }
  }

  private promptString(): string {
    const hn = this.dev.hostname || 'Switch';
    switch (this.stage) {
      case 'exec':
        return `${hn}>`;
      case 'priv':
        return `${hn}#`;
      case 'config':
        return `${hn}(config)#`;
      case 'config-if':
        return `${hn}(config-if)#`;
      case 'config-vlan':
        return `${hn}(config-vlan)#`;
      case 'config-sub':
        return `${hn}(config-line)#`;
      default:
        return `${hn}>`;
    }
  }

  async send(text: string): Promise<void> {
    if (this.closed) {
      throw new TransportError('Session simulée fermée.');
    }

    if (this.stage === 'menu') {
      if (text.toUpperCase().includes('K')) {
        this.stage = this.askPassword ? 'pass' : 'exec';
        this.outQueue.push(
          this.stage === 'pass' ? '\nPassword: ' : `\n${this.promptString()}`,
        );
      } else {
        this.outQueue.push('\nEnter Selection: ');
      }
      return;
    }

    this.lineBuf += text;
    if (!this.lineBuf.includes('\n') && !this.lineBuf.includes('\r')) {
      return;
    }

    const rawLines = this.lineBuf.split(/\r?\n/);
    this.lineBuf = rawLines.pop() ?? '';
    for (const raw of rawLines) {
      this.handleLine(raw.trim());
    }
  }

  async read(timeoutMs = 20): Promise<string> {
    if (this.outQueue.length > 0) {
      return this.outQueue.splice(0).join('');
    }
    if (this.closed) {
      throw new TransportError('Session simulée fermée.');
    }
    await new Promise((r) => setTimeout(r, Math.min(timeoutMs, 15)));
    return this.outQueue.splice(0).join('');
  }

  async close(): Promise<void> {
    this.closed = true;
  }

  private handleLine(line: string): void {
    if (this.stage === 'user') {
      this.stage = 'pass';
      this.outQueue.push('Password: ');
      return;
    }
    if (this.stage === 'pass') {
      this.stage = 'exec';
      this.outQueue.push(`\n${this.promptString()}`);
      return;
    }
    if (this.stage === 'enable-pass') {
      this.stage = 'priv';
      this.outQueue.push(`\n${this.promptString()}`);
      return;
    }

    if (!line) {
      this.outQueue.push(`\n${this.promptString()}`);
      return;
    }

    if (this.stage === 'exec') {
      if (matchCommand(line, 'enable')) {
        if (this.askEnable) {
          this.stage = 'enable-pass';
          this.outQueue.push('Password: ');
        } else {
          this.stage = 'priv';
          this.outQueue.push(`\n${this.promptString()}`);
        }
        return;
      }
      if (matchCommand(line, 'show version')) {
        this.outQueue.push(`${line}\n${this.dev.renderVersion()}\n${this.promptString()}`);
        return;
      }
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    if (this.stage === 'priv') {
      this.handlePrivileged(line);
      return;
    }

    this.handleConfig(line);
  }

  private handlePrivileged(line: string): void {
    if (matchCommand(line, 'configure terminal')) {
      this.stage = 'config';
      this.outQueue.push(`${line}\nEnter configuration commands, one per line.\n${this.promptString()}`);
      return;
    }
    if (
      matchCommand(line, 'terminal length *') ||
      matchCommand(line, 'terminal width *') ||
      matchCommand(line, 'terminal datadump')
    ) {
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show version')) {
      this.outQueue.push(`${line}\n${this.dev.renderVersion()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show ip interface brief')) {
      this.outQueue.push(`${line}\n${this.dev.renderIpIntBrief()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show interfaces description')) {
      this.outQueue.push(`${line}\n${this.dev.renderIntDescriptions()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show interfaces status')) {
      this.outQueue.push(`${line}\n${this.dev.renderSmbInterfacesStatus()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show interfaces configuration')) {
      this.outQueue.push(`${line}\n${this.dev.renderSmbInterfacesConfig()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show system')) {
      this.outQueue.push(
        `${line}\nSystem Description: SG350-28MP 28-Port Gigabit PoE Managed Switch\nSystem Up Time (days,hour:min:sec): 01,04:12:00\n${this.promptString()}`,
      );
      return;
    }
    if (matchCommand(line, 'show ip interface')) {
      this.outQueue.push(
        `${line}\nIP Address        I/F       Type     Status\n${this.dev.mgmtIp}/24   vlan 1    Static   Valid\n${this.promptString()}`,
      );
      return;
    }
    if (matchCommand(line, 'show interface')) {
      this.outQueue.push(`${line}\n${this.dev.renderCat1900Interfaces()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show ip')) {
      this.outQueue.push(`${line}\n${this.dev.renderCat1900Ip()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show vlan-membership')) {
      this.outQueue.push(
        `${line}\n${this.dev.renderCat1900VlanMembership()}\n${this.promptString()}`,
      );
      return;
    }
    if (matchCommand(line, 'show vlan brief')) {
      this.outQueue.push(`${line}\n${this.dev.renderIosVlanBrief()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show vlan')) {
      this.outQueue.push(`${line}\n${this.dev.renderCat1900Vlans()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show running-config')) {
      this.outQueue.push(`${line}\n${this.dev.renderRunningConfig()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show cdp neighbors')) {
      this.outQueue.push(`${line}\n${this.dev.renderCdpNeighbors()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show mac address-table') || matchCommand(line, 'show mac-address-table')) {
      this.outQueue.push(`${line}\n${this.dev.renderMacAddressTable()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show ip arp') || matchCommand(line, 'show arp')) {
      this.outQueue.push(`${line}\n${this.dev.renderArpTable()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show ip dhcp binding')) {
      this.outQueue.push(`${line}\n${this.dev.renderDhcpBindings()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'show power inline')) {
      this.outQueue.push(`${line}\n${this.dev.renderPowerInline()}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'clear ip dhcp binding *')) {
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'write memory') || matchCommand(line, 'copy running-config startup-config')) {
      this.dev.unsaved = false;
      this.outQueue.push(`${line}\nBuilding configuration...\n[OK]\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'reload')) {
      this.dev.bootMs = Date.now();
      this.outQueue.push(`${line}\nProceed with reload? [confirm]\nReloading...\n`);
      this.closed = true;
      return;
    }

    const pingArgs = matchCommand(line, 'ping *');
    if (pingArgs) {
      const target = pingArgs[0]!;
      const reachable = getAllSimIps().has(target);
      const out = reachable
        ? `Type escape sequence to abort.\nSending 5, 100-byte ICMP Echos to ${target}, timeout is 2 seconds:\n!!!!!\nSuccess rate is 100 percent (5/5), round-trip min/avg/max = 1/2/4 ms`
        : `Type escape sequence to abort.\nSending 5, 100-byte ICMP Echos to ${target}, timeout is 2 seconds:\n.....\nSuccess rate is 0 percent (0/5)`;
      this.outQueue.push(`${line}\n${out}\n${this.promptString()}`);
      return;
    }

    const traceArgs = matchCommand(line, 'traceroute *');
    if (traceArgs) {
      const target = traceArgs[0]!;
      const reachable = getAllSimIps().has(target);
      const out = reachable
        ? `Type escape sequence to abort.\nTracing the route to ${target}\n  1 192.168.1.1 2 msec 1 msec 1 msec\n  2 ${target} 8 msec 7 msec 8 msec`
        : `Type escape sequence to abort.\nTracing the route to ${target}\n  1 192.168.1.1 2 msec 1 msec 1 msec\n  2 * * *`;
      this.outQueue.push(`${line}\n${out}\n${this.promptString()}`);
      return;
    }

    this.outQueue.push(`${line}\n% Invalid input detected at '^' marker.\n${this.promptString()}`);
  }

  private handleConfig(line: string): void {
    if (matchCommand(line, 'end')) {
      this.stage = 'priv';
      this.activeIface = null;
      this.activeVlanId = null;
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }
    if (matchCommand(line, 'exit')) {
      if (this.stage === 'config') {
        this.stage = 'priv';
      } else {
        this.stage = 'config';
        this.activeIface = null;
        this.activeVlanId = null;
      }
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    let m: string[] | null;

    if ((m = matchCommand(line, 'hostname *'))) {
      this.dev.hostname = m[0]!;
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    if ((m = matchCommand(line, 'interface **'))) {
      const iface = this.dev.findInterface(m[0]!);
      if (!iface) {
        this.outQueue.push(`${line}\n% Invalid interface: ${m[0]}\n${this.promptString()}`);
        return;
      }
      this.activeIface = iface;
      this.stage = 'config-if';
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    if (this.stage === 'config-if' && this.activeIface) {
      if (matchCommand(line, 'no shutdown')) {
        this.activeIface.admin = true;
      } else if (matchCommand(line, 'shutdown')) {
        this.activeIface.admin = false;
      } else if ((m = matchCommand(line, 'description **'))) {
        this.activeIface.desc = m[0]!;
      } else if (matchCommand(line, 'no description')) {
        this.activeIface.desc = '';
      } else if (matchCommand(line, 'ip address dhcp')) {
        this.activeIface.ip = '203.0.113.42';
        this.activeIface.mask = '255.255.255.0';
        this.activeIface.method = 'DHCP';
      } else if ((m = matchCommand(line, 'ip address * *'))) {
        this.activeIface.ip = m[0]!;
        this.activeIface.mask = m[1]!;
        this.activeIface.method = 'manual';
        if (this.activeIface.name === 'Vlan1') {
          this.dev.mgmtIp = m[0]!;
          this.dev.mgmtMask = m[1]!;
        }
      } else if ((m = matchCommand(line, 'vlan-membership static *'))) {
        this.activeIface.vlan = Number(m[0]!);
      } else if ((m = matchCommand(line, 'switchport access vlan *'))) {
        this.activeIface.vlan = Number(m[0]!);
      } else if (matchCommand(line, 'ip nat inside') || matchCommand(line, 'ip nat outside')) {
        if (!this.activeIface.extra.includes(` ${line}`)) {
          this.activeIface.extra.push(` ${line}`);
        }
      }
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    if (this.stage === 'config-vlan' && this.activeVlanId !== null) {
      if ((m = matchCommand(line, 'name *'))) {
        this.dev.vlans.set(this.activeVlanId, m[0]!);
      }
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    if ((m = matchCommand(line, 'vlan * name *'))) {
      this.dev.vlans.set(Number(m[0]!), m[1]!);
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    if ((m = matchCommand(line, 'vlan *'))) {
      const vid = Number(m[0]!);
      if (!this.dev.vlans.has(vid)) {
        this.dev.vlans.set(vid, `VLAN${String(vid).padStart(4, '0')}`);
      }
      this.activeVlanId = vid;
      this.stage = 'config-vlan';
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    if ((m = matchCommand(line, 'no vlan *'))) {
      this.dev.vlans.delete(Number(m[0]!));
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    if ((m = matchCommand(line, 'ip address * *'))) {
      this.dev.mgmtIp = m[0]!;
      this.dev.mgmtMask = m[1]!;
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    if ((m = matchCommand(line, 'ip default-gateway *'))) {
      this.dev.gateway = m[0]!;
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    if ((m = matchCommand(line, 'ip route * * *'))) {
      const route = `ip route ${m[0]} ${m[1]} ${m[2]}`;
      if (!this.dev.routes.includes(route)) {
        this.dev.routes.push(route);
      }
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    if (matchCommand(line, 'line **') || matchCommand(line, 'ip dhcp pool *')) {
      this.stage = 'config-sub';
      this.dev.extra.push(line);
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    // Accept standard IOS global/sub-mode directives cleanly in simulator
    if (
      /^(no ip domain-lookup|service |banner |enable |username |ip domain-name|crypto key|ip ssh|ip dhcp|access-list|ip nat|network |default-router |dns-server |login|password |transport )/i.test(
        line,
      )
    ) {
      if (this.stage === 'config-sub') {
        this.dev.extra.push(` ${line}`);
      } else {
        this.dev.extra.push(line);
      }
      this.outQueue.push(`${line}\n${this.promptString()}`);
      return;
    }

    this.outQueue.push(`${line}\n% Invalid input detected at '^' marker.\n${this.promptString()}`);
  }
}
