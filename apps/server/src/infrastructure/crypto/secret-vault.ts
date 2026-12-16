import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { SecretVault } from '../../domain/ports.js';

const DPAPI_PREFIX = 'dpapi:';
const AES_PREFIX = 'aes256gcm:';
const KEY_FILE_NAME = '.vault.key';

/**
 * Encrypts device secrets using Windows DPAPI (CurrentUser scope) when running
 * on Windows outside tests, with an authenticated AES-256-GCM fallback backed by
 * a local 256-bit key stored with owner-only permissions.
 */
export class LocalSecretVault implements SecretVault {
  private readonly keyPath: string;
  private readonly useDpapi: boolean;
  private cachedKey: Buffer | null = null;
  private dpapiAvailable: boolean | null = null;

  constructor(dataDir: string, useDpapi: boolean) {
    this.keyPath = path.join(dataDir, KEY_FILE_NAME);
    this.useDpapi = useDpapi && process.platform === 'win32';
  }

  protect(plain: string): string {
    if (!plain) {
      return '';
    }
    if (this.useDpapi && this.dpapiAvailable !== false) {
      try {
        const encrypted = this.dpapiTransform(Buffer.from(plain, 'utf8'), true);
        this.dpapiAvailable = true;
        return `${DPAPI_PREFIX}${encrypted.toString('base64')}`;
      } catch {
        this.dpapiAvailable = false;
      }
    }
    return this.aesEncrypt(plain);
  }

  unprotect(stored: string): string {
    if (!stored) {
      return '';
    }
    try {
      if (stored.startsWith(DPAPI_PREFIX)) {
        const raw = Buffer.from(stored.slice(DPAPI_PREFIX.length), 'base64');
        return this.dpapiTransform(raw, false).toString('utf8');
      }
      if (stored.startsWith(AES_PREFIX)) {
        return this.aesDecrypt(stored.slice(AES_PREFIX.length));
      }
      return stored;
    } catch {
      return '';
    }
  }

  private getOrCreateKey(): Buffer {
    if (this.cachedKey) {
      return this.cachedKey;
    }
    fs.mkdirSync(path.dirname(this.keyPath), { recursive: true });
    if (fs.existsSync(this.keyPath)) {
      const hex = fs.readFileSync(this.keyPath, 'utf8').trim();
      const buf = Buffer.from(hex, 'hex');
      if (buf.length === 32) {
        this.cachedKey = buf;
        return buf;
      }
    }
    const key = crypto.randomBytes(32);
    fs.writeFileSync(this.keyPath, key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    this.cachedKey = key;
    return key;
  }

  private aesEncrypt(plain: string): string {
    const key = this.getOrCreateKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const payload = Buffer.concat([iv, tag, ciphertext]).toString('base64');
    return `${AES_PREFIX}${payload}`;
  }

  private aesDecrypt(payloadB64: string): string {
    const key = this.getOrCreateKey();
    const payload = Buffer.from(payloadB64, 'base64');
    if (payload.length < 28) {
      return '';
    }
    const iv = payload.subarray(0, 12);
    const tag = payload.subarray(12, 28);
    const ciphertext = payload.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  }

  private dpapiTransform(input: Buffer, encrypt: boolean): Buffer {
    // Pass data over stdin so secrets never appear in Windows process command lines.
    const psScript = encrypt
      ? [
          'Add-Type -AssemblyName System.Security;',
          '$raw = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());',
          '$out = [System.Security.Cryptography.ProtectedData]::Protect($raw, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);',
          '[Console]::Out.Write([Convert]::ToBase64String($out));',
        ].join(' ')
      : [
          'Add-Type -AssemblyName System.Security;',
          '$raw = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());',
          '$out = [System.Security.Cryptography.ProtectedData]::Unprotect($raw, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);',
          '[Console]::Out.Write([Convert]::ToBase64String($out));',
        ].join(' ');

    const stdout = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        input: input.toString('base64'),
        encoding: 'utf8',
        windowsHide: true,
        timeout: 8000,
      },
    );
    return Buffer.from(stdout.trim(), 'base64');
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt$')) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3) {
    return false;
  }
  const salt = Buffer.from(parts[1]!, 'hex');
  const expected = Buffer.from(parts[2]!, 'hex');
  const derived = crypto.scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
  return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
}

export function createSignedToken(payload: string, secret: Buffer): string {
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${Buffer.from(payload, 'utf8').toString('base64url')}.${sig}`;
}

export function verifySignedToken(token: string, secret: Buffer): string | null {
  const idx = token.indexOf('.');
  if (idx <= 0) {
    return null;
  }
  const payloadB64 = token.slice(0, idx);
  const sigB64 = token.slice(idx + 1);
  let payload: string;
  try {
    payload = Buffer.from(payloadB64, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  return payload;
}

export function sha256Hex(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}
