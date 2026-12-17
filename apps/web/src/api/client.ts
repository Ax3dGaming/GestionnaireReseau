import type {
  ActionDefinitionPublic,
  AppSettingsPublicDTO,
  AuthStatusDTO,
  BackupMetadataDTO,
  CdpNeighborDTO,
  ChassisLayout,
  ChassisLayoutMeta,
  ConfigDiffResult,
  DeviceKind,
  DeviceKindMeta,
  DeviceOverviewDTO,
  DevicePoeSummaryDTO,
  DevicePublicDTO,
  DeviceStatusDTO,
  DeviceDhcpInfoDTO,
  DiagnosticReportDTO,
  DiscordBotDashboardDTO,
  EndpointAliasDTO,
  EndpointIcon,
  IpamPlanDTO,
  JournalEntryDTO,
  MonitorConfigPublicDTO,
  MonitorDashboardDTO,
  MonitorTargetKind,
  NetworkTopologyDTO,
  PaginatedResult,
  PingResultDTO,
  SerialPortDTO,
  TracerouteResultDTO,
} from '@gr/shared';

export interface AppStatePayload {
  version: string;
  platform: string;
  settings: AppSettingsPublicDTO;
  devices: DevicePublicDTO[];
  actionsByKind: Record<DeviceKind, ActionDefinitionPublic[]>;
  kinds: Record<DeviceKind, DeviceKindMeta>;
  chassisLayouts: Record<ChassisLayout, ChassisLayoutMeta>;
  unsaved: Record<string, boolean>;
}

export interface ApiResponse<T> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: string;
  needsConfirm?: boolean;
  csrfToken?: string;
}

export interface ActionRunResult {
  title: string;
  commands: string[];
  warning?: string;
  transcript?: string[];
  errors?: Array<{ command: string; message: string }>;
  savedMessage?: string;
  settingsUpdated?: string[];
  unsaved?: boolean;
  disconnected?: boolean;
  message?: string;
}

export interface BackupDiffPayload {
  left: { id: number; label: string; createdAt: string };
  right: { id: number | null; label: string; createdAt: string };
  diff: ConfigDiffResult;
}

export interface BackupRestorePreviewPayload {
  preview: true;
  backup: BackupMetadataDTO;
  commands: string[];
  skippedLines: number;
  warnings: string[];
}

export interface BackupRestoreExecutePayload {
  preview: false;
  backup: BackupMetadataDTO;
  safetyBackup: BackupMetadataDTO | null;
  commandsCount: number;
  transcript: string[];
  errors: Array<{ command: string; message: string }>;
  savedMessage?: string;
}

let cachedCsrfToken = '';
let onUnauthorizedCallback: (() => void) | null = null;

export function registerUnauthorizedHandler(fn: () => void): void {
  onUnauthorizedCallback = fn;
}

function readCookie(name: string): string {
  const match = document.cookie
    .split('; ')
    .find((row) => row.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : '';
}

function getCsrfToken(): string {
  const fromCookie = readCookie('gr_csrf');
  if (fromCookie) {
    cachedCsrfToken = fromCookie;
    return fromCookie;
  }
  return cachedCsrfToken;
}

async function request<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown } = {},
): Promise<ApiResponse<T>> {
  const method = options.method ?? (options.body !== undefined ? 'POST' : 'GET');
  const headers: Record<string, string> = {};

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (method !== 'GET') {
    const token = getCsrfToken();
    if (token) {
      headers['x-csrf-token'] = token;
    }
  }

  try {
    const response = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const json = (await response.json()) as ApiResponse<T>;
    if (json.csrfToken) {
      cachedCsrfToken = json.csrfToken;
    }
    if (response.status === 401 && path !== '/api/auth/login') {
      onUnauthorizedCallback?.();
    }
    return json;
  } catch {
    return {
      ok: false,
      error:
        "L'application ne répond plus. Elle a peut-être été fermée : relancez-la avec l'icône du Bureau.",
    };
  }
}

export const api = {
  authStatus: () => request<AuthStatusDTO>('/api/auth/status'),
  login: (password: string) =>
    request<{ authenticated: boolean }>('/api/auth/login', {
      method: 'POST',
      body: { password },
    }),
  logout: () => request<void>('/api/auth/logout', { method: 'POST', body: {} }),

  getState: () => request<AppStatePayload>('/api/state'),
  updateSettings: (patch: Record<string, unknown>) =>
    request<AppSettingsPublicDTO>('/api/settings', { method: 'PATCH', body: patch }),

  createDevice: (payload: Record<string, unknown>) =>
    request<DevicePublicDTO>('/api/devices', { method: 'POST', body: payload }),
  updateDevice: (id: string, patch: Record<string, unknown>) =>
    request<DevicePublicDTO>(`/api/devices/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    }),
  deleteDevice: (id: string) =>
    request<void>(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getStatus: () =>
    request<{ devices: Record<string, DeviceStatusDTO>; checkedAt: string }>('/api/status'),
  getSerialPorts: () => request<SerialPortDTO[]>('/api/serial-ports'),
  pcPing: (target: string, count = 4) =>
    request<{ ok: boolean; received: number; sent: number; avgMs: number | null; output: string }>(
      '/api/pc-ping',
      { method: 'POST', body: { target, count } },
    ),

  connectTest: (id: string) =>
    request<{ prompt: string; hostname: string; seconds: number }>(
      `/api/devices/${encodeURIComponent(id)}/connect-test`,
      { method: 'POST', body: {} },
    ),
  getOverview: (id: string, cached = false) =>
    request<DeviceOverviewDTO>(
      `/api/devices/${encodeURIComponent(id)}/overview${cached ? '?cached=1' : ''}`,
    ),
  runAction: (
    id: string,
    action: string,
    params: Record<string, unknown>,
    preview = false,
  ) =>
    request<ActionRunResult>(`/api/devices/${encodeURIComponent(id)}/action`, {
      method: 'POST',
      body: { action, params, preview },
    }),
  saveDevice: (id: string) =>
    request<{ message: string }>(`/api/devices/${encodeURIComponent(id)}/save`, {
      method: 'POST',
      body: {},
    }),
  reloadDevice: (id: string, saveFirst: boolean) =>
    request<{ message: string }>(`/api/devices/${encodeURIComponent(id)}/reload`, {
      method: 'POST',
      body: { saveFirst },
    }),
  runCommand: (id: string, command: string, confirmed = false) =>
    request<{ output: string; prompt: string; waiting: boolean }>(
      `/api/devices/${encodeURIComponent(id)}/command`,
      { method: 'POST', body: { command, confirmed } },
    ),
  devicePing: (id: string, target: string) =>
    request<PingResultDTO>(`/api/devices/${encodeURIComponent(id)}/ping`, {
      method: 'POST',
      body: { target },
    }),
  deviceTraceroute: (id: string, target: string) =>
    request<TracerouteResultDTO>(`/api/devices/${encodeURIComponent(id)}/traceroute`, {
      method: 'POST',
      body: { target },
    }),
  getNeighbors: (id: string) =>
    request<{ output: string; neighbors: CdpNeighborDTO[] }>(
      `/api/devices/${encodeURIComponent(id)}/neighbors`,
    ),
  getRunningConfig: (id: string) =>
    request<{ config: string }>(`/api/devices/${encodeURIComponent(id)}/running-config`),

  createBackup: (id: string) =>
    request<BackupMetadataDTO>(`/api/devices/${encodeURIComponent(id)}/backup`, {
      method: 'POST',
      body: {},
    }),
  listBackups: (params: { page?: number; pageSize?: number; deviceId?: string }) => {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params.deviceId) qs.set('deviceId', params.deviceId);
    return request<PaginatedResult<BackupMetadataDTO>>(`/api/backups?${qs.toString()}`);
  },
  getBackupContent: (backupId: number) =>
    request<{ backup: BackupMetadataDTO; content: string }>(`/api/backups/${backupId}`),
  deleteBackup: (backupId: number) =>
    request<void>(`/api/backups/${backupId}`, { method: 'DELETE' }),
  diffBackups: (params: { leftId: number; rightId?: number; againstRunning?: boolean }) => {
    const qs = new URLSearchParams({ leftId: String(params.leftId) });
    if (params.rightId) qs.set('rightId', String(params.rightId));
    if (params.againstRunning) qs.set('againstRunning', 'true');
    return request<BackupDiffPayload>(`/api/backups/diff?${qs.toString()}`);
  },
  restoreBackup: (
    backupId: number,
    options: { preview: boolean; confirmed: boolean; backupBeforeRestore: boolean },
  ) =>
    request<BackupRestorePreviewPayload | BackupRestoreExecutePayload>(
      `/api/backups/${backupId}/restore`,
      { method: 'POST', body: options },
    ),
  openBackupFolder: () =>
    request<void>('/api/backups/open-folder', { method: 'POST', body: {} }),

  runDiagnostic: () =>
    request<DiagnosticReportDTO>('/api/diagnostic', { method: 'POST', body: {} }),

  getTopology: (cached = false) =>
    request<NetworkTopologyDTO>(`/api/topology${cached ? '?cached=1' : ''}`),
  saveEndpointAlias: (payload: {
    mac: string;
    label: string;
    icon: EndpointIcon;
    notes: string;
    panelUrl: string;
  }) =>
    request<EndpointAliasDTO>('/api/topology/aliases', {
      method: 'PUT',
      body: payload,
    }),
  deleteEndpointAlias: (mac: string) =>
    request<void>(`/api/topology/aliases/${encodeURIComponent(mac)}`, {
      method: 'DELETE',
    }),

  getDevicePoe: (id: string) =>
    request<DevicePoeSummaryDTO>(`/api/devices/${encodeURIComponent(id)}/poe`),
  getDeviceDhcp: (id: string) =>
    request<DeviceDhcpInfoDTO>(`/api/devices/${encodeURIComponent(id)}/dhcp`),
  clearDhcpBinding: (id: string, ip: string) =>
    request<void>(
      `/api/devices/${encodeURIComponent(id)}/dhcp/bindings/${encodeURIComponent(ip)}`,
      { method: 'DELETE' },
    ),

  sendWol: (mac: string, ip?: string) =>
    request<{ mac: string; targets: string[]; demoMode: boolean; message: string }>('/api/wol', {
      method: 'POST',
      body: { mac, ip: ip ?? '' },
    }),

  getIpam: () => request<IpamPlanDTO>('/api/ipam'),

  getMonitor: () => request<MonitorDashboardDTO>('/api/monitor'),
  updateMonitorConfig: (patch: Record<string, unknown>) =>
    request<MonitorConfigPublicDTO>('/api/monitor/config', { method: 'PATCH', body: patch }),
  addMonitorTarget: (payload: {
    name: string;
    host: string;
    kind: MonitorTargetKind;
    enabled: boolean;
  }) =>
    request<{ id: string; name: string; host: string; kind: MonitorTargetKind; enabled: boolean }>(
      '/api/monitor/targets',
      { method: 'POST', body: payload },
    ),
  deleteMonitorTarget: (id: string) =>
    request<void>(`/api/monitor/targets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  runMonitorCheckNow: () =>
    request<MonitorDashboardDTO>('/api/monitor/check-now', { method: 'POST', body: {} }),
  sendMonitorTestAlert: () =>
    request<{ sent: boolean; channels: string[]; message: string }>('/api/monitor/test-alert', {
      method: 'POST',
      body: {},
    }),

  getDiscordBot: () => request<DiscordBotDashboardDTO>('/api/discord-bot'),
  updateDiscordBotConfig: (patch: Record<string, unknown>) =>
    request<DiscordBotDashboardDTO>('/api/discord-bot/config', { method: 'PATCH', body: patch }),
  reconnectDiscordBot: () =>
    request<DiscordBotDashboardDTO>('/api/discord-bot/reconnect', { method: 'POST', body: {} }),

  listJournal: (params: {
    page?: number;
    pageSize?: number;
    deviceId?: string;
    status?: 'all' | 'ok' | 'error';
    search?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params.deviceId) qs.set('deviceId', params.deviceId);
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.search) qs.set('search', params.search);
    return request<PaginatedResult<JournalEntryDTO>>(`/api/journal?${qs.toString()}`);
  },

  shutdown: () => request<void>('/api/shutdown', { method: 'POST', body: {} }),
};
