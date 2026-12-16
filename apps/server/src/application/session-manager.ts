import type { DeviceOverviewDTO } from '@gr/shared';
import type { AppConfig } from '../config/env.js';
import {
  CommandTimeoutError,
  DeviceError,
  LoginError,
  TransportError,
} from '../domain/errors.js';
import type { DecryptedDevice, DeviceTransport, StoredSettings } from '../domain/ports.js';
import { CiscoSession } from '../infrastructure/cisco/cisco-session.js';
import { SerialTransport } from '../infrastructure/cisco/serial-transport.js';
import { SimulatorTransport } from '../infrastructure/cisco/simulator-transport.js';
import { SshTransport } from '../infrastructure/cisco/ssh-transport.js';
import { TelnetTransport } from '../infrastructure/cisco/telnet-transport.js';
import type { AppDatabase } from '../infrastructure/db/database.js';

export class SessionManager {
  private readonly db: AppDatabase;
  private readonly config: AppConfig;
  private readonly sessions = new Map<string, CiscoSession>();
  private readonly queues = new Map<string, Promise<unknown>>();
  readonly overviews = new Map<string, DeviceOverviewDTO>();
  readonly unsaved = new Map<string, boolean>();
  private reaperTimer: ReturnType<typeof setInterval> | null = null;

  constructor(db: AppDatabase, config: AppConfig) {
    this.db = db;
    this.config = config;
  }

  startReaper(): void {
    if (this.reaperTimer) {
      return;
    }
    this.reaperTimer = setInterval(() => {
      const idleLimitMs = this.config.sessionIdleSeconds * 1000;
      const now = Date.now();
      for (const [deviceId, sess] of this.sessions.entries()) {
        if (now - sess.lastUsedMs > idleLimitMs && !this.queues.has(deviceId)) {
          void this.drop(deviceId);
        }
      }
    }, 15000);
    this.reaperTimer.unref();
  }

  stopReaper(): void {
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }
  }

  hasOpenSession(deviceId: string): boolean {
    return this.sessions.has(deviceId);
  }

  getUnsavedMap(): Record<string, boolean> {
    const out: Record<string, boolean> = {};
    for (const dev of this.db.listDevices()) {
      out[dev.id] = this.unsaved.get(dev.id) ?? false;
    }
    return out;
  }

  async drop(deviceId: string): Promise<void> {
    const sess = this.sessions.get(deviceId);
    if (sess) {
      this.sessions.delete(deviceId);
      await sess.close();
    }
  }

  async dropAll(): Promise<void> {
    const ids = Array.from(this.sessions.keys());
    for (const id of ids) {
      await this.drop(id);
    }
  }

  clearOverview(deviceId?: string): void {
    if (deviceId) {
      this.overviews.delete(deviceId);
    } else {
      this.overviews.clear();
    }
  }

  async withDeviceLock<T>(deviceId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(deviceId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this.queues.set(deviceId, chained);

    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.queues.get(deviceId) === chained) {
        this.queues.delete(deviceId);
      }
    }
  }

  async call<T>(
    deviceId: string,
    fn: (session: CiscoSession, device: DecryptedDevice, settings: StoredSettings) => Promise<T>,
  ): Promise<T> {
    return this.withDeviceLock(deviceId, () => this.callUnlocked(deviceId, fn, true));
  }

  private async callUnlocked<T>(
    deviceId: string,
    fn: (session: CiscoSession, device: DecryptedDevice, settings: StoredSettings) => Promise<T>,
    allowRetry: boolean,
  ): Promise<T> {
    const settings = this.db.getSettings();
    const device = this.db.getDecryptedDevice(deviceId);
    let session = this.sessions.get(deviceId);
    const reused = session !== undefined;

    if (!session) {
      session = await this.openSession(device, settings.demoMode);
      this.sessions.set(deviceId, session);
    }

    try {
      const result = await fn(session, device, settings);
      if (this.sessions.has(deviceId)) {
        session.lastUsedMs = Date.now();
      }
      return result;
    } catch (err) {
      if (err instanceof TransportError) {
        await this.drop(deviceId);
        if (reused && allowRetry) {
          return this.callUnlocked(deviceId, fn, false);
        }
        throw err;
      }
      if (err instanceof LoginError || err instanceof CommandTimeoutError) {
        await this.drop(deviceId);
        throw err;
      }
      throw err;
    }
  }

  private async openSession(device: DecryptedDevice, demoMode: boolean): Promise<CiscoSession> {
    let transport: DeviceTransport;

    if (demoMode) {
      transport = new SimulatorTransport({
        deviceId: device.id,
        kind: device.type,
        chassisLayout: device.chassisLayout,
        askPassword: Boolean(device.password),
        askEnable: Boolean(device.enablePassword),
        askUsername: Boolean(device.username) && device.method !== 'ssh',
      });
    } else if (device.method === 'telnet') {
      if (!device.host) {
        throw new DeviceError(
          "Aucune adresse IP renseignée pour cet appareil (ouvrez les Paramètres).",
          400,
        );
      }
      transport = await TelnetTransport.connect(
        device.host,
        device.port || 23,
        this.config.connectTimeoutMs,
      );
    } else if (device.method === 'ssh') {
      if (!device.host) {
        throw new DeviceError(
          "Aucune adresse IP renseignée pour cet appareil (ouvrez les Paramètres).",
          400,
        );
      }
      transport = await SshTransport.connect({
        host: device.host,
        port: device.port || 22,
        username: device.username,
        password: device.password,
        timeoutMs: this.config.connectTimeoutMs,
        legacyAlgorithms: device.sshLegacyAlgorithms,
      });
    } else if (device.method === 'serial') {
      transport = await SerialTransport.open(device.comPort, device.baud || 9600);
    } else {
      throw new DeviceError(`Méthode de connexion inconnue : ${String(device.method)}`, 400);
    }

    const session = new CiscoSession(transport, {
      username: device.username,
      password: device.password,
      enablePassword: device.enablePassword,
    });

    try {
      await session.login();
      await session.afterLogin(device.type);
    } catch (err) {
      await session.close();
      throw err;
    }

    return session;
  }
}
