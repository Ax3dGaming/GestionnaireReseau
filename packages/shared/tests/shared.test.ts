import { describe, expect, it } from 'vitest';
import {
  INTERNET_TARGET_ID,
  SWITCH_TARGET_ID,
  applySandboxScenario,
  buildCiscoAction,
  computeConfigDiff,
  createDefaultSandboxConfig,
  evaluateSandboxHealth,
  extractRestoreCommands,
  listActionsForKind,
  networkAddressOf,
  shortenInterfaceName,
  simulatePacketFlow,
  subnetToWildcard,
  validateCiscoName,
  validateCiscoPassword,
  validateIpv4,
  validateSubnetMask,
  validateVlanId,
} from '../src/index.js';

describe('network-validation', () => {
  it('validates IPv4 addresses and rejects invalid ones', () => {
    expect(validateIpv4('192.168.1.1', 'IP')).toBe('192.168.1.1');
    expect(() => validateIpv4('192.168.1.256', 'IP')).toThrow();
    expect(() => validateIpv4('192.168.01.1', 'IP')).toThrow();
    expect(() => validateIpv4('abc', 'IP')).toThrow();
  });

  it('validates contiguous subnet masks and computes wildcard & network', () => {
    expect(validateSubnetMask('255.255.255.0', 'Masque')).toBe('255.255.255.0');
    expect(validateSubnetMask('255.255.252.0', 'Masque')).toBe('255.255.252.0');
    expect(() => validateSubnetMask('255.0.255.0', 'Masque')).toThrow();
    expect(subnetToWildcard('255.255.255.0')).toBe('0.0.0.255');
    expect(networkAddressOf('192.168.1.42', '255.255.255.0')).toBe('192.168.1.0');
  });

  it('validates Cisco names, passwords, and VLAN IDs', () => {
    expect(validateCiscoName('Routeur-1921', 'Nom')).toBe('Routeur-1921');
    expect(() => validateCiscoName('1Routeur', 'Nom')).toThrow();
    expect(() => validateCiscoName('Routeur Maison', 'Nom')).toThrow();

    expect(validateCiscoPassword('cisco123', 'MDP', 4, 8)).toBe('cisco123');
    expect(() => validateCiscoPassword('abc', 'MDP', 4, 8)).toThrow();
    expect(() => validateCiscoPassword('tropLong123', 'MDP', 4, 8)).toThrow();
    expect(() => validateCiscoPassword('bad pass', 'MDP', 4, 10)).toThrow();

    expect(validateVlanId(10, 'VLAN', false)).toBe(10);
    expect(() => validateVlanId(1, 'VLAN', false)).toThrow();
    expect(() => validateVlanId(1002, 'VLAN', true)).toThrow();
  });

  it('shortens Cisco interface names accurately', () => {
    expect(shortenInterfaceName('GigabitEthernet0/0')).toBe('Gi0/0');
    expect(shortenInterfaceName('FastEthernet0/26')).toBe('Fa0/26');
    expect(shortenInterfaceName('Ethernet 0/1')).toBe('Et 0/1');
  });
});

describe('cisco-actions', () => {
  it('builds Catalyst 1900 VLAN and password commands respecting 4-8 char rule', () => {
    const vlanAct = buildCiscoAction(
      'cat1900',
      'vlan_create',
      { vlan: 20, name: 'Cameras' },
      { kind: 'cat1900', host: '192.168.1.2', networkMethod: true, interfaces: [] },
    );
    expect(vlanAct.commands.map((c) => c.command)).toEqual(['vlan 20 name Cameras']);

    const pwdAct = buildCiscoAction(
      'cat1900',
      'passwords',
      { line_password: 'user12', enable_secret: 'admin12' },
      { kind: 'cat1900', host: '192.168.1.2', networkMethod: true, interfaces: [] },
    );
    expect(pwdAct.commands.map((c) => c.command)).toEqual([
      'enable password level 1 user12',
      'enable password level 15 admin12',
    ]);
    expect(pwdAct.settingsUpdate).toEqual({ password: 'user12', enablePassword: 'admin12' });
  });

  it('flags potential disconnect when changing the active management interface IP', () => {
    const act = buildCiscoAction(
      'ios_router',
      'interface_ip',
      { interface: 'GigabitEthernet0/0', mode: 'static', ip: '192.168.2.1', mask: '255.255.255.0' },
      {
        kind: 'ios_router',
        host: '192.168.1.1',
        networkMethod: true,
        interfaces: [
          {
            name: 'GigabitEthernet0/0',
            short: 'Gi0/0',
            label: 'Gi0/0',
            physical: true,
            adminUp: true,
            linkUp: true,
            state: 'up',
            stateText: 'Connecté',
            ip: '192.168.1.1',
            description: 'LAN',
            vlan: null,
            mediaKind: 'gigabit',
          },
        ],
      },
    );
    expect(act.mayDisconnect).toBe(true);
    expect(act.settingsUpdate?.host).toBe('192.168.2.1');
    expect(act.warning).toContain('192.168.2.1');
  });

  it('lists actions per device kind without exposing unsupported SSH on Catalyst 1900', () => {
    const catActions = listActionsForKind('cat1900').map((a) => a.id);
    expect(catActions).not.toContain('ssh');
    expect(catActions).toContain('mgmt_ip');
    const routerActions = listActionsForKind('ios_router').map((a) => a.id);
    expect(routerActions).toContain('ssh');
    expect(routerActions).toContain('dhcp');
    expect(routerActions).toContain('nat');
  });

  it('builds 1-click port_profile, port_portfast, and port_poe commands for Cisco SMB and IOS switches', () => {
    const profileSmb = buildCiscoAction(
      'cisco_smb',
      'port_profile',
      { interface: 'gi2', vlan: 10, description: 'TrueNAS', portfast: true },
      { kind: 'cisco_smb', host: '192.168.99.2', networkMethod: true, interfaces: [] },
    );
    expect(profileSmb.commands.map((c) => c.command)).toEqual([
      'interface gi2',
      'description TrueNAS',
      'switchport mode access',
      'switchport access vlan 10',
      'spanning-tree portfast',
      'no shutdown',
      'exit',
    ]);

    const poeCycle = buildCiscoAction(
      'cisco_smb',
      'port_poe',
      { interface: 'gi5', mode: 'cycle' },
      { kind: 'cisco_smb', host: '192.168.99.2', networkMethod: true, interfaces: [] },
    );
    expect(poeCycle.commands.map((c) => c.command)).toEqual([
      'interface gi5',
      'power inline never',
      'power inline auto',
      'exit',
    ]);

    const portfastDisable = buildCiscoAction(
      'ios_switch',
      'port_portfast',
      { interface: 'Fa0/3', enabled: false },
      { kind: 'ios_switch', host: '192.168.1.2', networkMethod: true, interfaces: [] },
    );
    expect(portfastDisable.commands.map((c) => c.command)).toEqual([
      'interface Fa0/3',
      'no spanning-tree portfast',
      'exit',
    ]);
  });
});

describe('config-diff and restore extraction', () => {
  it('computes accurate line diffs', () => {
    const left = 'hostname R1\ninterface Gi0/0\n ip address 192.168.1.1 255.255.255.0\nend';
    const right = 'hostname R1-Prod\ninterface Gi0/0\n description LAN\n ip address 192.168.1.1 255.255.255.0\nend';
    const diff = computeConfigDiff(left, right);
    expect(diff.stats.removed).toBe(1);
    expect(diff.stats.added).toBe(2);
    expect(diff.stats.unchanged).toBe(3);
  });

  it('extracts executable Cisco config commands from a running-config backup', () => {
    const cfg = [
      '! Sauvegarde test',
      'Building configuration...',
      'Current configuration : 400 bytes',
      '!',
      'version 15.1',
      'hostname Routeur-Maison',
      '!',
      'interface GigabitEthernet0/0',
      ' description LAN',
      ' ip address 192.168.1.1 255.255.255.0',
      ' no shutdown',
      '!',
      'ip route 0.0.0.0 0.0.0.0 192.168.0.254',
      'end',
    ].join('\n');

    const extracted = extractRestoreCommands(cfg);
    expect(extracted.commands).toEqual([
      'hostname Routeur-Maison',
      'interface GigabitEthernet0/0',
      'description LAN',
      'ip address 192.168.1.1 255.255.255.0',
      'no shutdown',
      'exit',
      'ip route 0.0.0.0 0.0.0.0 192.168.0.254',
    ]);
    expect(extracted.warnings.length).toBeGreaterThan(0);
  });
});

describe('network sandbox simulator', () => {
  it('simulates healthy L2, inter-VLAN, and Internet flows', () => {
    const base = createDefaultSandboxConfig();
    const health = evaluateSandboxHealth(base);
    expect(health.adminCanReachSwitch).toBe(true);
    expect(health.adminCanReachRouter).toBe(true);
    expect(health.interVlanWorking).toBe(true);
    expect(health.internetWorking).toBe(true);
    expect(health.alerts).toHaveLength(0);

    const sameVlan = simulatePacketFlow(base, 'proxmox', 'truenas');
    expect(sameVlan.ok).toBe(true);
    expect(sameVlan.pathKind).toBe('l2_same_vlan');

    const interVlan = simulatePacketFlow(base, 'admin-pc', 'truenas');
    expect(interVlan.ok).toBe(true);
    expect(interVlan.pathKind).toBe('l3_inter_vlan');

    const internet = simulatePacketFlow(base, 'truenas', INTERNET_TARGET_ID);
    expect(internet.ok).toBe(true);
    expect(internet.pathKind).toBe('wan_internet');
  });

  it('keeps L2 same-VLAN alive while breaking inter-VLAN when trunk is cut', () => {
    const broken = applySandboxScenario(createDefaultSandboxConfig(), 'trunk_cut');
    expect(simulatePacketFlow(broken, 'proxmox', 'truenas').ok).toBe(true);
    expect(simulatePacketFlow(broken, 'admin-pc', 'truenas').ok).toBe(false);
    expect(simulatePacketFlow(broken, 'admin-pc', SWITCH_TARGET_ID).ok).toBe(true);
    expect(simulatePacketFlow(broken, 'truenas', INTERNET_TARGET_ID).ok).toBe(false);
  });

  it('detects wrong VLAN, IP conflict, admin lockout, and NAT/WAN faults', () => {
    const wrongVlan = applySandboxScenario(createDefaultSandboxConfig(), 'wrong_vlan_server');
    const traceVlan = simulatePacketFlow(wrongVlan, 'admin-pc', 'truenas');
    expect(traceVlan.ok).toBe(false);
    expect(traceVlan.summary).toContain('Erreur de VLAN');

    const conflict = applySandboxScenario(createDefaultSandboxConfig(), 'ip_conflict');
    expect(evaluateSandboxHealth(conflict).ipConflicts).toHaveLength(1);
    expect(simulatePacketFlow(conflict, 'admin-pc', 'truenas').ok).toBe(false);

    const lockout = applySandboxScenario(createDefaultSandboxConfig(), 'admin_port_shutdown');
    expect(evaluateSandboxHealth(lockout).adminCanReachSwitch).toBe(false);

    const noNat = applySandboxScenario(createDefaultSandboxConfig(), 'nat_disabled');
    expect(simulatePacketFlow(noNat, 'proxmox', INTERNET_TARGET_ID).ok).toBe(false);
    expect(simulatePacketFlow(noNat, 'admin-pc', 'proxmox').ok).toBe(true);
  });
});
