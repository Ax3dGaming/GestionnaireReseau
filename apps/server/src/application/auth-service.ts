import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config/env.js';
import {
  createSignedToken,
  hashPassword,
  verifyPassword,
  verifySignedToken,
} from '../infrastructure/crypto/secret-vault.js';
import type { AppDatabase } from '../infrastructure/db/database.js';

export const SESSION_COOKIE_NAME = 'gr_session';
export const CSRF_COOKIE_NAME = 'gr_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

export class AuthService {
  private readonly db: AppDatabase;
  private readonly config: AppConfig;
  private readonly secret: Buffer;

  constructor(db: AppDatabase, config: AppConfig) {
    this.db = db;
    this.config = config;
    this.secret = this.loadOrCreateSigningSecret(path.join(config.dataDir, '.session.key'));
  }

  private loadOrCreateSigningSecret(filePath: string): Buffer {
    if (this.config.nodeEnv === 'test') {
      return crypto.randomBytes(32);
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    if (fs.existsSync(filePath)) {
      const buf = Buffer.from(fs.readFileSync(filePath, 'utf8').trim(), 'hex');
      if (buf.length === 32) {
        return buf;
      }
    }
    const key = crypto.randomBytes(32);
    fs.writeFileSync(filePath, key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    return key;
  }

  isAuthRequired(): boolean {
    const settings = this.db.getSettings();
    return settings.lanAccessEnabled && Boolean(settings.lanPasswordHash);
  }

  setLanPassword(plainPassword: string): void {
    const hashed = hashPassword(plainPassword);
    this.db.updateSettings({ lanPasswordHash: hashed });
  }

  verifyCredentials(plainPassword: string): boolean {
    const settings = this.db.getSettings();
    return verifyPassword(plainPassword, settings.lanPasswordHash);
  }

  issueSessionToken(): string {
    const expiresAt = Math.floor(Date.now() / 1000) + this.config.authSessionTtlSeconds;
    const nonce = crypto.randomBytes(12).toString('hex');
    return createSignedToken(JSON.stringify({ exp: expiresAt, jti: nonce }), this.secret);
  }

  verifySessionToken(token: string | undefined): boolean {
    if (!token) {
      return false;
    }
    const raw = verifySignedToken(token, this.secret);
    if (!raw) {
      return false;
    }
    try {
      const parsed = JSON.parse(raw) as { exp?: number };
      return typeof parsed.exp === 'number' && parsed.exp > Math.floor(Date.now() / 1000);
    } catch {
      return false;
    }
  }

  generateCsrfToken(): string {
    return crypto.randomBytes(24).toString('base64url');
  }
}
