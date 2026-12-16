import { execFile } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import { promisify } from 'node:util';
import { HOST_REGEX, ValidationError } from '@gr/shared';
import { getAllSimIps } from '../infrastructure/cisco/simulator-transport.js';

const execFileAsync = promisify(execFile);

export interface PcPingResult {
  readonly ok: boolean;
  readonly received: number;
  readonly sent: number;
  readonly avgMs: number | null;
  readonly output: string;
}

export async function pcPing(
  host: string,
  count = 1,
  timeoutMs = 1000,
  demoMode = false,
): Promise<PcPingResult> {
  const trimmed = host.trim();
  if (!HOST_REGEX.test(trimmed)) {
    throw new ValidationError('Adresse invalide.');
  }
  const safeCount = Math.min(Math.max(1, Math.trunc(count)), 10);

  if (demoMode) {
    const ok = getAllSimIps().has(trimmed) || trimmed === 'localhost' || trimmed === '127.0.0.1';
    return {
      ok,
      received: ok ? safeCount : 0,
      sent: safeCount,
      avgMs: ok ? 1.2 : null,
      output: ok
        ? `(mode démo) Réponse de ${trimmed} : octets=32 temps=1ms TTL=64`
        : `(mode démo) Délai d'attente de la demande dépassé pour ${trimmed}.`,
    };
  }

  const isWin = process.platform === 'win32';
  const args = isWin
    ? ['-n', String(safeCount), '-w', String(timeoutMs), trimmed]
    : process.platform === 'darwin'
      ? ['-c', String(safeCount), '-t', String(Math.max(1, Math.ceil((safeCount * timeoutMs) / 1000))), trimmed]
      : ['-c', String(safeCount), '-W', String(Math.max(1, Math.ceil(timeoutMs / 1000))), trimmed];

  let output = '';
  try {
    const res = await execFileAsync('ping', args, {
      timeout: safeCount * (timeoutMs + 1000) + 4000,
      windowsHide: true,
      encoding: 'utf8',
    });
    output = res.stdout;
  } catch (err) {
    const e = err as { stdout?: string };
    output = typeof e.stdout === 'string' ? e.stdout : '';
  }

  const ttlMatches = output.match(/ttl[=:]/gi) ?? [];
  const timeMatches = Array.from(output.matchAll(/(?:time|temps)[=<]\s*([\d.,]+)\s*ms/gi));
  const times = timeMatches
    .map((m) => Number((m[1] ?? '').replace(',', '.')))
    .filter((n) => Number.isFinite(n));

  const avgMs =
    times.length > 0
      ? Math.round((times.reduce((a, b) => a + b, 0) / times.length) * 10) / 10
      : null;

  return {
    ok: ttlMatches.length > 0,
    received: ttlMatches.length,
    sent: safeCount,
    avgMs,
    output,
  };
}

export function tcpCheck(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    let done = false;
    const finish = (ok: boolean): void => {
      if (!done) {
        done = true;
        sock.destroy();
        resolve(ok);
      }
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    sock.once('connect', () => {
      clearTimeout(timer);
      finish(true);
    });
    sock.once('error', () => {
      clearTimeout(timer);
      finish(false);
    });
  });
}

export function listLanIpv4Addresses(): string[] {
  const ifaces = os.networkInterfaces();
  const ips: string[] = [];
  for (const entries of Object.values(ifaces)) {
    if (!entries) {
      continue;
    }
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        ips.push(entry.address);
      }
    }
  }
  return Array.from(new Set(ips)).sort();
}
