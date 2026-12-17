import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LocalSecretVault,
  createSignedToken,
  hashPassword,
  verifyPassword,
  verifySignedToken,
} from '../src/infrastructure/crypto/secret-vault.js';
import { AppDatabase } from '../src/infrastructure/db/database.js';
import {
  getAppliedVersions,
  migrateDown,
  migrateUp,
} from '../src/infrastructure/db/migrations.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gr-v2-dbtest-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('SQLite reversible migrations', () => {
  it('migrates up, rolls back cleanly to 0, and migrates up again', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');

    const firstUp = migrateUp(db);
    expect(firstUp).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(getAppliedVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    const seededDevices = db.prepare('SELECT id FROM devices ORDER BY position_order').all() as Array<{
      id: string;
    }>;
    expect(seededDevices.map((d) => d.id)).toEqual(['router', 'switch']);

    const rolledBack = migrateDown(db, 0);
    expect(rolledBack).toEqual([7, 6, 5, 4, 3, 2, 1]);
    expect(getAppliedVersions(db)).toEqual([]);

    const reapplied = migrateUp(db);
    expect(reapplied).toEqual([1, 2, 3, 4, 5, 6, 7]);
    db.close();
  });
});

describe('SecretVault and password/session crypto', () => {
  it('encrypts and decrypts device secrets with AES-256-GCM and resists tampering', () => {
    const dir = makeTempDir();
    const vault = new LocalSecretVault(dir, false);

    const enc = vault.protect('SuperSecretCisco!42');
    expect(enc.startsWith('aes256gcm:')).toBe(true);
    expect(enc).not.toContain('SuperSecretCisco!42');
    expect(vault.unprotect(enc)).toBe('SuperSecretCisco!42');

    // Tampered ciphertext returns empty string rather than throwing or leaking
    const tampered = enc.slice(0, -4) + 'AAAA';
    expect(vault.unprotect(tampered)).toBe('');
  });

  it('hashes and verifies LAN passwords with scrypt and signs session tokens with HMAC', () => {
    const hashed = hashPassword('MonMotDePasse2026!');
    expect(hashed.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword('MonMotDePasse2026!', hashed)).toBe(true);
    expect(verifyPassword('MauvaisMotDePasse', hashed)).toBe(false);

    const secret = Buffer.alloc(32, 7);
    const token = createSignedToken('{"exp":9999999999}', secret);
    expect(verifySignedToken(token, secret)).toBe('{"exp":9999999999}');
    expect(verifySignedToken(token + 'x', secret)).toBeNull();
  });
});

describe('AppDatabase repositories', () => {
  it('supports device CRUD, secret decryption, and filtered paginated journal', () => {
    const dir = makeTempDir();
    const vault = new LocalSecretVault(dir, false);
    const appDb = new AppDatabase(path.join(dir, 'test.db'), vault);

    const created = appDb.createDevice({
      name: 'Switch Atelier',
      type: 'ios_switch',
      chassisLayout: 'switch_24_2g_2sfp',
      method: 'ssh',
      host: '192.168.1.3',
      port: 22,
      comPort: '',
      baud: 9600,
      username: 'admin',
      password: 'pwd-login',
      enablePassword: 'pwd-enable',
      sshLegacyAlgorithms: true,
    });

    expect(created.id).toBe('switch-atelier');
    expect(created.passwordEnc).not.toBe('pwd-login');

    const dec = appDb.getDecryptedDevice(created.id);
    expect(dec.password).toBe('pwd-login');
    expect(dec.enablePassword).toBe('pwd-enable');

    appDb.insertJournal({
      deviceId: 'router',
      deviceName: 'Routeur Cisco 1921',
      title: 'Action 1',
      ok: true,
      message: 'Succès',
      commands: ['hostname R1'],
      demo: true,
    });
    appDb.insertJournal({
      deviceId: created.id,
      deviceName: created.name,
      title: 'Action 2',
      ok: false,
      message: 'Erreur timeout',
      commands: ['vlan 99'],
      demo: false,
    });

    const filtered = appDb.listJournal({
      page: 1,
      pageSize: 10,
      status: 'error',
      search: 'timeout',
    });
    expect(filtered.total).toBe(1);
    expect(filtered.items[0]?.deviceId).toBe(created.id);

    appDb.deleteDevice(created.id);
    expect(appDb.listDevices().map((d) => d.id)).toEqual(['router', 'switch']);

    // Monitoring config encryption, targets, checks, and events
    const updatedCfg = appDb.updateMonitorConfig({
      enabled: true,
      intervalSeconds: 30,
      discordWebhookUrl: 'https://discord.com/api/webhooks/123456/secret-token',
      telegramBotToken: '123456:ABC-SECRET',
      telegramChatId: '987654321',
    });
    expect(updatedCfg.enabled).toBe(true);
    expect(updatedCfg.intervalSeconds).toBe(30);
    expect(updatedCfg.discordWebhookUrl).toBe('https://discord.com/api/webhooks/123456/secret-token');
    expect(appDb.toPublicMonitorConfig(updatedCfg).hasDiscordWebhook).toBe(true);
    expect(appDb.toPublicMonitorConfig(updatedCfg).hasTelegramToken).toBe(true);

    const target = appDb.upsertMonitorTarget({
      id: 'srv-nas',
      name: 'TrueNAS',
      host: '192.168.10.10',
      kind: 'server',
      enabled: true,
    });
    expect(target.host).toBe('192.168.10.10');
    appDb.insertMonitorCheck('srv-nas', true, 1.4);
    appDb.insertMonitorCheck('srv-nas', false, null);
    expect(appDb.getMonitorHistory('srv-nas', 10)).toHaveLength(2);
    expect(appDb.getMonitorUptime24h('srv-nas')).toBe(50);

    appDb.insertMonitorEvent({
      targetId: 'srv-nas',
      targetName: 'TrueNAS',
      host: '192.168.10.10',
      status: 'down',
      message: 'TrueNAS injoignable',
      notified: false,
    });
    expect(appDb.listMonitorEvents(5)[0]?.status).toBe('down');
    appDb.deleteMonitorTarget('srv-nas');

    // Discord Bot encrypted config persistence
    const botCfg = appDb.updateDiscordBotConfig({
      enabled: true,
      botToken: 'MTIzNDU2Nzg5.secret.token',
      guildId: '123456789012345678',
      allowedUserIds: '987654321098765432',
      allowControlCommands: false,
    });
    expect(botCfg.enabled).toBe(true);
    expect(botCfg.botToken).toBe('MTIzNDU2Nzg5.secret.token');
    expect(appDb.toPublicDiscordBotConfig(botCfg)).toMatchObject({
      enabled: true,
      hasBotToken: true,
      guildId: '123456789012345678',
      allowedUserIds: '987654321098765432',
      allowControlCommands: false,
    });
    const clearedBot = appDb.updateDiscordBotConfig({ clearBotToken: true });
    expect(clearedBot.botToken).toBe('');
    appDb.close();
  });
});
