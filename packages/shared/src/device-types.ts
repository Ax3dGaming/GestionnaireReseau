export type DeviceKind = 'ios_router' | 'cat1900' | 'ios_switch' | 'cisco_smb';
export type DeviceRole = 'router' | 'switch';
export type ConnectionMethod = 'telnet' | 'ssh' | 'serial';
export type ChassisLayout =
  | 'switch_24_2g_2sfp'
  | 'cat1900_classic'
  | 'ios_switch_24'
  | 'cisco_1921'
  | 'generic';

export interface DeviceKindMeta {
  readonly id: DeviceKind;
  readonly label: string;
  readonly role: DeviceRole;
  readonly canSave: boolean;
  readonly supportsSsh: boolean;
  readonly supportsTraceroute: boolean;
  readonly defaultChassis: ChassisLayout;
}

export const DEVICE_KINDS: Record<DeviceKind, DeviceKindMeta> = {
  ios_router: {
    id: 'ios_router',
    label: 'Routeur Cisco IOS (1921, 1941, 2901…)',
    role: 'router',
    canSave: true,
    supportsSsh: true,
    supportsTraceroute: true,
    defaultChassis: 'cisco_1921',
  },
  cat1900: {
    id: 'cat1900',
    label: 'Switch Catalyst 1900 / 2820',
    role: 'switch',
    canSave: false,
    supportsSsh: false,
    supportsTraceroute: false,
    defaultChassis: 'switch_24_2g_2sfp',
  },
  ios_switch: {
    id: 'ios_switch',
    label: 'Switch Cisco IOS (2950, 2960, 3560…)',
    role: 'switch',
    canSave: true,
    supportsSsh: true,
    supportsTraceroute: true,
    defaultChassis: 'switch_24_2g_2sfp',
  },
  cisco_smb: {
    id: 'cisco_smb',
    label: 'Switch Cisco Small Business (SG250, SG350, CBS…)',
    role: 'switch',
    canSave: true,
    supportsSsh: true,
    supportsTraceroute: true,
    defaultChassis: 'switch_24_2g_2sfp',
  },
};

export interface ChassisLayoutMeta {
  readonly id: ChassisLayout;
  readonly label: string;
  readonly description: string;
  readonly role: DeviceRole | 'any';
}

export const CHASSIS_LAYOUTS: Record<ChassisLayout, ChassisLayoutMeta> = {
  switch_24_2g_2sfp: {
    id: 'switch_24_2g_2sfp',
    label: 'Switch 28 ports (1–12 haut, 13–24 bas, 25/26 Gigabit, 27/28 SFP)',
    description:
      'Ports 1 à 12 sur la rangée supérieure, 13 à 24 en bas, 2 ports Gigabit RJ-45 (25 haut / 26 bas) et 2 ports SFP (27 haut / 28 bas).',
    role: 'switch',
  },
  cat1900_classic: {
    id: 'cat1900_classic',
    label: 'Catalyst 1900 classique (1–24 impairs/pairs + A/B + AUI arrière)',
    description:
      '24 ports 10Base-T (impairs en haut, pairs en bas), uplinks 100Base-TX A et B à droite, AUI en face arrière.',
    role: 'switch',
  },
  ios_switch_24: {
    id: 'ios_switch_24',
    label: 'Switch Cisco IOS 24 ports (impairs/pairs + uplinks)',
    description: '24 ports FastEthernet/Gigabit alternés (impairs haut, pairs bas) + uplinks à droite.',
    role: 'switch',
  },
  cisco_1921: {
    id: 'cisco_1921',
    label: 'Routeur Cisco 1921 (face arrière : EHWIC, GE0/0, GE0/1, Console)',
    description:
      'Façade avant avec LEDs SYS/ACT/PoE et face arrière complète avec emplacements EHWIC, ports GE0/0, GE0/1, AUX et Console.',
    role: 'router',
  },
  generic: {
    id: 'generic',
    label: 'Façade générique (liste horizontale des ports)',
    description: 'Affichage adaptatif pour tout autre équipement Cisco.',
    role: 'any',
  },
};

export interface InterfaceAbbreviation {
  readonly full: string;
  readonly short: string;
}

export const INTERFACE_ABBREVIATIONS: readonly InterfaceAbbreviation[] = [
  { full: 'TenGigabitEthernet', short: 'Te' },
  { full: 'GigabitEthernet', short: 'Gi' },
  { full: 'FastEthernet', short: 'Fa' },
  { full: 'Embedded-Service-Engine', short: 'Em' },
  { full: 'Ethernet', short: 'Et' },
  { full: 'Serial', short: 'Se' },
  { full: 'Loopback', short: 'Lo' },
  { full: 'Vlan', short: 'Vl' },
  { full: 'Port-channel', short: 'Po' },
  { full: 'Dialer', short: 'Di' },
  { full: 'Tunnel', short: 'Tu' },
  { full: 'Virtual-Access', short: 'Vi' },
  { full: 'Cellular', short: 'Ce' },
  { full: 'Async', short: 'As' },
];

export const VIRTUAL_INTERFACE_PREFIXES: readonly string[] = [
  'Lo',
  'Vl',
  'Tu',
  'Di',
  'Vi',
  'NV',
  'Po',
  'Em',
  'Nu',
  'As',
];

export function shortenInterfaceName(name: string): string {
  for (const { full, short } of INTERFACE_ABBREVIATIONS) {
    if (name.startsWith(full)) {
      return `${short}${name.slice(full.length)}`;
    }
  }
  return name;
}

export function isVirtualInterface(shortName: string): boolean {
  return VIRTUAL_INTERFACE_PREFIXES.some((prefix) => shortName.startsWith(prefix));
}
