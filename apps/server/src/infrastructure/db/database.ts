import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  DEVICE_KINDS,
  type ChassisLayout,
  type ConnectionMethod,
  type DeviceKind,
  type DevicePublicDTO,
  type DiscordBotConfigPublicDTO,
  type EndpointAliasDTO,
  type EndpointIcon,
  type JournalEntryDTO,
  type MonitorCheckPointDTO,
  type MonitorConfigPublicDTO,
  type MonitorEventDTO,
  type MonitorTargetKind,
  type PaginatedResult,
} from '@gr/shared';
import { ConflictError, NotFoundError } from '../../domain/errors.js';
import type {
  DecryptedDevice,
  SecretVault,
  StoredBackup,
  StoredDevice,
  StoredSettings,
} from '../../domain/ports.js';
import { migrateUp } from './migrations.js';

interface DeviceRow {
  id: string;
  name: string;
  type: DeviceKind;
  chassis_layout: ChassisLayout;
  method: ConnectionMethod;
  host: string;
  port: number;
  com_port: string;
  baud: number;
  username: string;
  password_enc: string;
  enable_password_enc: string;
  ssh_legacy_algorithms: number;
  position_order: number;
  created_at: string;
  updated_at: string;
}

interface SettingsRow {
  demo_mode: number;
  auto_save: number;
  auto_backup: number;
  lan_access_enabled: number;
  lan_password_hash: string;
  updated_at: string;
}

interface BackupRow {
  id: number;
  device_id: string;
  device_name: string;
  filename: string;
  file_path: string;
  size_bytes: number;
  sha256: string;
  is_auto: number;
  is_demo: number;
  created_at: string;
}

interface JournalRow {
  id: number;
  created_at: string;
  device_id: string;
  device_name: string;
  title: string;
  ok: number;
  message: string;
  commands_json: string;
  demo: number;
}

interface EndpointAliasRow {
  mac: string;
  label: string;
  icon: EndpointIcon;
  notes: string;
  panel_url: string;
  updated_at: string;
}

interface MonitorConfigRow {
  enabled: number;
  interval_seconds: number;
  discord_webhook_enc: string;
  telegram_token_enc: string;
  telegram_chat_id: string;
  notify_on_down: number;
  notify_on_recovery: number;
  updated_at: string;
}

export interface StoredMonitorConfig {
  enabled: boolean;
  intervalSeconds: number;
  discordWebhookUrl: string;
  telegramBotToken: string;
  telegramChatId: string;
  notifyOnDown: boolean;
  notifyOnRecovery: boolean;
}

export interface StoredMonitorTarget {
  id: string;
  name: string;
  host: string;
  kind: MonitorTargetKind;
  enabled: boolean;
  managedDeviceId: string | null;
  createdAt: string;
}

interface DiscordBotConfigRow {
  enabled: number;
  bot_token_enc: string;
  guild_id: string;
  allowed_user_ids: string;
  allowed_channel_id: string;
  allow_control_commands: number;
  updated_at: string;
}

export interface StoredDiscordBotConfig {
  enabled: boolean;
  botToken: string;
  guildId: string;
  allowedUserIds: string;
  allowedChannelId: string;
  allowControlCommands: boolean;
}

interface MonitorTargetRow {
  id: string;
  name: string;
  host: string;
  kind: MonitorTargetKind;
  enabled: number;
  managed_device_id: string | null;
  created_at: string;
}

interface MonitorCheckRow {
  ok: number;
  latency_ms: number | null;
  checked_at: string;
}

interface MonitorEventRow {
  id: number;
  target_id: string;
  target_name: string;
  host: string;
  status: 'up' | 'down';
  message: string;
  notified: number;
  created_at: string;
}

function mapDeviceRow(row: DeviceRow): StoredDevice {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    chassisLayout: row.chassis_layout,
    method: row.method,
    host: row.host,
    port: Number(row.port),
    comPort: row.com_port,
    baud: Number(row.baud),
    username: row.username,
    passwordEnc: row.password_enc,
    enablePasswordEnc: row.enable_password_enc,
    sshLegacyAlgorithms: Boolean(row.ssh_legacy_algorithms),
    positionOrder: Number(row.position_order),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toPublicDevice(d: StoredDevice): DevicePublicDTO {
  return {
    id: d.id,
    name: d.name,
    type: d.type,
    chassisLayout: d.chassisLayout,
    method: d.method,
    host: d.host,
    port: d.port,
    comPort: d.comPort,
    baud: d.baud,
    username: d.username,
    hasPassword: Boolean(d.passwordEnc),
    hasEnablePassword: Boolean(d.enablePasswordEnc),
    sshLegacyAlgorithms: d.sshLegacyAlgorithms,
    positionOrder: d.positionOrder,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

export interface CreateDeviceInput {
  id?: string;
  name: string;
  type: DeviceKind;
  chassisLayout?: ChassisLayout;
  method: ConnectionMethod;
  host: string;
  port: number;
  comPort: string;
  baud: number;
  username: string;
  password: string;
  enablePassword: string;
  sshLegacyAlgorithms: boolean;
  positionOrder?: number;
}

export interface UpdateDeviceInput {
  name?: string;
  type?: DeviceKind;
  chassisLayout?: ChassisLayout;
  method?: ConnectionMethod;
  host?: string;
  port?: number;
  comPort?: string;
  baud?: number;
  username?: string;
  password?: string;
  clearPassword?: boolean;
  enablePassword?: string;
  clearEnablePassword?: boolean;
  sshLegacyAlgorithms?: boolean;
  positionOrder?: number;
}

export interface UpdateSettingsInput {
  demoMode?: boolean;
  autoSave?: boolean;
  autoBackup?: boolean;
  lanAccessEnabled?: boolean;
  lanPasswordHash?: string;
}

export interface InsertBackupInput {
  deviceId: string;
  deviceName: string;
  filename: string;
  filePath: string;
  sizeBytes: number;
  sha256: string;
  isAuto: boolean;
  isDemo: boolean;
}

export interface InsertJournalInput {
  deviceId: string;
  deviceName: string;
  title: string;
  ok: boolean;
  message: string;
  commands: string[];
  demo: boolean;
}

export class AppDatabase {
  readonly db: DatabaseSync;
  private readonly vault: SecretVault;

  constructor(dbPath: string, vault: SecretVault) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.vault = vault;
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    migrateUp(this.db);
  }

  close(): void {
    this.db.close();
  }

  // --- Settings -------------------------------------------------------------
  getSettings(): StoredSettings {
    const row = this.db
      .prepare('SELECT demo_mode, auto_save, auto_backup, lan_access_enabled, lan_password_hash, updated_at FROM app_settings WHERE id = 1')
      .get() as SettingsRow | undefined;
    if (!row) {
      throw new Error('Paramètres système non initialisés.');
    }
    return {
      demoMode: Boolean(row.demo_mode),
      autoSave: Boolean(row.auto_save),
      autoBackup: Boolean(row.auto_backup),
      lanAccessEnabled: Boolean(row.lan_access_enabled),
      lanPasswordHash: row.lan_password_hash,
      updatedAt: row.updated_at,
    };
  }

  updateSettings(patch: UpdateSettingsInput): StoredSettings {
    const cur = this.getSettings();
    const next = {
      demoMode: patch.demoMode ?? cur.demoMode,
      autoSave: patch.autoSave ?? cur.autoSave,
      autoBackup: patch.autoBackup ?? cur.autoBackup,
      lanAccessEnabled: patch.lanAccessEnabled ?? cur.lanAccessEnabled,
      lanPasswordHash: patch.lanPasswordHash ?? cur.lanPasswordHash,
    };
    this.db
      .prepare(
        `UPDATE app_settings
         SET demo_mode = ?, auto_save = ?, auto_backup = ?, lan_access_enabled = ?, lan_password_hash = ?, updated_at = datetime('now')
         WHERE id = 1`,
      )
      .run(
        next.demoMode ? 1 : 0,
        next.autoSave ? 1 : 0,
        next.autoBackup ? 1 : 0,
        next.lanAccessEnabled ? 1 : 0,
        next.lanPasswordHash,
      );
    return this.getSettings();
  }

  // --- Devices --------------------------------------------------------------
  listDevices(): StoredDevice[] {
    const rows = this.db
      .prepare('SELECT * FROM devices ORDER BY position_order ASC, created_at ASC, id ASC')
      .all() as unknown as DeviceRow[];
    return rows.map(mapDeviceRow);
  }

  getDevice(id: string): StoredDevice {
    const row = this.db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as
      | DeviceRow
      | undefined;
    if (!row) {
      throw new NotFoundError(`Appareil introuvable : ${id}`);
    }
    return mapDeviceRow(row);
  }

  getDecryptedDevice(id: string): DecryptedDevice {
    const dev = this.getDevice(id);
    return {
      ...dev,
      password: this.vault.unprotect(dev.passwordEnc),
      enablePassword: this.vault.unprotect(dev.enablePasswordEnc),
    };
  }

  createDevice(input: CreateDeviceInput): StoredDevice {
    const id = input.id || this.generateDeviceId(input.name);
    const existing = this.db.prepare('SELECT id FROM devices WHERE id = ?').get(id);
    if (existing) {
      throw new ConflictError(`Un appareil avec l'identifiant « ${id} » existe déjà.`);
    }

    const maxOrderRow = this.db
      .prepare('SELECT COALESCE(MAX(position_order), -1) AS max_order FROM devices')
      .get() as { max_order: number };
    const order = input.positionOrder ?? Number(maxOrderRow.max_order) + 1;
    const chassis = input.chassisLayout ?? DEVICE_KINDS[input.type].defaultChassis;

    this.db
      .prepare(
        `INSERT INTO devices (
          id, name, type, chassis_layout, method, host, port, com_port, baud,
          username, password_enc, enable_password_enc, ssh_legacy_algorithms, position_order,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
      )
      .run(
        id,
        input.name,
        input.type,
        chassis,
        input.method,
        input.host,
        input.port,
        input.comPort,
        input.baud,
        input.username,
        this.vault.protect(input.password),
        this.vault.protect(input.enablePassword),
        input.sshLegacyAlgorithms ? 1 : 0,
        order,
      );

    return this.getDevice(id);
  }

  updateDevice(id: string, patch: UpdateDeviceInput): StoredDevice {
    const cur = this.getDevice(id);
    const nextType = patch.type ?? cur.type;
    const nextChassis =
      patch.chassisLayout ??
      (patch.type && patch.type !== cur.type
        ? DEVICE_KINDS[nextType].defaultChassis
        : cur.chassisLayout);

    let passwordEnc = cur.passwordEnc;
    if (patch.clearPassword) {
      passwordEnc = '';
    } else if (patch.password !== undefined && patch.password !== '') {
      passwordEnc = this.vault.protect(patch.password);
    }

    let enablePasswordEnc = cur.enablePasswordEnc;
    if (patch.clearEnablePassword) {
      enablePasswordEnc = '';
    } else if (patch.enablePassword !== undefined && patch.enablePassword !== '') {
      enablePasswordEnc = this.vault.protect(patch.enablePassword);
    }

    this.db
      .prepare(
        `UPDATE devices
         SET name = ?, type = ?, chassis_layout = ?, method = ?, host = ?, port = ?,
             com_port = ?, baud = ?, username = ?, password_enc = ?, enable_password_enc = ?,
             ssh_legacy_algorithms = ?, position_order = ?, updated_at = datetime('now')
         WHERE id = ?`,
      )
      .run(
        patch.name ?? cur.name,
        nextType,
        nextChassis,
        patch.method ?? cur.method,
        patch.host ?? cur.host,
        patch.port ?? cur.port,
        patch.comPort ?? cur.comPort,
        patch.baud ?? cur.baud,
        patch.username ?? cur.username,
        passwordEnc,
        enablePasswordEnc,
        (patch.sshLegacyAlgorithms ?? cur.sshLegacyAlgorithms) ? 1 : 0,
        patch.positionOrder ?? cur.positionOrder,
        id,
      );

    return this.getDevice(id);
  }

  deleteDevice(id: string): void {
    const res = this.db.prepare('DELETE FROM devices WHERE id = ?').run(id);
    if (res.changes === 0) {
      throw new NotFoundError(`Appareil introuvable : ${id}`);
    }
  }

  private generateDeviceId(name: string): string {
    const base = name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 22) || 'appareil';

    let candidate = base.length >= 2 ? base : `dev-${base}`;
    let counter = 2;
    while (this.db.prepare('SELECT id FROM devices WHERE id = ?').get(candidate)) {
      candidate = `${base}-${counter}`;
      counter += 1;
    }
    return candidate;
  }

  // --- Backups --------------------------------------------------------------
  insertBackup(input: InsertBackupInput): StoredBackup {
    const info = this.db
      .prepare(
        `INSERT INTO backups (
          device_id, device_name, filename, file_path, size_bytes, sha256, is_auto, is_demo, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      )
      .run(
        input.deviceId,
        input.deviceName,
        input.filename,
        input.filePath,
        input.sizeBytes,
        input.sha256,
        input.isAuto ? 1 : 0,
        input.isDemo ? 1 : 0,
      );
    return this.getBackup(Number(info.lastInsertRowid));
  }

  getBackup(id: number): StoredBackup {
    const row = this.db.prepare('SELECT * FROM backups WHERE id = ?').get(id) as
      | BackupRow
      | undefined;
    if (!row) {
      throw new NotFoundError(`Sauvegarde introuvable (#${id}).`);
    }
    return this.mapBackupRow(row);
  }

  listBackups(params: {
    page: number;
    pageSize: number;
    deviceId?: string;
  }): PaginatedResult<StoredBackup> {
    const where: string[] = [];
    const args: SQLInputValue[] = [];
    if (params.deviceId) {
      where.push('device_id = ?');
      args.push(params.deviceId);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM backups ${whereSql}`)
      .get(...args) as { cnt: number };
    const total = Number(countRow.cnt);
    const offset = (params.page - 1) * params.pageSize;

    const rows = this.db
      .prepare(`SELECT * FROM backups ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...args, params.pageSize, offset) as unknown as BackupRow[];

    return {
      items: rows.map((r) => this.mapBackupRow(r)),
      total,
      page: params.page,
      pageSize: params.pageSize,
      totalPages: Math.max(1, Math.ceil(total / params.pageSize)),
    };
  }

  getLatestRealBackupTime(deviceId: string): Date | null {
    const row = this.db
      .prepare(
        'SELECT created_at FROM backups WHERE device_id = ? AND is_demo = 0 ORDER BY created_at DESC LIMIT 1',
      )
      .get(deviceId) as { created_at: string } | undefined;
    if (!row) {
      return null;
    }
    return new Date(`${row.created_at.replace(' ', 'T')}Z`);
  }

  pruneOldBackups(deviceId: string, keepCount: number): StoredBackup[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM backups WHERE device_id = ? ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET ?`,
      )
      .all(deviceId, keepCount) as unknown as BackupRow[];

    if (rows.length === 0) {
      return [];
    }

    const removed = rows.map((r) => this.mapBackupRow(r));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const del = this.db.prepare('DELETE FROM backups WHERE id = ?');
      for (const item of removed) {
        del.run(item.id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return removed;
  }

  deleteBackup(id: number): StoredBackup {
    const item = this.getBackup(id);
    this.db.prepare('DELETE FROM backups WHERE id = ?').run(id);
    return item;
  }

  private mapBackupRow(row: BackupRow): StoredBackup {
    return {
      id: Number(row.id),
      deviceId: row.device_id,
      deviceName: row.device_name,
      filename: row.filename,
      filePath: row.file_path,
      sizeBytes: Number(row.size_bytes),
      sha256: row.sha256,
      isAuto: Boolean(row.is_auto),
      isDemo: Boolean(row.is_demo),
      createdAt: row.created_at,
    };
  }

  // --- Journal --------------------------------------------------------------
  insertJournal(input: InsertJournalInput): JournalEntryDTO {
    const info = this.db
      .prepare(
        `INSERT INTO journal_entries (
          created_at, device_id, device_name, title, ok, message, commands_json, demo
        ) VALUES (datetime('now'), ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.deviceId,
        input.deviceName,
        input.title,
        input.ok ? 1 : 0,
        input.message,
        JSON.stringify(input.commands),
        input.demo ? 1 : 0,
      );

    const row = this.db
      .prepare('SELECT * FROM journal_entries WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as unknown as JournalRow;
    return this.mapJournalRow(row);
  }

  listJournal(params: {
    page: number;
    pageSize: number;
    deviceId?: string;
    status?: 'all' | 'ok' | 'error';
    search?: string;
  }): PaginatedResult<JournalEntryDTO> {
    const where: string[] = [];
    const args: SQLInputValue[] = [];

    if (params.deviceId) {
      where.push('device_id = ?');
      args.push(params.deviceId);
    }
    if (params.status === 'ok') {
      where.push('ok = 1');
    } else if (params.status === 'error') {
      where.push('ok = 0');
    }
    if (params.search) {
      const pattern = `%${params.search}%`;
      where.push('(title LIKE ? OR message LIKE ? OR commands_json LIKE ? OR device_name LIKE ?)');
      args.push(pattern, pattern, pattern, pattern);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM journal_entries ${whereSql}`)
      .get(...args) as { cnt: number };
    const total = Number(countRow.cnt);
    const offset = (params.page - 1) * params.pageSize;

    const rows = this.db
      .prepare(
        `SELECT * FROM journal_entries ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      )
      .all(...args, params.pageSize, offset) as unknown as JournalRow[];

    return {
      items: rows.map((r) => this.mapJournalRow(r)),
      total,
      page: params.page,
      pageSize: params.pageSize,
      totalPages: Math.max(1, Math.ceil(total / params.pageSize)),
    };
  }

  private mapJournalRow(row: JournalRow): JournalEntryDTO {
    let commands: string[] = [];
    try {
      const parsed = JSON.parse(row.commands_json);
      if (Array.isArray(parsed)) {
        commands = parsed.map((c) => String(c));
      }
    } catch {
      commands = [];
    }
    return {
      id: Number(row.id),
      createdAt: row.created_at,
      deviceId: row.device_id,
      deviceName: row.device_name,
      title: row.title,
      ok: Boolean(row.ok),
      message: row.message,
      commands,
      demo: Boolean(row.demo),
    };
  }

  // --- Endpoint Aliases (Topology custom names & icons) ---------------------
  listEndpointAliases(): Map<string, EndpointAliasDTO> {
    const rows = this.db
      .prepare('SELECT mac, label, icon, notes, panel_url, updated_at FROM endpoint_aliases ORDER BY mac ASC')
      .all() as unknown as EndpointAliasRow[];
    const map = new Map<string, EndpointAliasDTO>();
    for (const r of rows) {
      map.set(r.mac, {
        mac: r.mac,
        label: r.label,
        icon: r.icon,
        notes: r.notes,
        panelUrl: r.panel_url,
        updatedAt: r.updated_at,
      });
    }
    return map;
  }

  upsertEndpointAlias(input: {
    mac: string;
    label: string;
    icon: EndpointIcon;
    notes: string;
    panelUrl: string;
  }): EndpointAliasDTO {
    this.db
      .prepare(
        `INSERT INTO endpoint_aliases (mac, label, icon, notes, panel_url, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(mac) DO UPDATE SET
           label = excluded.label,
           icon = excluded.icon,
           notes = excluded.notes,
           panel_url = excluded.panel_url,
           updated_at = datetime('now')`,
      )
      .run(input.mac, input.label, input.icon, input.notes, input.panelUrl);

    const row = this.db
      .prepare('SELECT mac, label, icon, notes, panel_url, updated_at FROM endpoint_aliases WHERE mac = ?')
      .get(input.mac) as unknown as EndpointAliasRow;
    return {
      mac: row.mac,
      label: row.label,
      icon: row.icon,
      notes: row.notes,
      panelUrl: row.panel_url,
      updatedAt: row.updated_at,
    };
  }

  deleteEndpointAlias(mac: string): void {
    this.db.prepare('DELETE FROM endpoint_aliases WHERE mac = ?').run(mac);
  }

  // --- Monitoring 24/7 ------------------------------------------------------
  getMonitorConfig(): StoredMonitorConfig {
    const row = this.db
      .prepare('SELECT * FROM monitor_config WHERE id = 1')
      .get() as unknown as MonitorConfigRow | undefined;
    if (!row) {
      return {
        enabled: true,
        intervalSeconds: 60,
        discordWebhookUrl: '',
        telegramBotToken: '',
        telegramChatId: '',
        notifyOnDown: true,
        notifyOnRecovery: true,
      };
    }
    return {
      enabled: Boolean(row.enabled),
      intervalSeconds: Number(row.interval_seconds),
      discordWebhookUrl: this.vault.unprotect(row.discord_webhook_enc),
      telegramBotToken: this.vault.unprotect(row.telegram_token_enc),
      telegramChatId: row.telegram_chat_id,
      notifyOnDown: Boolean(row.notify_on_down),
      notifyOnRecovery: Boolean(row.notify_on_recovery),
    };
  }

  toPublicMonitorConfig(cfg: StoredMonitorConfig): MonitorConfigPublicDTO {
    return {
      enabled: cfg.enabled,
      intervalSeconds: cfg.intervalSeconds,
      hasDiscordWebhook: Boolean(cfg.discordWebhookUrl),
      hasTelegramToken: Boolean(cfg.telegramBotToken),
      telegramChatId: cfg.telegramChatId,
      notifyOnDown: cfg.notifyOnDown,
      notifyOnRecovery: cfg.notifyOnRecovery,
    };
  }

  updateMonitorConfig(patch: {
    enabled?: boolean;
    intervalSeconds?: number;
    discordWebhookUrl?: string;
    clearDiscordWebhook?: boolean;
    telegramBotToken?: string;
    clearTelegramToken?: boolean;
    telegramChatId?: string;
    notifyOnDown?: boolean;
    notifyOnRecovery?: boolean;
  }): StoredMonitorConfig {
    const row = this.db
      .prepare('SELECT * FROM monitor_config WHERE id = 1')
      .get() as unknown as MonitorConfigRow;

    let discordEnc = row.discord_webhook_enc;
    if (patch.clearDiscordWebhook) {
      discordEnc = '';
    } else if (patch.discordWebhookUrl !== undefined && patch.discordWebhookUrl !== '') {
      discordEnc = this.vault.protect(patch.discordWebhookUrl);
    }

    let telegramEnc = row.telegram_token_enc;
    if (patch.clearTelegramToken) {
      telegramEnc = '';
    } else if (patch.telegramBotToken !== undefined && patch.telegramBotToken !== '') {
      telegramEnc = this.vault.protect(patch.telegramBotToken);
    }

    this.db
      .prepare(
        `UPDATE monitor_config
         SET enabled = ?, interval_seconds = ?, discord_webhook_enc = ?, telegram_token_enc = ?,
             telegram_chat_id = ?, notify_on_down = ?, notify_on_recovery = ?, updated_at = datetime('now')
         WHERE id = 1`,
      )
      .run(
        (patch.enabled ?? Boolean(row.enabled)) ? 1 : 0,
        patch.intervalSeconds ?? Number(row.interval_seconds),
        discordEnc,
        telegramEnc,
        patch.telegramChatId ?? row.telegram_chat_id,
        (patch.notifyOnDown ?? Boolean(row.notify_on_down)) ? 1 : 0,
        (patch.notifyOnRecovery ?? Boolean(row.notify_on_recovery)) ? 1 : 0,
      );
    return this.getMonitorConfig();
  }

  listMonitorTargets(): StoredMonitorTarget[] {
    const rows = this.db
      .prepare('SELECT * FROM monitor_targets ORDER BY created_at ASC, id ASC')
      .all() as unknown as MonitorTargetRow[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      host: r.host,
      kind: r.kind,
      enabled: Boolean(r.enabled),
      managedDeviceId: r.managed_device_id,
      createdAt: r.created_at,
    }));
  }

  upsertMonitorTarget(input: {
    id?: string;
    name: string;
    host: string;
    kind: MonitorTargetKind;
    enabled: boolean;
    managedDeviceId?: string | null;
  }): StoredMonitorTarget {
    const id =
      input.id ??
      `${input.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 20) || 'cible'}-${Math.random().toString(36).slice(2, 6)}`;

    this.db
      .prepare(
        `INSERT INTO monitor_targets (id, name, host, kind, enabled, managed_device_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           host = excluded.host,
           kind = excluded.kind,
           enabled = excluded.enabled,
           managed_device_id = excluded.managed_device_id`,
      )
      .run(
        id,
        input.name,
        input.host,
        input.kind,
        input.enabled ? 1 : 0,
        input.managedDeviceId ?? null,
      );

    const row = this.db
      .prepare('SELECT * FROM monitor_targets WHERE id = ?')
      .get(id) as unknown as MonitorTargetRow;
    return {
      id: row.id,
      name: row.name,
      host: row.host,
      kind: row.kind,
      enabled: Boolean(row.enabled),
      managedDeviceId: row.managed_device_id,
      createdAt: row.created_at,
    };
  }

  deleteMonitorTarget(id: string): void {
    const res = this.db.prepare('DELETE FROM monitor_targets WHERE id = ?').run(id);
    if (res.changes === 0) {
      throw new NotFoundError(`Cible de surveillance introuvable : ${id}`);
    }
  }

  insertMonitorCheck(targetId: string, ok: boolean, latencyMs: number | null): void {
    this.db
      .prepare(
        `INSERT INTO monitor_checks (target_id, ok, latency_ms, checked_at)
         VALUES (?, ?, ?, datetime('now'))`,
      )
      .run(targetId, ok ? 1 : 0, latencyMs);

    // Keep at most 400 recent checks per target so DB stays tiny over 24/7 operation
    this.db
      .prepare(
        `DELETE FROM monitor_checks
         WHERE target_id = ? AND id NOT IN (
           SELECT id FROM monitor_checks WHERE target_id = ? ORDER BY id DESC LIMIT 400
         )`,
      )
      .run(targetId, targetId);
  }

  getMonitorHistory(targetId: string, limit = 30): MonitorCheckPointDTO[] {
    const rows = this.db
      .prepare(
        `SELECT ok, latency_ms, checked_at FROM monitor_checks
         WHERE target_id = ? ORDER BY id DESC LIMIT ?`,
      )
      .all(targetId, limit) as unknown as MonitorCheckRow[];
    return rows
      .reverse()
      .map((r) => ({
        ok: Boolean(r.ok),
        latencyMs: r.latency_ms !== null ? Number(r.latency_ms) : null,
        checkedAt: r.checked_at,
      }));
  }

  getMonitorUptime24h(targetId: string): number | null {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total, SUM(ok) AS ok_count FROM monitor_checks
         WHERE target_id = ? AND checked_at >= datetime('now', '-24 hours')`,
      )
      .get(targetId) as { total: number; ok_count: number | null };
    const total = Number(row.total);
    if (total === 0) return null;
    const okCount = Number(row.ok_count ?? 0);
    return Math.round((okCount / total) * 1000) / 10;
  }

  insertMonitorEvent(input: {
    targetId: string;
    targetName: string;
    host: string;
    status: 'up' | 'down';
    message: string;
    notified: boolean;
  }): MonitorEventDTO {
    const info = this.db
      .prepare(
        `INSERT INTO monitor_events (target_id, target_name, host, status, message, notified, created_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`,
      )
      .run(
        input.targetId,
        input.targetName,
        input.host,
        input.status,
        input.message,
        input.notified ? 1 : 0,
      );
    const row = this.db
      .prepare('SELECT * FROM monitor_events WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as unknown as MonitorEventRow;
    return {
      id: Number(row.id),
      targetId: row.target_id,
      targetName: row.target_name,
      host: row.host,
      status: row.status,
      message: row.message,
      notified: Boolean(row.notified),
      createdAt: row.created_at,
    };
  }

  listMonitorEvents(limit = 30): MonitorEventDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM monitor_events ORDER BY id DESC LIMIT ?')
      .all(limit) as unknown as MonitorEventRow[];
    return rows.map((r) => ({
      id: Number(r.id),
      targetId: r.target_id,
      targetName: r.target_name,
      host: r.host,
      status: r.status,
      message: r.message,
      notified: Boolean(r.notified),
      createdAt: r.created_at,
    }));
  }

  // --- Discord Bot Configuration --------------------------------------------
  getDiscordBotConfig(): StoredDiscordBotConfig {
    const row = this.db
      .prepare('SELECT * FROM discord_bot_config WHERE id = 1')
      .get() as unknown as DiscordBotConfigRow | undefined;
    if (!row) {
      return {
        enabled: false,
        botToken: '',
        guildId: '',
        allowedUserIds: '',
        allowedChannelId: '',
        allowControlCommands: true,
      };
    }
    return {
      enabled: Boolean(row.enabled),
      botToken: this.vault.unprotect(row.bot_token_enc),
      guildId: row.guild_id,
      allowedUserIds: row.allowed_user_ids,
      allowedChannelId: row.allowed_channel_id,
      allowControlCommands: Boolean(row.allow_control_commands),
    };
  }

  toPublicDiscordBotConfig(cfg: StoredDiscordBotConfig): DiscordBotConfigPublicDTO {
    return {
      enabled: cfg.enabled,
      hasBotToken: Boolean(cfg.botToken),
      guildId: cfg.guildId,
      allowedUserIds: cfg.allowedUserIds,
      allowedChannelId: cfg.allowedChannelId,
      allowControlCommands: cfg.allowControlCommands,
    };
  }

  updateDiscordBotConfig(patch: {
    enabled?: boolean;
    botToken?: string;
    clearBotToken?: boolean;
    guildId?: string;
    allowedUserIds?: string;
    allowedChannelId?: string;
    allowControlCommands?: boolean;
  }): StoredDiscordBotConfig {
    const row = this.db
      .prepare('SELECT * FROM discord_bot_config WHERE id = 1')
      .get() as unknown as DiscordBotConfigRow;

    let tokenEnc = row.bot_token_enc;
    if (patch.clearBotToken) {
      tokenEnc = '';
    } else if (patch.botToken !== undefined && patch.botToken !== '') {
      tokenEnc = this.vault.protect(patch.botToken);
    }

    const normalizedUsers =
      patch.allowedUserIds !== undefined
        ? patch.allowedUserIds
            .split(/[\s,;]+/)
            .filter(Boolean)
            .join(', ')
        : row.allowed_user_ids;

    this.db
      .prepare(
        `UPDATE discord_bot_config
         SET enabled = ?, bot_token_enc = ?, guild_id = ?, allowed_user_ids = ?,
             allowed_channel_id = ?, allow_control_commands = ?, updated_at = datetime('now')
         WHERE id = 1`,
      )
      .run(
        (patch.enabled ?? Boolean(row.enabled)) ? 1 : 0,
        tokenEnc,
        patch.guildId ?? row.guild_id,
        normalizedUsers,
        patch.allowedChannelId ?? row.allowed_channel_id,
        (patch.allowControlCommands ?? Boolean(row.allow_control_commands)) ? 1 : 0,
      );
    return this.getDiscordBotConfig();
  }
}
