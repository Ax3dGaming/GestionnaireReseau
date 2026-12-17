import { z } from 'zod';
import { DEVICE_ID_REGEX, HOST_REGEX } from './network-validation.js';

export const DeviceKindSchema = z.enum(['ios_router', 'cat1900', 'ios_switch', 'cisco_smb']);
export const ConnectionMethodSchema = z.enum(['telnet', 'ssh', 'serial']);
export const ChassisLayoutSchema = z.enum([
  'switch_24_2g_2sfp',
  'cat1900_classic',
  'ios_switch_24',
  'cisco_1921',
  'generic',
]);

export const DeviceCreateSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(DEVICE_ID_REGEX, 'Identifiant invalide (lettres minuscules, chiffres, tirets, 2-32 car.).')
    .optional(),
  name: z.string().trim().min(1, 'Le nom est obligatoire.').max(60),
  type: DeviceKindSchema,
  chassisLayout: ChassisLayoutSchema.optional(),
  method: ConnectionMethodSchema.default('telnet'),
  host: z
    .string()
    .trim()
    .refine((v) => v === '' || HOST_REGEX.test(v), "L'adresse IP ou hôte est invalide.")
    .default(''),
  port: z.coerce.number().int().min(1).max(65535).default(23),
  comPort: z.string().trim().max(32).default(''),
  baud: z.coerce.number().int().min(1200).max(115200).default(9600),
  username: z.string().trim().max(64).default(''),
  password: z.string().max(128).default(''),
  enablePassword: z.string().max(128).default(''),
  sshLegacyAlgorithms: z.boolean().default(true),
  positionOrder: z.coerce.number().int().min(0).max(999).optional(),
});

export const DeviceUpdateSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  type: DeviceKindSchema.optional(),
  chassisLayout: ChassisLayoutSchema.optional(),
  method: ConnectionMethodSchema.optional(),
  host: z
    .string()
    .trim()
    .refine((v) => v === '' || HOST_REGEX.test(v), "L'adresse IP ou hôte est invalide.")
    .optional(),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  comPort: z.string().trim().max(32).optional(),
  baud: z.coerce.number().int().min(1200).max(115200).optional(),
  username: z.string().trim().max(64).optional(),
  password: z.string().max(128).optional(),
  clearPassword: z.boolean().optional(),
  enablePassword: z.string().max(128).optional(),
  clearEnablePassword: z.boolean().optional(),
  sshLegacyAlgorithms: z.boolean().optional(),
  positionOrder: z.coerce.number().int().min(0).max(999).optional(),
});

export const AppSettingsUpdateSchema = z.object({
  demoMode: z.boolean().optional(),
  autoSave: z.boolean().optional(),
  autoBackup: z.boolean().optional(),
  lanAccessEnabled: z.boolean().optional(),
  lanPassword: z.string().min(8, 'Le mot de passe LAN doit contenir au moins 8 caractères.').max(128).optional(),
});

export const ActionExecuteSchema = z.object({
  action: z.string().trim().min(1).max(64),
  params: z.record(z.string(), z.unknown()).default({}),
  preview: z.boolean().optional().default(false),
});

export const CommandExecuteSchema = z.object({
  command: z.string().max(250),
  confirmed: z.boolean().optional().default(false),
  timeoutMs: z.coerce.number().int().min(2000).max(180000).optional(),
});

export const ReloadDeviceSchema = z.object({
  saveFirst: z.boolean().optional().default(false),
});

export const PingRequestSchema = z.object({
  target: z.string().trim().min(1, 'Adresse requise.').max(253),
  count: z.coerce.number().int().min(1).max(10).optional().default(4),
});

export const TracerouteRequestSchema = z.object({
  target: z.string().trim().min(1, 'Adresse requise.').max(253),
});

export const BackupDiffQuerySchema = z.object({
  leftId: z.coerce.number().int().positive(),
  rightId: z.coerce.number().int().positive().optional(),
  againstRunning: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((v) => v === true || v === 'true' || v === '1')
    .optional()
    .default(false),
});

export const BackupRestoreSchema = z.object({
  preview: z.boolean().optional().default(true),
  confirmed: z.boolean().optional().default(false),
  backupBeforeRestore: z.boolean().optional().default(true),
});

export const JournalQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  deviceId: z.string().trim().max(64).optional(),
  status: z.enum(['all', 'ok', 'error']).optional().default('all'),
  search: z.string().trim().max(120).optional(),
});

export const BackupListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  deviceId: z.string().trim().max(64).optional(),
});

export const AuthLoginSchema = z.object({
  password: z.string().min(1, 'Mot de passe requis.').max(128),
});

export const EndpointIconSchema = z.enum([
  'pc',
  'laptop',
  'phone',
  'tablet',
  'server',
  'printer',
  'camera',
  'wifi',
  'tv',
  'iot',
  'router',
  'switch',
  'unknown',
]);

export type EndpointIcon = z.infer<typeof EndpointIconSchema>;

export const MAC_INPUT_REGEX = /^([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}$|^([0-9a-fA-F]{4}\.){2}[0-9a-fA-F]{4}$/;

export function isValidPanelUrl(value: string): boolean {
  if (!value) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const EndpointAliasUpsertSchema = z.object({
  mac: z
    .string()
    .trim()
    .regex(MAC_INPUT_REGEX, 'Adresse MAC invalide (ex. aa:bb:cc:dd:ee:ff).'),
  label: z.string().trim().max(60, 'Nom trop long (60 car. max).').default(''),
  icon: EndpointIconSchema.default('unknown'),
  notes: z.string().trim().max(120, 'Notes trop longues (120 car. max).').default(''),
  panelUrl: z
    .string()
    .trim()
    .max(240, 'URL trop longue (240 car. max).')
    .refine(isValidPanelUrl, "L'URL du panel doit commencer par http:// ou https://.")
    .default(''),
});

export interface DevicePublicDTO {
  id: string;
  name: string;
  type: z.infer<typeof DeviceKindSchema>;
  chassisLayout: z.infer<typeof ChassisLayoutSchema>;
  method: z.infer<typeof ConnectionMethodSchema>;
  host: string;
  port: number;
  comPort: string;
  baud: number;
  username: string;
  hasPassword: boolean;
  hasEnablePassword: boolean;
  sshLegacyAlgorithms: boolean;
  positionOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface AppSettingsPublicDTO {
  demoMode: boolean;
  autoSave: boolean;
  autoBackup: boolean;
  lanAccessEnabled: boolean;
  hasLanPassword: boolean;
  lanRestartRequired: boolean;
}

export type InterfaceVisualState = 'up' | 'down' | 'disabled';
export type InterfaceMediaKind = 'copper' | 'gigabit' | 'sfp' | 'aui' | 'virtual';

export interface InterfaceInfoDTO {
  name: string;
  short: string;
  label: string;
  physical: boolean;
  adminUp: boolean;
  linkUp: boolean;
  state: InterfaceVisualState;
  stateText: string;
  ip: string | null;
  method?: string;
  protocol?: string;
  description: string;
  vlan: number | null;
  mediaKind: InterfaceMediaKind;
  hardware?: string;
  stp?: string;
  rawStatus?: string;
}

export interface VlanInfoDTO {
  id: number;
  name: string;
}

export interface DeviceOverviewDTO {
  deviceId: string;
  hostname: string;
  kind: z.infer<typeof DeviceKindSchema>;
  model: string;
  version: string;
  uptime: string;
  mgmtIp: string | null;
  mgmtMask?: string;
  gateway?: string;
  vlans: VlanInfoDTO[];
  interfaces: InterfaceInfoDTO[];
  summary: {
    up: number;
    down: number;
    disabled: number;
    total: number;
  };
  fetchedAt: string;
}

export interface DeviceStatusDTO {
  deviceId: string;
  state: 'online' | 'offline' | 'unconfigured';
  text: string;
  sessionOpen: boolean;
  latencyMs: number | null;
}

export interface BackupMetadataDTO {
  id: number;
  deviceId: string;
  deviceName: string;
  filename: string;
  createdAt: string;
  sizeBytes: number;
  isAuto: boolean;
  isDemo: boolean;
  sha256: string;
}

export interface JournalEntryDTO {
  id: number;
  createdAt: string;
  deviceId: string;
  deviceName: string;
  title: string;
  ok: boolean;
  message: string;
  commands: string[];
  demo: boolean;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface DiagnosticStepDTO {
  id: string;
  deviceId: string | null;
  deviceName: string;
  label: string;
  status: 'ok' | 'warn' | 'error' | 'skipped';
  summary: string;
  remedy?: string;
  details?: string;
  durationMs: number;
}

export interface DiagnosticReportDTO {
  startedAt: string;
  finishedAt: string;
  demoMode: boolean;
  overallStatus: 'ok' | 'warn' | 'error';
  steps: DiagnosticStepDTO[];
}

export interface SerialPortDTO {
  device: string;
  description: string;
}

export interface CdpNeighborDTO {
  device: string;
  local: string;
  platform: string;
  remote: string;
}

export interface PingResultDTO {
  ok: boolean;
  percent: number;
  received: number;
  sent: number;
  pattern: string;
  avgMs: number | null;
  output: string;
}

export interface TracerouteHopDTO {
  hop: number;
  ip: string | null;
  ms: number | null;
}

export interface TracerouteResultDTO {
  output: string;
  hops: TracerouteHopDTO[];
  reached: boolean;
}

export interface AuthStatusDTO {
  lanAccessEnabled: boolean;
  authRequired: boolean;
  authenticated: boolean;
  hasLanPassword: boolean;
  listenHost: string;
  port: number;
  lanAddresses: string[];
}

export interface EndpointAliasDTO {
  mac: string;
  label: string;
  icon: EndpointIcon;
  notes: string;
  panelUrl: string;
  updatedAt: string;
}

export interface TopologyEndpointDTO {
  mac: string;
  ip: string | null;
  hostname: string | null;
  customLabel: string | null;
  notes: string;
  panelUrl: string | null;
  displayName: string;
  vendor: string | null;
  icon: EndpointIcon;
  vlan: number | null;
  source: 'mac' | 'arp' | 'cdp' | 'lldp';
  linkedDeviceId: string | null;
  neighborInfo?: {
    device: string;
    platform: string;
    remotePort: string;
  };
}

export interface TopologyPortDTO {
  name: string;
  short: string;
  label: string;
  state: InterfaceVisualState;
  stateText: string;
  ip: string | null;
  vlan: number | null;
  description: string;
  mediaKind: InterfaceMediaKind;
  hardware?: string;
  isUplink: boolean;
  endpoints: TopologyEndpointDTO[];
}

export interface TopologyNodeDTO {
  deviceId: string;
  name: string;
  hostname: string;
  kind: z.infer<typeof DeviceKindSchema>;
  role: 'router' | 'switch';
  model: string;
  version: string;
  mgmtIp: string | null;
  reachable: boolean;
  error: string | null;
  ports: TopologyPortDTO[];
  uplinkDeviceId: string | null;
  uplinkPort: string | null;
  parentPort: string | null;
}

export interface NetworkTopologyDTO {
  fetchedAt: string;
  demoMode: boolean;
  nodes: TopologyNodeDTO[];
  summary: {
    managedDevices: number;
    reachableDevices: number;
    activePorts: number;
    totalPorts: number;
    connectedEndpoints: number;
  };
}
