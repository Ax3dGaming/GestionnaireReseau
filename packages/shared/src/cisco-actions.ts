import { DEVICE_KINDS, type DeviceKind, type DeviceRole } from './device-types.js';
import type { InterfaceInfoDTO } from './schemas.js';
import {
  DOMAIN_NAME_REGEX,
  ValidationError,
  isTruthyParam,
  networkAddressOf,
  subnetToWildcard,
  validateCiscoName,
  validateCiscoPassword,
  validateCiscoText,
  validateInterfaceName,
  validateIpv4,
  validateSubnetMask,
  validateVlanId,
} from './network-validation.js';

export type ActionFieldType = 'text' | 'password' | 'ip' | 'number' | 'select' | 'checkbox' | 'interface' | 'vlan';

export interface ActionFieldOption {
  readonly value: string;
  readonly label: string;
}

export interface ActionFieldDefinition {
  readonly name: string;
  readonly label: string;
  readonly type: ActionFieldType;
  readonly required?: boolean;
  readonly placeholder?: string;
  readonly defaultValue?: string | boolean;
  readonly help?: string;
  readonly options?: readonly ActionFieldOption[];
  readonly showIf?: { readonly field: string; readonly value: string };
  readonly kinds?: readonly DeviceKind[];
}

export interface ActionDefinitionPublic {
  readonly id: string;
  readonly title: string;
  readonly desc: string;
  readonly icon: string;
  readonly hidden: boolean;
  readonly note: string;
  readonly fields: readonly Omit<ActionFieldDefinition, 'kinds'>[];
}

export interface CiscoCommandSpec {
  readonly command: string;
  readonly timeoutMs?: number;
}

export interface ActionBuildContext {
  readonly kind: DeviceKind;
  readonly role: DeviceRole;
  readonly host: string;
  readonly networkMethod: boolean;
  readonly interfaces: readonly InterfaceInfoDTO[];
}

export interface BuiltActionResult {
  readonly title: string;
  readonly commands: readonly CiscoCommandSpec[];
  readonly warning?: string;
  readonly mayDisconnect?: boolean;
  readonly settingsUpdate?: Partial<{
    host: string;
    username: string;
    password: string;
    enablePassword: string;
  }>;
  readonly settingsHint?: Partial<{
    host: string;
  }>;
}

interface InternalActionDefinition {
  readonly id: string;
  readonly kinds: readonly DeviceKind[];
  readonly icon: string;
  readonly title: string;
  readonly desc: string;
  readonly hidden?: boolean;
  readonly note?: string;
  readonly fields: readonly ActionFieldDefinition[];
  readonly build: (params: Record<string, unknown>, ctx: ActionBuildContext) => Omit<BuiltActionResult, 'title'>;
}

function cmd(command: string, timeoutMs?: number): CiscoCommandSpec {
  return timeoutMs !== undefined ? { command, timeoutMs } : { command };
}

function findCurrentInterface(
  ctx: ActionBuildContext,
  ifaceName: string,
): InterfaceInfoDTO | undefined {
  const normalized = ifaceName.replace(/\s+/g, '').toLowerCase();
  return ctx.interfaces.find(
    (item) => item.name.replace(/\s+/g, '').toLowerCase() === normalized,
  );
}

function buildBasic(
  params: Record<string, unknown>,
  ctx: ActionBuildContext,
): Omit<BuiltActionResult, 'title'> {
  const hostname = validateCiscoName(params.hostname, "Nom de l'appareil");
  const commands: CiscoCommandSpec[] = [cmd(`hostname ${hostname}`)];
  if (ctx.kind !== 'cat1900' && ctx.kind !== 'cisco_smb') {
    commands.push(cmd('no ip domain-lookup'), cmd('service password-encryption'));
    const banner = validateCiscoText(params.banner, "Message d'accueil", 120);
    if (banner) {
      const delimiters = ['#', '$', '%', '~', '^', '&'];
      const delimiter = delimiters.find((c) => !banner.includes(c)) ?? '#';
      commands.push(cmd(`banner motd ${delimiter}${banner}${delimiter}`));
    }
  }
  return { commands };
}

function buildPasswordsIos(params: Record<string, unknown>): Omit<BuiltActionResult, 'title'> {
  const enableSecret = validateCiscoPassword(params.enable_secret, 'Mot de passe administrateur');
  const linePassword = validateCiscoPassword(params.line_password, 'Mot de passe de connexion');
  const commands: CiscoCommandSpec[] = [cmd(`enable secret ${enableSecret}`)];
  const settingsUpdate: BuiltActionResult['settingsUpdate'] = {
    enablePassword: enableSecret,
    password: linePassword,
  };
  if (params.remote_mode === 'local') {
    const username = validateCiscoName(params.username, "Nom d'utilisateur");
    commands.push(
      cmd(`username ${username} privilege 15 secret ${linePassword}`),
      cmd('line vty 0 4'),
      cmd('login local'),
      cmd('exit'),
    );
    settingsUpdate.username = username;
  } else {
    commands.push(
      cmd('line vty 0 4'),
      cmd(`password ${linePassword}`),
      cmd('login'),
      cmd('exit'),
    );
    settingsUpdate.username = '';
  }
  if (isTruthyParam(params.protect_console)) {
    commands.push(cmd('line con 0'), cmd(`password ${linePassword}`), cmd('login'), cmd('exit'));
  }
  return { commands, settingsUpdate };
}

function buildPasswords1900(params: Record<string, unknown>): Omit<BuiltActionResult, 'title'> {
  const linePassword = validateCiscoPassword(
    params.line_password,
    'Mot de passe de connexion',
    4,
    8,
  );
  const enableSecret = validateCiscoPassword(
    params.enable_secret,
    'Mot de passe administrateur',
    4,
    8,
  );
  return {
    commands: [
      cmd(`enable password level 1 ${linePassword}`),
      cmd(`enable password level 15 ${enableSecret}`),
    ],
    settingsUpdate: {
      password: linePassword,
      enablePassword: enableSecret,
    },
  };
}

function buildInterfaceIp(
  params: Record<string, unknown>,
  ctx: ActionBuildContext,
): Omit<BuiltActionResult, 'title'> {
  const iface = validateInterfaceName(params.interface);
  const commands: CiscoCommandSpec[] = [cmd(`interface ${iface}`)];
  const desc = validateCiscoText(params.description, 'Description', 60);
  if (desc) {
    commands.push(cmd(`description ${desc}`));
  }

  let newIp: string | undefined;
  if (params.mode === 'dhcp') {
    commands.push(cmd('ip address dhcp'));
  } else {
    const ip = validateIpv4(params.ip, 'Adresse IP');
    const mask = validateSubnetMask(params.mask || '255.255.255.0', 'Masque');
    commands.push(cmd(`ip address ${ip} ${mask}`));
    newIp = ip;
  }

  if (params.enable === undefined || isTruthyParam(params.enable)) {
    commands.push(cmd('no shutdown'));
  }
  commands.push(cmd('exit'));

  const current = findCurrentInterface(ctx, iface);
  let mayDisconnect: boolean | undefined;
  let settingsUpdate: BuiltActionResult['settingsUpdate'];
  let warning: string | undefined;

  if (current?.ip && ctx.host && current.ip === ctx.host && ctx.networkMethod) {
    mayDisconnect = true;
    if (newIp && newIp !== ctx.host) {
      settingsUpdate = { host: newIp };
      warning =
        `Ce port est celui par lequel l'application parle au routeur. ` +
        `Après ce changement, la connexion sera coupée et l'application utilisera ${newIp}. ` +
        `Votre PC doit être dans le même réseau.`;
    } else if (params.mode === 'dhcp') {
      warning =
        "Attention : ce port est celui par lequel l'application parle au routeur. " +
        'En passant en DHCP, son adresse va changer et la connexion sera perdue.';
    }
  }

  return { commands, warning, mayDisconnect, settingsUpdate };
}

function buildInterfaceState(
  params: Record<string, unknown>,
  ctx: ActionBuildContext,
): Omit<BuiltActionResult, 'title'> {
  const iface = validateInterfaceName(params.interface);
  const enabled = isTruthyParam(params.enabled);
  const commands: CiscoCommandSpec[] = [
    cmd(`interface ${iface}`),
    cmd(enabled ? 'no shutdown' : 'shutdown'),
    cmd('exit'),
  ];

  const current = findCurrentInterface(ctx, iface);
  let mayDisconnect: boolean | undefined;
  let warning: string | undefined;

  if (!enabled && current?.ip && current.ip === ctx.host && ctx.networkMethod) {
    mayDisconnect = true;
    warning =
      "ATTENTION : c'est le port par lequel l'application parle à l'appareil. " +
      'Le désactiver coupera la connexion : il faudra le réactiver avec le câble console.';
  } else if (!enabled && ctx.role === 'switch' && ctx.networkMethod) {
    warning =
      'Si votre PC ou le routeur est branché sur ce port, la connexion avec le switch sera coupée.';
  }

  return { commands, mayDisconnect, warning };
}

function buildInterfaceDesc(params: Record<string, unknown>): Omit<BuiltActionResult, 'title'> {
  const iface = validateInterfaceName(params.interface);
  const desc = validateCiscoText(params.description, 'Description', 60);
  return {
    commands: [
      cmd(`interface ${iface}`),
      cmd(desc ? `description ${desc}` : 'no description'),
      cmd('exit'),
    ],
  };
}

function buildDefaultRoute(params: Record<string, unknown>): Omit<BuiltActionResult, 'title'> {
  const gateway = validateIpv4(params.gateway, 'Adresse de la box / passerelle');
  return { commands: [cmd(`ip route 0.0.0.0 0.0.0.0 ${gateway}`)] };
}

function buildStaticRoute(params: Record<string, unknown>): Omit<BuiltActionResult, 'title'> {
  const net = validateIpv4(params.network, 'Réseau de destination');
  const mask = validateSubnetMask(params.mask, 'Masque');
  const gateway = validateIpv4(params.gateway, 'Passer par');
  return {
    commands: [cmd(`ip route ${networkAddressOf(net, mask)} ${mask} ${gateway}`)],
  };
}

function buildDhcp(params: Record<string, unknown>): Omit<BuiltActionResult, 'title'> {
  const pool = validateCiscoName(params.pool || 'LAN', 'Nom du réseau DHCP');
  const gateway = validateIpv4(params.gateway, 'Adresse du routeur (passerelle)');
  const mask = validateSubnetMask(params.mask || '255.255.255.0', 'Masque');
  const dns = validateIpv4(params.dns || '8.8.8.8', 'Serveur DNS');
  const network = networkAddressOf(gateway, mask);
  const commands: CiscoCommandSpec[] = [];

  if (params.exclude_from) {
    const fromIp = validateIpv4(params.exclude_from, 'Réserver de');
    const toIp = validateIpv4(params.exclude_to || fromIp, "Réserver jusqu'à");
    commands.push(cmd(`ip dhcp excluded-address ${fromIp} ${toIp}`));
  }

  commands.push(
    cmd(`ip dhcp pool ${pool}`),
    cmd(`network ${network} ${mask}`),
    cmd(`default-router ${gateway}`),
    cmd(`dns-server ${dns}`),
    cmd('exit'),
  );
  return { commands };
}

function buildNat(params: Record<string, unknown>): Omit<BuiltActionResult, 'title'> {
  const inside = validateInterfaceName(params.inside, 'Port réseau local');
  const outside = validateInterfaceName(params.outside, 'Port Internet');
  if (inside === outside) {
    throw new ValidationError(
      'Le port « réseau local » et le port « Internet » doivent être différents.',
    );
  }
  const ip = validateIpv4(params.network, 'Réseau local');
  const mask = validateSubnetMask(params.mask || '255.255.255.0', 'Masque');
  const net = networkAddressOf(ip, mask);
  const wc = subnetToWildcard(mask);
  return {
    commands: [
      cmd(`access-list 1 permit ${net} ${wc}`),
      cmd(`ip nat inside source list 1 interface ${outside} overload`),
      cmd(`interface ${inside}`),
      cmd('ip nat inside'),
      cmd('exit'),
      cmd(`interface ${outside}`),
      cmd('ip nat outside'),
      cmd('exit'),
    ],
  };
}

function buildSsh(
  params: Record<string, unknown>,
  ctx: ActionBuildContext,
): Omit<BuiltActionResult, 'title'> {
  const username = validateCiscoName(params.username, "Nom d'utilisateur");
  const password = validateCiscoPassword(params.password, 'Mot de passe');
  if (ctx.kind === 'cisco_smb') {
    return {
      commands: [
        cmd(`username ${username} password ${password} privilege 15`),
        cmd('ip ssh server'),
      ],
      settingsUpdate: { username, password },
    };
  }
  const domain = validateCiscoText(params.domain || 'maison.local', 'Nom de domaine', 40, false);
  if (!DOMAIN_NAME_REGEX.test(domain)) {
    throw new ValidationError('Le nom de domaine doit ressembler à « maison.local ».');
  }
  return {
    commands: [
      cmd(`ip domain-name ${domain}`),
      cmd(`username ${username} privilege 15 secret ${password}`),
      cmd('crypto key generate rsa general-keys modulus 2048', 180000),
      cmd('ip ssh version 2'),
      cmd('line vty 0 4'),
      cmd('login local'),
      cmd('transport input ssh telnet'),
      cmd('exit'),
    ],
    settingsUpdate: { username, password },
    warning: "La génération de la clé de chiffrement peut prendre jusqu'à 1 minute.",
  };
}

function buildMgmtIp(
  params: Record<string, unknown>,
  ctx: ActionBuildContext,
): Omit<BuiltActionResult, 'title'> {
  const ip = validateIpv4(params.ip, 'Adresse IP du switch');
  const mask = validateSubnetMask(params.mask || '255.255.255.0', 'Masque');
  const gateway = validateIpv4(params.gateway, 'Adresse du routeur (passerelle)');

  const commands: CiscoCommandSpec[] =
    ctx.kind === 'cat1900'
      ? [cmd(`ip address ${ip} ${mask}`), cmd(`ip default-gateway ${gateway}`)]
      : [
          cmd('interface vlan 1'),
          cmd(`ip address ${ip} ${mask}`),
          cmd('no shutdown'),
          cmd('exit'),
          cmd(`ip default-gateway ${gateway}`),
        ];

  let mayDisconnect: boolean | undefined;
  let settingsUpdate: BuiltActionResult['settingsUpdate'];
  let settingsHint: BuiltActionResult['settingsHint'];
  let warning: string | undefined;

  if (ctx.networkMethod && ctx.host && ctx.host !== ip) {
    mayDisconnect = true;
    settingsUpdate = { host: ip };
    warning =
      `L'application parle actuellement au switch via ${ctx.host}. ` +
      `Après ce changement, la connexion sera coupée et l'application utilisera ${ip}.`;
  } else if (!ctx.networkMethod) {
    settingsHint = { host: ip };
  }

  return { commands, mayDisconnect, settingsUpdate, settingsHint, warning };
}

function buildVlanCreate(
  params: Record<string, unknown>,
  ctx: ActionBuildContext,
): Omit<BuiltActionResult, 'title'> {
  const vid = validateVlanId(params.vlan, 'Numéro de VLAN', false);
  const name = validateCiscoName(params.name, 'Nom du VLAN');
  if (ctx.kind === 'cat1900') {
    return { commands: [cmd(`vlan ${vid} name ${name}`)] };
  }
  if (ctx.kind === 'cisco_smb') {
    return {
      commands: [
        cmd('vlan database'),
        cmd(`vlan ${vid}`),
        cmd('exit'),
        cmd(`interface vlan ${vid}`),
        cmd(`name ${name}`),
        cmd('exit'),
      ],
    };
  }
  return { commands: [cmd(`vlan ${vid}`), cmd(`name ${name}`), cmd('exit')] };
}

function buildVlanDelete(
  params: Record<string, unknown>,
  ctx: ActionBuildContext,
): Omit<BuiltActionResult, 'title'> {
  const vid = validateVlanId(params.vlan, 'Numéro de VLAN', false);
  const commands =
    ctx.kind === 'cisco_smb'
      ? [cmd('vlan database'), cmd(`no vlan ${vid}`), cmd('exit')]
      : [cmd(`no vlan ${vid}`)];
  return {
    commands,
    warning:
      'Les ports de ce VLAN ne communiqueront plus tant que vous ne les aurez pas remis dans un autre VLAN.',
  };
}

function buildPortVlan(
  params: Record<string, unknown>,
  ctx: ActionBuildContext,
): Omit<BuiltActionResult, 'title'> {
  const iface = validateInterfaceName(params.interface);
  const vid = validateVlanId(params.vlan);
  const commands: CiscoCommandSpec[] =
    ctx.kind === 'cat1900'
      ? [cmd(`interface ${iface}`), cmd(`vlan-membership static ${vid}`), cmd('exit')]
      : [
          cmd(`interface ${iface}`),
          cmd('switchport mode access'),
          cmd(`switchport access vlan ${vid}`),
          cmd('exit'),
        ];
  return {
    commands,
    warning: "Si votre PC est branché sur ce port, il peut perdre l'accès au switch.",
  };
}

function buildPortPortfast(params: Record<string, unknown>): Omit<BuiltActionResult, 'title'> {
  const iface = validateInterfaceName(params.interface);
  const enabled = isTruthyParam(params.enabled);
  return {
    commands: [
      cmd(`interface ${iface}`),
      cmd(enabled ? 'spanning-tree portfast' : 'no spanning-tree portfast'),
      cmd('exit'),
    ],
  };
}

function buildPortPoe(params: Record<string, unknown>): Omit<BuiltActionResult, 'title'> {
  const iface = validateInterfaceName(params.interface);
  const mode = String(params.mode ?? 'auto');
  if (mode === 'cycle') {
    return {
      commands: [
        cmd(`interface ${iface}`),
        cmd('power inline never'),
        cmd('power inline auto'),
        cmd('exit'),
      ],
      warning: "L'équipement alimenté en PoE sur ce port va redémarrer immédiatement.",
    };
  }
  const enable = mode !== 'never' && mode !== 'off' && mode !== 'false';
  return {
    commands: [
      cmd(`interface ${iface}`),
      cmd(enable ? 'power inline auto' : 'power inline never'),
      cmd('exit'),
    ],
    warning: enable
      ? undefined
      : "Couper le PoE éteindra immédiatement l'équipement alimenté par ce port (caméra, borne Wi-Fi…).",
  };
}

function buildPortProfile(
  params: Record<string, unknown>,
  ctx: ActionBuildContext,
): Omit<BuiltActionResult, 'title'> {
  const iface = validateInterfaceName(params.interface);
  const vid = validateVlanId(params.vlan);
  const desc = validateCiscoText(params.description, 'Description', 60);
  const portfast = params.portfast === undefined ? true : isTruthyParam(params.portfast);
  const enabled = params.enabled === undefined ? true : isTruthyParam(params.enabled);

  const commands: CiscoCommandSpec[] = [cmd(`interface ${iface}`)];
  if (desc) {
    commands.push(cmd(`description ${desc}`));
  }
  if (ctx.kind === 'cat1900') {
    commands.push(cmd(`vlan-membership static ${vid}`));
  } else {
    commands.push(cmd('switchport mode access'), cmd(`switchport access vlan ${vid}`));
    if (portfast) {
      commands.push(cmd('spanning-tree portfast'));
    }
  }
  commands.push(cmd(enabled ? 'no shutdown' : 'shutdown'), cmd('exit'));

  return {
    commands,
    warning: "Si votre PC admin est branché sur ce port, changer son VLAN peut couper l'accès.",
  };
}

const PORT_FIELD: ActionFieldDefinition = {
  name: 'interface',
  label: 'Port',
  type: 'interface',
  required: true,
};

const VLAN_FIELD: ActionFieldDefinition = {
  name: 'vlan',
  label: 'VLAN',
  type: 'vlan',
  required: true,
  help: 'Le numéro du VLAN (réseau virtuel). 1 = réseau par défaut.',
};

const ACTION_DEFINITIONS: readonly InternalActionDefinition[] = [
  {
    id: 'basic',
    kinds: ['ios_router', 'ios_switch', 'cat1900', 'cisco_smb'],
    icon: 'tag',
    title: "Nom de l'appareil",
    desc: "Donner un nom à l'appareil (affiché dans l'invite de commande).",
    fields: [
      {
        name: 'hostname',
        label: "Nom de l'appareil",
        type: 'text',
        required: true,
        placeholder: 'Routeur-Maison',
        help: 'Lettres, chiffres et tirets, sans espace.',
      },
      {
        name: 'banner',
        label: "Message d'accueil (facultatif)",
        type: 'text',
        kinds: ['ios_router', 'ios_switch'],
        placeholder: 'Acces reserve',
        help: 'Affiché à chaque connexion. Sans accents.',
      },
    ],
    build: buildBasic,
  },
  {
    id: 'passwords',
    kinds: ['ios_router', 'ios_switch'],
    icon: 'lock',
    title: 'Mots de passe',
    desc: "Protéger l'accès à l'appareil (connexion à distance et mode administrateur).",
    note: "L'application mémorise automatiquement les nouveaux mots de passe (chiffrés DPAPI).",
    fields: [
      {
        name: 'enable_secret',
        label: 'Mot de passe administrateur (enable)',
        type: 'password',
        required: true,
        help: 'Demandé pour pouvoir modifier la configuration.',
      },
      {
        name: 'remote_mode',
        label: 'Connexion à distance',
        type: 'select',
        defaultValue: 'password',
        options: [
          { value: 'password', label: 'Mot de passe seul (Telnet)' },
          { value: 'local', label: "Nom d'utilisateur + mot de passe (nécessaire pour SSH)" },
        ],
      },
      {
        name: 'username',
        label: "Nom d'utilisateur",
        type: 'text',
        placeholder: 'admin',
        showIf: { field: 'remote_mode', value: 'local' },
      },
      {
        name: 'line_password',
        label: 'Mot de passe de connexion',
        type: 'password',
        required: true,
      },
      {
        name: 'protect_console',
        label: 'Protéger aussi le câble console avec ce mot de passe',
        type: 'checkbox',
        defaultValue: false,
        help: "Déconseillé pour débuter : si vous l'oubliez, il faudra une procédure de récupération.",
      },
    ],
    build: buildPasswordsIos,
  },
  {
    id: 'passwords',
    kinds: ['cat1900'],
    icon: 'lock',
    title: 'Mots de passe',
    desc: "Protéger l'accès au switch Catalyst 1900 (connexion et mode administrateur).",
    note: "L'application mémorise automatiquement les nouveaux mots de passe (chiffrés DPAPI).",
    fields: [
      {
        name: 'line_password',
        label: 'Mot de passe de connexion (4 à 8 caractères)',
        type: 'password',
        required: true,
      },
      {
        name: 'enable_secret',
        label: 'Mot de passe administrateur (4 à 8 caractères)',
        type: 'password',
        required: true,
      },
    ],
    build: buildPasswords1900,
  },
  {
    id: 'interface_ip',
    kinds: ['ios_router'],
    icon: 'plug',
    title: "Adresse IP d'un port",
    desc: "Donner une adresse IP à un port du routeur et l'activer.",
    fields: [
      PORT_FIELD,
      {
        name: 'mode',
        label: "Type d'adresse",
        type: 'select',
        defaultValue: 'static',
        options: [
          { value: 'static', label: 'Adresse fixe (je la choisis)' },
          { value: 'dhcp', label: 'Automatique (donnée par la box, DHCP)' },
        ],
      },
      {
        name: 'ip',
        label: 'Adresse IP',
        type: 'ip',
        placeholder: '192.168.1.1',
        showIf: { field: 'mode', value: 'static' },
      },
      {
        name: 'mask',
        label: 'Masque',
        type: 'ip',
        defaultValue: '255.255.255.0',
        showIf: { field: 'mode', value: 'static' },
        help: '255.255.255.0 convient dans la plupart des cas (254 appareils).',
      },
      {
        name: 'description',
        label: 'Description (facultatif)',
        type: 'text',
        placeholder: 'Reseau local',
      },
      {
        name: 'enable',
        label: 'Activer le port',
        type: 'checkbox',
        defaultValue: true,
      },
    ],
    build: buildInterfaceIp,
  },
  {
    id: 'mgmt_ip',
    kinds: ['cat1900', 'ios_switch', 'cisco_smb'],
    icon: 'plug',
    title: 'Adresse IP du switch',
    desc: "L'adresse qui permet de gérer le switch à distance depuis le PC.",
    fields: [
      { name: 'ip', label: 'Adresse IP du switch', type: 'ip', required: true, placeholder: '192.168.1.2' },
      { name: 'mask', label: 'Masque', type: 'ip', defaultValue: '255.255.255.0' },
      {
        name: 'gateway',
        label: 'Adresse du routeur (passerelle)',
        type: 'ip',
        required: true,
        placeholder: '192.168.1.1',
      },
    ],
    build: buildMgmtIp,
  },
  {
    id: 'dhcp',
    kinds: ['ios_router'],
    icon: 'wand',
    title: 'Distribuer des adresses (DHCP)',
    desc: 'Le routeur donne automatiquement une adresse IP aux ordinateurs branchés.',
    fields: [
      {
        name: 'gateway',
        label: 'Adresse du routeur sur le réseau local',
        type: 'ip',
        required: true,
        placeholder: '192.168.1.1',
      },
      { name: 'mask', label: 'Masque', type: 'ip', defaultValue: '255.255.255.0' },
      {
        name: 'dns',
        label: 'Serveur DNS',
        type: 'ip',
        defaultValue: '8.8.8.8',
        help: '8.8.8.8 (Google) ou 1.1.1.1 (Cloudflare).',
      },
      {
        name: 'exclude_from',
        label: 'Adresses réservées : de',
        type: 'ip',
        placeholder: '192.168.1.1',
        help: 'Plage que le DHCP ne distribuera pas (routeur, switch, imprimante…).',
      },
      { name: 'exclude_to', label: "jusqu'à", type: 'ip', placeholder: '192.168.1.20' },
      { name: 'pool', label: 'Nom (facultatif)', type: 'text', defaultValue: 'LAN' },
    ],
    build: buildDhcp,
  },
  {
    id: 'default_route',
    kinds: ['ios_router'],
    icon: 'globe',
    title: 'Route vers Internet',
    desc: 'Indiquer au routeur par où sortir vers Internet (adresse de la box).',
    fields: [
      {
        name: 'gateway',
        label: 'Adresse de la box / du routeur suivant',
        type: 'ip',
        required: true,
        placeholder: '192.168.0.254',
        help: 'Inutile si le port Internet est en « Automatique (DHCP) » : la box la donne déjà.',
      },
    ],
    build: buildDefaultRoute,
  },
  {
    id: 'nat',
    kinds: ['ios_router'],
    icon: 'share',
    title: 'Partage de connexion (NAT)',
    desc: "Permettre aux ordinateurs du réseau local d'aller sur Internet.",
    fields: [
      { name: 'inside', label: 'Port du réseau local', type: 'interface', required: true },
      { name: 'outside', label: 'Port relié à Internet / à la box', type: 'interface', required: true },
      {
        name: 'network',
        label: 'Réseau local (une adresse du réseau)',
        type: 'ip',
        required: true,
        placeholder: '192.168.1.0',
      },
      { name: 'mask', label: 'Masque', type: 'ip', defaultValue: '255.255.255.0' },
    ],
    build: buildNat,
  },
  {
    id: 'static_route',
    kinds: ['ios_router'],
    icon: 'route',
    title: 'Route statique',
    desc: 'Pour atteindre un autre réseau en passant par un autre routeur.',
    fields: [
      { name: 'network', label: 'Réseau de destination', type: 'ip', required: true, placeholder: '10.0.0.0' },
      { name: 'mask', label: 'Masque', type: 'ip', required: true, defaultValue: '255.255.255.0' },
      { name: 'gateway', label: 'Passer par (adresse du routeur suivant)', type: 'ip', required: true },
    ],
    build: buildStaticRoute,
  },
  {
    id: 'vlan_create',
    kinds: ['cat1900', 'ios_switch', 'cisco_smb'],
    icon: 'layers',
    title: 'Créer un VLAN',
    desc: 'Créer un réseau virtuel séparé (ex. invités, caméras…).',
    fields: [
      { name: 'vlan', label: 'Numéro du VLAN (2 à 1001)', type: 'number', required: true, placeholder: '10' },
      { name: 'name', label: 'Nom', type: 'text', required: true, placeholder: 'Invites' },
    ],
    build: buildVlanCreate,
  },
  {
    id: 'port_vlan',
    kinds: ['cat1900', 'ios_switch', 'cisco_smb'],
    icon: 'layers',
    title: 'Mettre un port dans un VLAN',
    desc: 'Choisir à quel réseau virtuel appartient un port.',
    fields: [PORT_FIELD, VLAN_FIELD],
    build: buildPortVlan,
  },
  {
    id: 'vlan_delete',
    kinds: ['cat1900', 'ios_switch', 'cisco_smb'],
    icon: 'trash',
    title: 'Supprimer un VLAN',
    desc: 'Supprimer un réseau virtuel.',
    fields: [{ name: 'vlan', label: 'VLAN à supprimer', type: 'vlan', required: true }],
    build: buildVlanDelete,
  },
  {
    id: 'ssh',
    kinds: ['ios_router', 'ios_switch', 'cisco_smb'],
    icon: 'shield',
    title: 'Activer SSH',
    desc: 'Connexion chiffrée (plus sûre que Telnet).',
    note: "Telnet reste actif aussi, pour ne pas perdre l'accès.",
    fields: [
      {
        name: 'domain',
        label: 'Nom de domaine',
        type: 'text',
        defaultValue: 'maison.local',
        kinds: ['ios_router', 'ios_switch'],
      },
      { name: 'username', label: "Nom d'utilisateur", type: 'text', required: true, placeholder: 'admin' },
      { name: 'password', label: 'Mot de passe', type: 'password', required: true },
    ],
    build: buildSsh,
  },
  {
    id: 'interface_state',
    kinds: ['ios_router', 'ios_switch', 'cat1900', 'cisco_smb'],
    icon: 'power',
    title: 'Activer / désactiver un port',
    desc: '',
    hidden: true,
    fields: [PORT_FIELD, { name: 'enabled', label: 'Activé', type: 'checkbox' }],
    build: buildInterfaceState,
  },
  {
    id: 'interface_desc',
    kinds: ['ios_router', 'ios_switch', 'cat1900', 'cisco_smb'],
    icon: 'tag',
    title: "Description d'un port",
    desc: '',
    hidden: true,
    fields: [PORT_FIELD, { name: 'description', label: 'Description', type: 'text' }],
    build: buildInterfaceDesc,
  },
  {
    id: 'port_portfast',
    kinds: ['ios_switch', 'cisco_smb'],
    icon: 'zap',
    title: 'PortFast (Spanning-Tree)',
    desc: '',
    hidden: true,
    fields: [PORT_FIELD, { name: 'enabled', label: 'Activer PortFast', type: 'checkbox' }],
    build: buildPortPortfast,
  },
  {
    id: 'port_poe',
    kinds: ['ios_switch', 'cisco_smb'],
    icon: 'zap',
    title: 'Alimentation PoE du port',
    desc: '',
    hidden: true,
    fields: [PORT_FIELD, { name: 'mode', label: 'Mode PoE', type: 'text' }],
    build: buildPortPoe,
  },
  {
    id: 'port_profile',
    kinds: ['cat1900', 'ios_switch', 'cisco_smb'],
    icon: 'layers',
    title: 'Profil rapide de port',
    desc: '',
    hidden: true,
    fields: [
      PORT_FIELD,
      VLAN_FIELD,
      { name: 'description', label: 'Description', type: 'text' },
      { name: 'portfast', label: 'PortFast', type: 'checkbox', defaultValue: true },
      { name: 'enabled', label: 'Activer le port', type: 'checkbox', defaultValue: true },
    ],
    build: buildPortProfile,
  },
];

export function listActionsForKind(kind: DeviceKind): ActionDefinitionPublic[] {
  return ACTION_DEFINITIONS.filter((def) => def.kinds.includes(kind)).map((def) => ({
    id: def.id,
    title: def.title,
    desc: def.desc,
    icon: def.icon,
    hidden: Boolean(def.hidden),
    note: def.note ?? '',
    fields: def.fields
      .filter((field) => !field.kinds || field.kinds.includes(kind))
      .map((field) => {
        const { kinds: _ignored, ...rest } = field;
        return rest;
      }),
  }));
}

export function buildCiscoAction(
  kind: DeviceKind,
  actionId: string,
  params: Record<string, unknown>,
  ctx: Omit<ActionBuildContext, 'role'>,
): BuiltActionResult {
  const def = ACTION_DEFINITIONS.find(
    (item) => item.id === actionId && item.kinds.includes(kind),
  );
  if (!def) {
    throw new ValidationError(`Réglage inconnu : ${actionId}`);
  }
  const fullCtx: ActionBuildContext = {
    ...ctx,
    role: DEVICE_KINDS[kind].role,
  };
  const built = def.build(params, fullCtx);
  return {
    title: def.title,
    ...built,
  };
}
