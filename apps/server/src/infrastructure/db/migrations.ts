import type { DatabaseSync } from 'node:sqlite';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly up: string;
  readonly down: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: '001_initial_schema',
    up: `
      CREATE TABLE IF NOT EXISTS app_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        demo_mode INTEGER NOT NULL DEFAULT 1,
        auto_save INTEGER NOT NULL DEFAULT 1,
        auto_backup INTEGER NOT NULL DEFAULT 1,
        lan_access_enabled INTEGER NOT NULL DEFAULT 0,
        lan_password_hash TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('ios_router', 'cat1900', 'ios_switch')),
        chassis_layout TEXT NOT NULL DEFAULT 'generic',
        method TEXT NOT NULL CHECK (method IN ('telnet', 'ssh', 'serial')),
        host TEXT NOT NULL DEFAULT '',
        port INTEGER NOT NULL DEFAULT 23,
        com_port TEXT NOT NULL DEFAULT '',
        baud INTEGER NOT NULL DEFAULT 9600,
        username TEXT NOT NULL DEFAULT '',
        password_enc TEXT NOT NULL DEFAULT '',
        enable_password_enc TEXT NOT NULL DEFAULT '',
        ssh_legacy_algorithms INTEGER NOT NULL DEFAULT 1,
        position_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_devices_position ON devices (position_order ASC, id ASC);

      CREATE TABLE IF NOT EXISTS backups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT NOT NULL,
        device_name TEXT NOT NULL,
        filename TEXT NOT NULL UNIQUE,
        file_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        is_auto INTEGER NOT NULL DEFAULT 0,
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_backups_device_created ON backups (device_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_backups_created ON backups (created_at DESC);

      CREATE TABLE IF NOT EXISTS journal_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        device_id TEXT NOT NULL,
        device_name TEXT NOT NULL,
        title TEXT NOT NULL,
        ok INTEGER NOT NULL DEFAULT 1,
        message TEXT NOT NULL DEFAULT '',
        commands_json TEXT NOT NULL DEFAULT '[]',
        demo INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_journal_created ON journal_entries (created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_journal_device ON journal_entries (device_id);
      CREATE INDEX IF NOT EXISTS idx_journal_ok ON journal_entries (ok);
    `,
    down: `
      DROP TABLE IF EXISTS journal_entries;
      DROP TABLE IF EXISTS backups;
      DROP TABLE IF EXISTS devices;
      DROP TABLE IF EXISTS app_settings;
    `,
  },
  {
    version: 2,
    name: '002_seed_default_fleet',
    up: `
      INSERT OR IGNORE INTO app_settings (
        id, demo_mode, auto_save, auto_backup, lan_access_enabled, lan_password_hash, updated_at
      ) VALUES (
        1, 1, 1, 1, 0, '', datetime('now')
      );

      INSERT OR IGNORE INTO devices (
        id, name, type, chassis_layout, method, host, port, com_port, baud,
        username, password_enc, enable_password_enc, ssh_legacy_algorithms, position_order,
        created_at, updated_at
      ) VALUES
      (
        'router',
        'Routeur Cisco 1921',
        'ios_router',
        'cisco_1921',
        'telnet',
        '192.168.1.1',
        23,
        '',
        9600,
        '',
        '',
        '',
        1,
        0,
        datetime('now'),
        datetime('now')
      ),
      (
        'switch',
        'Switch Catalyst 1900',
        'cat1900',
        'switch_24_2g_2sfp',
        'telnet',
        '192.168.1.2',
        23,
        '',
        9600,
        '',
        '',
        '',
        1,
        1,
        datetime('now'),
        datetime('now')
      );
    `,
    down: `
      DELETE FROM devices WHERE id IN ('router', 'switch');
      DELETE FROM app_settings WHERE id = 1;
    `,
  },
  {
    version: 3,
    name: '003_allow_cisco_smb_device_type',
    up: `
      PRAGMA foreign_keys = OFF;
      CREATE TABLE devices_new (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('ios_router', 'cat1900', 'ios_switch', 'cisco_smb')),
        chassis_layout TEXT NOT NULL DEFAULT 'generic',
        method TEXT NOT NULL CHECK (method IN ('telnet', 'ssh', 'serial')),
        host TEXT NOT NULL DEFAULT '',
        port INTEGER NOT NULL DEFAULT 23,
        com_port TEXT NOT NULL DEFAULT '',
        baud INTEGER NOT NULL DEFAULT 9600,
        username TEXT NOT NULL DEFAULT '',
        password_enc TEXT NOT NULL DEFAULT '',
        enable_password_enc TEXT NOT NULL DEFAULT '',
        ssh_legacy_algorithms INTEGER NOT NULL DEFAULT 1,
        position_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO devices_new SELECT * FROM devices;
      DROP TABLE devices;
      ALTER TABLE devices_new RENAME TO devices;
      CREATE INDEX IF NOT EXISTS idx_devices_position ON devices (position_order ASC, id ASC);
      PRAGMA foreign_keys = ON;
    `,
    down: `
      PRAGMA foreign_keys = OFF;
      UPDATE devices SET type = 'ios_switch' WHERE type = 'cisco_smb';
      CREATE TABLE devices_old (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('ios_router', 'cat1900', 'ios_switch')),
        chassis_layout TEXT NOT NULL DEFAULT 'generic',
        method TEXT NOT NULL CHECK (method IN ('telnet', 'ssh', 'serial')),
        host TEXT NOT NULL DEFAULT '',
        port INTEGER NOT NULL DEFAULT 23,
        com_port TEXT NOT NULL DEFAULT '',
        baud INTEGER NOT NULL DEFAULT 9600,
        username TEXT NOT NULL DEFAULT '',
        password_enc TEXT NOT NULL DEFAULT '',
        enable_password_enc TEXT NOT NULL DEFAULT '',
        ssh_legacy_algorithms INTEGER NOT NULL DEFAULT 1,
        position_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO devices_old SELECT * FROM devices;
      DROP TABLE devices;
      ALTER TABLE devices_old RENAME TO devices;
      CREATE INDEX IF NOT EXISTS idx_devices_position ON devices (position_order ASC, id ASC);
      PRAGMA foreign_keys = ON;
    `,
  },
  {
    version: 4,
    name: '004_endpoint_aliases',
    up: `
      CREATE TABLE IF NOT EXISTS endpoint_aliases (
        mac TEXT PRIMARY KEY,
        label TEXT NOT NULL DEFAULT '',
        icon TEXT NOT NULL DEFAULT 'unknown',
        notes TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
    `,
    down: `
      DROP TABLE IF EXISTS endpoint_aliases;
    `,
  },
  {
    version: 5,
    name: '005_endpoint_alias_panel_url',
    up: `
      ALTER TABLE endpoint_aliases ADD COLUMN panel_url TEXT NOT NULL DEFAULT '';
    `,
    down: `
      CREATE TABLE endpoint_aliases_old (
        mac TEXT PRIMARY KEY,
        label TEXT NOT NULL DEFAULT '',
        icon TEXT NOT NULL DEFAULT 'unknown',
        notes TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
      INSERT INTO endpoint_aliases_old (mac, label, icon, notes, updated_at)
        SELECT mac, label, icon, notes, updated_at FROM endpoint_aliases;
      DROP TABLE endpoint_aliases;
      ALTER TABLE endpoint_aliases_old RENAME TO endpoint_aliases;
    `,
  },
  {
    version: 6,
    name: '006_monitoring_24_7',
    up: `
      CREATE TABLE IF NOT EXISTS monitor_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL DEFAULT 1,
        interval_seconds INTEGER NOT NULL DEFAULT 60,
        discord_webhook_enc TEXT NOT NULL DEFAULT '',
        telegram_token_enc TEXT NOT NULL DEFAULT '',
        telegram_chat_id TEXT NOT NULL DEFAULT '',
        notify_on_down INTEGER NOT NULL DEFAULT 1,
        notify_on_recovery INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      INSERT OR IGNORE INTO monitor_config (
        id, enabled, interval_seconds, discord_webhook_enc, telegram_token_enc,
        telegram_chat_id, notify_on_down, notify_on_recovery, updated_at
      ) VALUES (1, 1, 60, '', '', '', 1, 1, datetime('now'));

      CREATE TABLE IF NOT EXISTS monitor_targets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        host TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'server',
        enabled INTEGER NOT NULL DEFAULT 1,
        managed_device_id TEXT DEFAULT NULL,
        created_at TEXT NOT NULL
      );

      INSERT OR IGNORE INTO monitor_targets (
        id, name, host, kind, enabled, managed_device_id, created_at
      ) VALUES ('internet-dns', 'Internet (Cloudflare 1.1.1.1)', '1.1.1.1', 'internet', 1, NULL, datetime('now'));

      CREATE TABLE IF NOT EXISTS monitor_checks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        target_id TEXT NOT NULL,
        ok INTEGER NOT NULL,
        latency_ms REAL DEFAULT NULL,
        checked_at TEXT NOT NULL,
        FOREIGN KEY (target_id) REFERENCES monitor_targets(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_monitor_checks_target_time
        ON monitor_checks (target_id, id DESC);

      CREATE TABLE IF NOT EXISTS monitor_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        target_id TEXT NOT NULL,
        target_name TEXT NOT NULL,
        host TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('up', 'down')),
        message TEXT NOT NULL DEFAULT '',
        notified INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_monitor_events_created
        ON monitor_events (id DESC);
    `,
    down: `
      DROP TABLE IF EXISTS monitor_events;
      DROP TABLE IF EXISTS monitor_checks;
      DROP TABLE IF EXISTS monitor_targets;
      DROP TABLE IF EXISTS monitor_config;
    `,
  },
  {
    version: 7,
    name: '007_discord_bot',
    up: `
      CREATE TABLE IF NOT EXISTS discord_bot_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL DEFAULT 0,
        bot_token_enc TEXT NOT NULL DEFAULT '',
        guild_id TEXT NOT NULL DEFAULT '',
        allowed_user_ids TEXT NOT NULL DEFAULT '',
        allowed_channel_id TEXT NOT NULL DEFAULT '',
        allow_control_commands INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      INSERT OR IGNORE INTO discord_bot_config (
        id, enabled, bot_token_enc, guild_id, allowed_user_ids,
        allowed_channel_id, allow_control_commands, updated_at
      ) VALUES (1, 0, '', '', '', '', 1, datetime('now'));
    `,
    down: `
      DROP TABLE IF EXISTS discord_bot_config;
    `,
  },
];

function ensureMigrationsTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
}

export function getAppliedVersions(db: DatabaseSync): number[] {
  ensureMigrationsTable(db);
  const rows = db.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all() as Array<{
    version: number;
  }>;
  return rows.map((r) => Number(r.version));
}

export function migrateUp(db: DatabaseSync): number[] {
  const applied = new Set(getAppliedVersions(db));
  const newlyApplied: number[] = [];

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) {
      continue;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.up);
      db.prepare(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, datetime('now'))",
      ).run(migration.version, migration.name);
      db.exec('COMMIT');
      newlyApplied.push(migration.version);
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return newlyApplied;
}

export function migrateDown(db: DatabaseSync, targetVersion = 0): number[] {
  const applied = getAppliedVersions(db).sort((a, b) => b - a);
  const rolledBack: number[] = [];

  for (const version of applied) {
    if (version <= targetVersion) {
      break;
    }
    const migration = MIGRATIONS.find((m) => m.version === version);
    if (!migration) {
      throw new Error(`Migration introuvable pour rollback : version ${version}`);
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.down);
      db.prepare('DELETE FROM schema_migrations WHERE version = ?').run(version);
      db.exec('COMMIT');
      rolledBack.push(version);
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return rolledBack;
}
