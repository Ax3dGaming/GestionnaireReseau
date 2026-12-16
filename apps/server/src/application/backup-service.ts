import fs from 'node:fs';
import path from 'node:path';
import {
  DEVICE_KINDS,
  computeConfigDiff,
  extractRestoreCommands,
  type BackupMetadataDTO,
  type ConfigDiffResult,
} from '@gr/shared';
import type { AppConfig } from '../config/env.js';
import { DeviceError, ForbiddenError, NotFoundError } from '../domain/errors.js';
import type { StoredBackup } from '../domain/ports.js';
import { SAVE_ANSWERS, type ConfigureCommandError } from '../infrastructure/cisco/cisco-session.js';
import { sha256Hex } from '../infrastructure/crypto/secret-vault.js';
import type { AppDatabase } from '../infrastructure/db/database.js';
import type { SessionManager } from './session-manager.js';

export function toBackupDTO(item: StoredBackup): BackupMetadataDTO {
  return {
    id: item.id,
    deviceId: item.deviceId,
    deviceName: item.deviceName,
    filename: item.filename,
    createdAt: item.createdAt,
    sizeBytes: item.sizeBytes,
    isAuto: item.isAuto,
    isDemo: item.isDemo,
    sha256: item.sha256,
  };
}

export interface BackupDiffResponse {
  readonly left: { readonly id: number; readonly label: string; readonly createdAt: string };
  readonly right: { readonly id: number | null; readonly label: string; readonly createdAt: string };
  readonly diff: ConfigDiffResult;
}

export interface BackupRestorePreviewResponse {
  readonly preview: true;
  readonly backup: BackupMetadataDTO;
  readonly commands: string[];
  readonly skippedLines: number;
  readonly warnings: string[];
}

export interface BackupRestoreExecuteResponse {
  readonly preview: false;
  readonly backup: BackupMetadataDTO;
  readonly safetyBackup: BackupMetadataDTO | null;
  readonly commandsCount: number;
  readonly transcript: string[];
  readonly errors: ConfigureCommandError[];
  readonly savedMessage?: string;
}

export class BackupService {
  private readonly db: AppDatabase;
  private readonly sessions: SessionManager;
  private readonly config: AppConfig;

  constructor(db: AppDatabase, sessions: SessionManager, config: AppConfig) {
    this.db = db;
    this.sessions = sessions;
    this.config = config;
    fs.mkdirSync(this.config.backupDir, { recursive: true });
  }

  async createBackup(deviceId: string, isAuto = false): Promise<BackupMetadataDTO> {
    const { conf, device, demoMode } = await this.sessions.call(
      deviceId,
      async (sess, dev, settings) => {
        await sess.ensureEnable();
        const output = await sess.run('show running-config', 90000);
        return { conf: output, device: dev, demoMode: settings.demoMode };
      },
    );

    if (conf.trim().length < 20) {
      throw new DeviceError('La configuration reçue est vide : sauvegarde annulée.');
    }

    const now = new Date();
    const stamp = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0'),
    ].join('-') +
      '_' +
      [
        String(now.getHours()).padStart(2, '0'),
        String(now.getMinutes()).padStart(2, '0'),
        String(now.getSeconds()).padStart(2, '0'),
      ].join('-') +
      '-' +
      String(now.getMilliseconds()).padStart(3, '0');

    const safeDevId = device.id.replace(/[^a-z0-9_-]/gi, '_');
    const filename = `${safeDevId}_${stamp}${demoMode ? '_demo' : ''}.txt`;
    const filePath = path.join(this.config.backupDir, filename);

    const header = `! Sauvegarde de « ${device.name} » (${DEVICE_KINDS[device.type].label}) - ${stamp}${isAuto ? ' - automatique' : ''}\n`;
    const eol = process.platform === 'win32' ? '\r\n' : '\n';
    const fullContent = (header + conf + '\n').replace(/\r?\n/g, eol);

    fs.mkdirSync(this.config.backupDir, { recursive: true });
    fs.writeFileSync(filePath, fullContent, 'utf8');

    const record = this.db.insertBackup({
      deviceId: device.id,
      deviceName: device.name,
      filename,
      filePath,
      sizeBytes: Buffer.byteLength(fullContent, 'utf8'),
      sha256: sha256Hex(fullContent),
      isAuto,
      isDemo: demoMode,
    });

    const pruned = this.db.pruneOldBackups(device.id, this.config.backupRetentionCount);
    for (const old of pruned) {
      this.safeDeleteFile(old.filePath);
    }

    this.db.insertJournal({
      deviceId: device.id,
      deviceName: device.name,
      title: isAuto
        ? 'Sauvegarde automatique de la configuration'
        : 'Sauvegarde de la configuration',
      ok: true,
      message: filename,
      commands: ['show running-config'],
      demo: demoMode,
    });

    return toBackupDTO(record);
  }

  readBackupContent(backupId: number): { backup: StoredBackup; content: string } {
    const backup = this.db.getBackup(backupId);
    const resolved = path.resolve(backup.filePath);
    const allowedRoot = path.resolve(this.config.backupDir);
    if (!resolved.startsWith(allowedRoot + path.sep) && resolved !== allowedRoot) {
      throw new ForbiddenError('Chemin de sauvegarde hors répertoire autorisé.');
    }
    if (!fs.existsSync(resolved)) {
      throw new NotFoundError(`Le fichier de sauvegarde « ${backup.filename} » est introuvable sur le disque.`);
    }
    const content = fs.readFileSync(resolved, 'utf8');
    return { backup, content };
  }

  deleteBackup(backupId: number): void {
    const deleted = this.db.deleteBackup(backupId);
    this.safeDeleteFile(deleted.filePath);
  }

  async diffBackups(params: {
    leftId: number;
    rightId?: number;
    againstRunning?: boolean;
  }): Promise<BackupDiffResponse> {
    const leftData = this.readBackupContent(params.leftId);

    if (params.againstRunning || !params.rightId) {
      const running = await this.sessions.call(leftData.backup.deviceId, async (sess) => {
        await sess.ensureEnable();
        return sess.run('show running-config', 90000);
      });
      // Strip the backup header line before diffing against live running-config for cleaner comparison
      const leftClean = leftData.content.replace(/^! Sauvegarde de [^\n]*\r?\n/, '');
      const diff = computeConfigDiff(leftClean, running);
      return {
        left: {
          id: leftData.backup.id,
          label: leftData.backup.filename,
          createdAt: leftData.backup.createdAt,
        },
        right: {
          id: null,
          label: `Configuration actuelle (${leftData.backup.deviceName})`,
          createdAt: new Date().toISOString(),
        },
        diff,
      };
    }

    const rightData = this.readBackupContent(params.rightId);
    const diff = computeConfigDiff(leftData.content, rightData.content);
    return {
      left: {
        id: leftData.backup.id,
        label: leftData.backup.filename,
        createdAt: leftData.backup.createdAt,
      },
      right: {
        id: rightData.backup.id,
        label: rightData.backup.filename,
        createdAt: rightData.backup.createdAt,
      },
      diff,
    };
  }

  async restoreBackup(
    backupId: number,
    options: { preview: boolean; confirmed: boolean; backupBeforeRestore: boolean },
  ): Promise<BackupRestorePreviewResponse | BackupRestoreExecuteResponse> {
    const { backup, content } = this.readBackupContent(backupId);
    const extracted = extractRestoreCommands(content);

    if (extracted.commands.length === 0) {
      throw new DeviceError(
        'Aucune commande exploitable trouvée dans cette sauvegarde.',
        400,
      );
    }

    if (options.preview || !options.confirmed) {
      return {
        preview: true,
        backup: toBackupDTO(backup),
        commands: extracted.commands,
        skippedLines: extracted.skippedLines,
        warnings: extracted.warnings,
      };
    }

    let safetyBackup: BackupMetadataDTO | null = null;
    if (options.backupBeforeRestore) {
      try {
        safetyBackup = await this.createBackup(backup.deviceId, true);
      } catch {
        // Proceed with restore if pre-backup fails (e.g. device was just reset), user already confirmed
      }
    }

    const device = this.db.getDevice(backup.deviceId);
    const canSave = DEVICE_KINDS[device.type].canSave;

    const { transcript, errors, savedMessage, demoMode } = await this.sessions.call(
      backup.deviceId,
      async (sess, dev, settings) => {
        const specs = extracted.commands.map((command) => ({ command }));
        const res = await sess.configure(specs, this.config.commandTimeoutMs);
        let saved: string | undefined;
        if (res.errors.length === 0 && settings.autoSave && DEVICE_KINDS[dev.type].canSave) {
          await sess.ensureEnable();
          const saveCmd =
            dev.type === 'cisco_smb' ? 'copy running-config startup-config' : 'write memory';
          let saveOut = await sess.run(saveCmd, 60000, SAVE_ANSWERS);
          if (
            dev.type !== 'cisco_smb' &&
            (/Unrecognized|Invalid|Wrong number/i.test(saveOut) ||
              (!saveOut.includes('OK') && !/Copy succeeded/i.test(saveOut)))
          ) {
            saveOut = await sess.run('copy running-config startup-config', 60000, SAVE_ANSWERS);
          }
          if (saveOut.includes('OK') || /Copy succeeded/i.test(saveOut)) {
            saved = 'Configuration restaurée et enregistrée en mémoire.';
            this.sessions.unsaved.set(dev.id, false);
          }
        } else if (canSave) {
          this.sessions.unsaved.set(dev.id, true);
        }
        return { ...res, savedMessage: saved, demoMode: settings.demoMode };
      },
    );

    this.sessions.clearOverview(backup.deviceId);
    this.db.insertJournal({
      deviceId: backup.deviceId,
      deviceName: device.name,
      title: `Restauration de la sauvegarde ${backup.filename}`,
      ok: errors.length === 0,
      message:
        errors.length === 0
          ? `${extracted.commands.length} commandes appliquées avec succès.`
          : `${errors.length} erreur(s) lors de la restauration.`,
      commands: extracted.commands.slice(0, 60),
      demo: demoMode,
    });

    return {
      preview: false,
      backup: toBackupDTO(backup),
      safetyBackup,
      commandsCount: extracted.commands.length,
      transcript,
      errors,
      savedMessage,
    };
  }

  private safeDeleteFile(filePath: string): void {
    try {
      const resolved = path.resolve(filePath);
      const root = path.resolve(this.config.backupDir);
      if (resolved.startsWith(root + path.sep) && fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
    } catch {
      // ignore filesystem cleanup failure
    }
  }
}
