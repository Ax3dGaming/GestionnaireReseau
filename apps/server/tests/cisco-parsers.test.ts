import { describe, expect, it } from 'vitest';
import {
  normalizeMac,
  parseCat1900Interfaces,
  parseCat1900VlanMembership,
  parseCat1900Vlans,
  parseCdpNeighbors,
  parseCiscoArpTable,
  parseCiscoDhcpBindings,
  parseCiscoDhcpBindingsDetailed,
  parseCiscoDhcpPools,
  parseCiscoPing,
  parseCiscoTraceroute,
  parseIosVlanBrief,
  parseIpInterfaceBrief,
  parseLldpNeighbors,
  parseMacAddressTable,
  parsePowerInline,
  parseSmbInterfacesStatus,
  parseSmbVlans,
  parseVersion,
} from '../src/infrastructure/cisco/cisco-parsers.js';

describe('Cisco CLI output parsers', () => {
  it('parses Cisco 1921 version and ip interface brief', () => {
    const ver = parseVersion(
      `Cisco IOS Software, C1900 Software (C1900-UNIVERSALK9-M), Version 15.1(4)M12a, RELEASE SOFTWARE\nRouteur uptime is 2 days, 4 hours, 10 minutes\nCisco CISCO1921/K9 (revision 1.0) with 487424K/36864K bytes of memory.`,
      'ios_router',
    );
    expect(ver.model).toBe('CISCO1921/K9');
    expect(ver.version).toBe('15.1(4)M12a');
    expect(ver.uptime).toContain('2 jours');

    const ifs = parseIpInterfaceBrief(
      `Interface                  IP-Address      OK? Method Status                Protocol\n` +
        `GigabitEthernet0/0         192.168.1.1     YES manual up                    up\n` +
        `GigabitEthernet0/1         unassigned      YES unset  administratively down down\n` +
        `Loopback0                  10.0.0.1        YES manual up                    up`,
    );
    expect(ifs).toHaveLength(3);
    expect(ifs[0]?.state).toBe('up');
    expect(ifs[0]?.mediaKind).toBe('gigabit');
    expect(ifs[1]?.state).toBe('disabled');
    expect(ifs[2]?.physical).toBe(false);
  });

  it('parses 28-port switch interfaces including Gigabit 25/26 and SFP 27/28', () => {
    const raw = [
      'Ethernet 0/1 is Enabled',
      '  Hardware is Built-in 10Base-T',
      '  Link is up',
      '  Description: PC-Admin',
      '  STP State: Forwarding',
      '',
      'GigabitEthernet 0/25 is Enabled',
      '  Hardware is Built-in 1000Base-T',
      '  Link is up',
      '  Description: Uplink Routeur',
      '',
      'GigabitEthernet 0/27 is Disabled',
      '  Hardware is Built-in SFP 1000Base-SX',
      '  Link is down',
    ].join('\n');

    const ifs = parseCat1900Interfaces(raw);
    expect(ifs).toHaveLength(3);
    expect(ifs[0]).toMatchObject({ label: '1', state: 'up', mediaKind: 'copper', description: 'PC-Admin' });
    expect(ifs[1]).toMatchObject({ label: '25', state: 'up', mediaKind: 'gigabit' });
    expect(ifs[2]).toMatchObject({ label: '27', state: 'disabled', mediaKind: 'sfp' });
  });

  it('parses Catalyst 1900 and IOS VLAN outputs, ping, traceroute, and CDP', () => {
    const vlans1900 = parseCat1900Vlans('1 default Enabled\n10 Bureaux Enabled\n1002 fddi-default Enabled');
    expect(vlans1900).toEqual([
      { id: 1, name: 'default' },
      { id: 10, name: 'Bureaux' },
    ]);

    const mem = parseCat1900VlanMembership('1   1   Static\n5   10  Static\nA   1   Static');
    expect(mem.get('5')).toBe(10);

    const iosVlans = parseIosVlanBrief(
      '1    default                          active    Fa0/1, Fa0/2\n' +
        '                                                Fa0/3\n' +
        '20   Cameras                          active    Fa0/4',
    );
    expect(iosVlans.vlans).toHaveLength(2);
    expect(iosVlans.portVlan.get('Fa0/3')).toBe(1);
    expect(iosVlans.portVlan.get('Fa0/4')).toBe(20);

    const ping = parseCiscoPing(
      'Sending 5, 100-byte ICMP Echos to 8.8.8.8, timeout is 2 seconds:\n!!!!!\nSuccess rate is 100 percent (5/5), round-trip min/avg/max = 1/3/5 ms',
    );
    expect(ping).toMatchObject({ ok: true, percent: 100, received: 5, sent: 5, avgMs: 3 });

    const trace = parseCiscoTraceroute(
      '  1 192.168.1.1 2 msec 1 msec 1 msec\n  2 8.8.8.8 11 msec 9 msec 10 msec',
      '8.8.8.8',
    );
    expect(trace.reached).toBe(true);
    expect(trace.hops).toHaveLength(2);

    const cdp = parseCdpNeighbors(
      'Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID\n' +
        'Switch-1900      Gig 0/0          145              S I       WS-C1924  Gig 0/25',
    );
    expect(cdp).toHaveLength(1);
    expect(cdp[0]?.device).toBe('Switch-1900');
  });

  it('parses real Cisco Small Business SG250/SG350 (SW1) show version, interfaces status, and vlans', () => {
    const ver = parseVersion(
      `Active-image: flash://system/images/image_tesla_hybrid_2.3.5.63.bin\n  Version: 2.3.5.63\nInactive-image: flash://system/images/image_tesla_Sx250-350_Sx350X-550X_2.3.0.130.bin`,
      'cisco_smb',
    );
    expect(ver.version).toBe('2.3.5.63');
    expect(ver.model).toContain('Sx250-350');

    const statusRaw = [
      'Port     Type         Duplex  Speed Neg      ctrl State       Pressure Mode',
      '-------- ------------ ------  ----- -------- ---- ----------- -------- -------',
      'gi1      1G-Copper    Full    1000  Enabled  Off  Up          Disabled Off',
      'gi2      1G-Copper      --      --     --     --  Down           --     --',
      'gi24     1G-Copper    Full    1000  Enabled  Off  Up          Disabled On',
      'gi25     1G-Combo-C   Full    1000  Enabled  Off  Up          Disabled Off',
      'gi26     1G-Combo-C     --      --     --     --  Down           --     --',
      'gi27     1G-Fiber       --      --     --     --  Down           --     --',
      'gi28     1G-Fiber       --      --     --     --  Down           --     --',
      'Po1         --     --      --      --       --    Not Present',
    ].join('\n');

    const ifs = parseSmbInterfacesStatus(statusRaw);
    expect(ifs).toHaveLength(7);
    expect(ifs[0]).toMatchObject({ name: 'gi1', label: '1', state: 'up', mediaKind: 'gigabit' });
    expect(ifs[1]).toMatchObject({ name: 'gi2', label: '2', state: 'down' });
    expect(ifs[3]).toMatchObject({ name: 'gi25', label: '25', state: 'up', mediaKind: 'gigabit' });
    expect(ifs[5]).toMatchObject({ name: 'gi27', label: '27', state: 'down', mediaKind: 'sfp' });

    const vlans = parseSmbVlans('   1    default     gi1-4,gi25   --   Default');
    expect(vlans.vlans).toEqual([{ id: 1, name: 'default' }]);
    expect(vlans.portVlan.get('gi3')).toBe(1);
    expect(vlans.portVlan.get('gi25')).toBe(1);
  });

  it('parses MAC tables (SMB, IOS, Cat1900), ARP, DHCP bindings, and LLDP neighbors', () => {
    expect(normalizeMac('014c.72b9.1122.33')).toBe('4c:72:b9:11:22:33');
    expect(normalizeMac('AA-BB-CC-DD-EE-FF')).toBe('aa:bb:cc:dd:ee:ff');

    const smbMacs = parseMacAddressTable(
      [
        'Flags: I - Internal usage VLAN',
        '    Vlan          Mac Address         Port       Type',
        '------------ --------------------- ---------- ----------',
        '     1       4c:72:b9:11:22:33        gi1       dynamic',
        '     10      f0:18:98:77:88:02        gi24      dynamic',
        '     1       00:1b:54:00:00:02        0         self',
      ].join('\n'),
    );
    expect(smbMacs).toHaveLength(2);
    expect(smbMacs[0]).toMatchObject({ vlan: 1, mac: '4c:72:b9:11:22:33', port: 'gi1' });

    const iosMacs = parseMacAddressTable(
      '  1    4c72.b911.2233    DYNAMIC     Gi0/1\n* 10   f018.9877.8802    DYNAMIC     Fa0/4\n  1    001b.5400.0001    STATIC      CPU',
    );
    expect(iosMacs).toHaveLength(2);
    expect(iosMacs[1]).toMatchObject({ vlan: 10, mac: 'f0:18:98:77:88:02', port: 'Fa0/4' });

    const arp = parseCiscoArpTable(
      'Internet  192.168.1.10   2   4c72.b911.2233  ARPA   GigabitEthernet0/0\nvlan 1 gi24 192.168.1.31 f0:18:98:77:88:02 dynamic',
    );
    expect(arp.get('4c:72:b9:11:22:33')).toBe('192.168.1.10');
    expect(arp.get('f0:18:98:77:88:02')).toBe('192.168.1.31');

    const dhcp = parseCiscoDhcpBindings(
      '192.168.1.10  014c.72b9.1122.33  Dec 17 2026 10:00 AM  Automatic  axed-pc',
    );
    expect(dhcp).toEqual([{ ip: '192.168.1.10', mac: '4c:72:b9:11:22:33', hostname: 'axed-pc' }]);

    const lldp = parseLldpNeighbors(
      'Port   Device ID          Port ID  System Name   Capabilities  TTL\ngi25   00:26:0b:00:19:21  Gi0/0    Routeur-1921  R             120',
    );
    expect(lldp).toEqual([
      { device: 'Routeur-1921', local: 'gi25', platform: 'LLDP', remote: 'Gi0/0' },
    ]);

    const cdpSingleSpace = parseCdpNeighbors(
      'Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID\n' +
        '008e73230918     Gig 0/1           175              S I   SG350-28M gi25',
    );
    expect(cdpSingleSpace).toEqual([
      { device: '008e73230918', local: 'Gig 0/1', platform: 'SG350-28M', remote: 'gi25' },
    ]);
  });

  it('parses PoE (SMB SG350 and IOS) as well as router DHCP pools and detailed leases', () => {
    const smbPoe = parsePowerInline(
      [
        'Nominal Power: 382 W',
        'Consumed Power: 19.5 W',
        'Interface   Admin    Oper        Power (W)   Class   Device',
        '---------   ------   ---------   ---------   -----   ------',
        'gi1         auto     on          12.4        4       Access-Point',
        'gi2         auto     searching   0.0         0       n/a',
        'gi3         never    off         0.0         0       n/a',
      ].join('\n'),
    );
    expect(smbPoe.supported).toBe(true);
    expect(smbPoe.totalWatts).toBe(382);
    expect(smbPoe.usedWatts).toBe(19.5);
    expect(smbPoe.remainingWatts).toBe(362.5);
    expect(smbPoe.ports).toHaveLength(3);
    expect(smbPoe.ports[0]).toMatchObject({
      port: 'gi1',
      admin: 'auto',
      status: 'on',
      powerWatts: 12.4,
      deviceClass: 'Classe 4',
    });
    expect(smbPoe.ports[2]).toMatchObject({ port: 'gi3', admin: 'never', status: 'off' });

    const iosPoe = parsePowerInline(
      [
        'Module   Available     Used     Remaining',
        '          (Watts)     (Watts)    (Watts)',
        '------   ---------   --------   ---------',
        '1           370.0       15.4       354.6',
        'Interface Admin  Oper       Power   Device              Class Max',
        '                            (Watts)',
        '--------- ------ ---------- ------- ------------------- ----- ----',
        'Gi1/0/1   auto   on         15.4    AIR-CAP2702I        4     30.0',
        'Gi1/0/2   off    off        0.0     n/a                 n/a   30.0',
      ].join('\n'),
    );
    expect(iosPoe.totalWatts).toBe(370);
    expect(iosPoe.usedWatts).toBe(15.4);
    expect(iosPoe.ports[0]).toMatchObject({ port: 'Gi1/0/1', powerWatts: 15.4, status: 'on' });

    const pools = parseCiscoDhcpPools(
      [
        'ip dhcp excluded-address 192.168.10.1 192.168.10.20',
        'ip dhcp excluded-address 192.168.20.1 192.168.20.99',
        'ip dhcp pool SERVEURS',
        ' network 192.168.10.0 255.255.255.0',
        ' default-router 192.168.10.1',
        ' dns-server 8.8.8.8 1.1.1.1',
        'ip dhcp pool POSTES',
        ' network 192.168.20.0 255.255.255.0',
        ' default-router 192.168.20.1',
      ].join('\n'),
    );
    expect(pools).toHaveLength(2);
    expect(pools[0]).toMatchObject({
      name: 'SERVEURS',
      network: '192.168.10.0',
      gateway: '192.168.10.1',
      dns: ['8.8.8.8', '1.1.1.1'],
      excludedRanges: [{ from: '192.168.10.1', to: '192.168.10.20' }],
    });

    const leases = parseCiscoDhcpBindingsDetailed(
      '192.168.10.21  013c.a82a.fffe.9f  Dec 18 2026 11:00 AM  Automatic  truenas',
    );
    expect(leases).toEqual([
      {
        ip: '192.168.10.21',
        mac: '3c:a8:2a:ff:fe:9f',
        expiration: 'Dec 18 2026 11:00 AM',
        type: 'Automatic',
        hostname: 'truenas',
      },
    ]);
  });
});
