import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  ActionExecuteSchema,
  AppSettingsUpdateSchema,
  AuthLoginSchema,
  BackupDiffQuerySchema,
  BackupListQuerySchema,
  BackupRestoreSchema,
  CHASSIS_LAYOUTS,
  CommandExecuteSchema,
  DANGEROUS_COMMAND_REGEX,
  DEVICE_KINDS,
  DeviceCreateSchema,
  DeviceUpdateSchema,
  DiscordBotConfigUpdateSchema,
  EndpointAliasUpsertSchema,
  JournalQuerySchema,
  MonitorConfigUpdateSchema,
  MonitorTargetCreateSchema,
  PingRequestSchema,
  ReloadDeviceSchema,
  TracerouteRequestSchema,
  ValidationError,
  WolRequestSchema,
  buildCiscoAction,
  listActionsForKind,
  validateIpv4,
  type AuthStatusDTO,
  type DeviceKind,
  type DeviceStatusDTO,
} from '@gr/shared';
import { ZodError } from 'zod';
import {
  AuthService,
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
} from '../application/auth-service.js';
import { BackupService, toBackupDTO } from '../application/backup-service.js';
import { DiagnosticService } from '../application/diagnostic-service.js';
import { DiscordBotService } from '../application/discord-bot-service.js';
import { IpamService } from '../application/ipam-service.js';
import { MonitorService } from '../application/monitor-service.js';
import { listLanIpv4Addresses, pcPing, tcpCheck } from '../application/network-probe.js';
import { SessionManager } from '../application/session-manager.js';
import { TopologyService } from '../application/topology-service.js';
import { sendWakeOnLan } from '../application/wol-service.js';
import type { AppConfig } from '../config/env.js';
import {
  AppError,
  CommandTimeoutError,
  DeviceError,
  ForbiddenError,
  TransportError,
  UnauthorizedError,
} from '../domain/errors.js';
import {
  fetchDeviceOverview,
  normalizeMac,
  parseCdpNeighbors,
  parseCiscoDhcpBindingsDetailed,
  parseCiscoDhcpPools,
  parseCiscoPing,
  parseCiscoTraceroute,
  parsePowerInline,
} from '../infrastructure/cisco/cisco-parsers.js';
import {
  CiscoSession,
  RELOAD_ANSWERS,
  SAVE_ANSWERS,
} from '../infrastructure/cisco/cisco-session.js';
import { listAvailableSerialPorts } from '../infrastructure/cisco/serial-transport.js';
import { LocalSecretVault } from '../infrastructure/crypto/secret-vault.js';
import { AppDatabase, toPublicDevice } from '../infrastructure/db/database.js';

export interface ServerBundle {
  readonly app: FastifyInstance;
  readonly db: AppDatabase;
  readonly sessions: SessionManager;
  readonly backups: BackupService;
  readonly discordBot: DiscordBotService;
  readonly config: AppConfig;
  readonly listenHost: string;
  startBackgroundTasks(): void;
  stopBackgroundTasks(): Promise<void>;
}

const APP_VERSION = '2.0.0';

function parseBody<T>(schema: { parse(input: unknown): T }, raw: unknown): T {
  return schema.parse(raw ?? {});
}

function isAllowedHostHeader(
  hostHeader: string | undefined,
  lanEnabled: boolean,
  lanIps: readonly string[],
): boolean {
  if (!hostHeader) {
    return true;
  }
  // Strip port (handling IPv6 bracketed form like [::1]:8765)
  const hostname = hostHeader.startsWith('[')
    ? hostHeader.slice(1, hostHeader.indexOf(']'))
    : hostHeader.split(':')[0] ?? '';

  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    return true;
  }
  if (lanEnabled && lanIps.includes(hostname)) {
    return true;
  }
  return false;
}

export async function createServer(config: AppConfig): Promise<ServerBundle> {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.backupDir, { recursive: true });

  const vault = new LocalSecretVault(config.dataDir, config.useDpapi);
  const db = new AppDatabase(config.dbPath, vault);
  const sessions = new SessionManager(db, config);
  const backups = new BackupService(db, sessions, config);
  const diagnostic = new DiagnosticService(db, sessions);
  const topology = new TopologyService(db, sessions);
  const ipam = new IpamService(db, sessions, topology);
  const monitor = new MonitorService(db);
  const discordBot = new DiscordBotService({
    db,
    sessions,
    topology,
    ipam,
    monitor,
    backups,
    diagnostic,
  });
  const auth = new AuthService(db, config);

  const initialSettings = db.getSettings();
  const listenHost =
    initialSettings.lanAccessEnabled && Boolean(initialSettings.lanPasswordHash)
      ? '0.0.0.0'
      : config.host;

  const app = Fastify({
    logger:
      config.logLevel === 'silent'
        ? false
        : {
            level: config.logLevel,
            redact: ['req.headers.cookie', 'req.headers.authorization'],
          },
    bodyLimit: 2 * 1024 * 1024,
  });

  await app.register(fastifyCookie);
  await app.register(fastifyRateLimit, {
    max: config.rateLimitMax,
    timeWindow: '1 minute',
    allowList: config.nodeEnv === 'test' ? ['127.0.0.1'] : [],
  });

  // Tolerate empty JSON bodies (e.g., DELETE or POST with Content-Type: application/json)
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (_req, body, done) => {
      const text = typeof body === 'string' ? body.trim() : '';
      if (!text) {
        done(null, {});
        return;
      }
      try {
        done(null, JSON.parse(text));
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  // OWASP security headers & DNS-rebinding Host validation
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none';",
    );

    const settings = db.getSettings();
    const lanIps = settings.lanAccessEnabled ? listLanIpv4Addresses() : [];
    if (!isAllowedHostHeader(request.headers.host, settings.lanAccessEnabled, lanIps)) {
      throw new ForbiddenError('En-tête Host non autorisé (protection anti DNS-rebinding).');
    }

    // Ensure CSRF double-submit cookie is issued on GET requests
    if (!request.cookies[CSRF_COOKIE_NAME]) {
      const token = auth.generateCsrfToken();
      reply.setCookie(CSRF_COOKIE_NAME, token, {
        path: '/',
        httpOnly: false,
        sameSite: 'lax',
        secure: false,
      });
    }
  });

  // Authentication & CSRF guard for /api/*
  app.addHook('preHandler', async (request: FastifyRequest) => {
    const urlPath = request.url.split('?')[0] ?? '';
    if (!urlPath.startsWith('/api/')) {
      return;
    }

    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method);
    const csrfExempt = urlPath === '/api/auth/login';
    if (isMutating && !csrfExempt) {
      const cookieToken = request.cookies[CSRF_COOKIE_NAME];
      const headerToken = request.headers[CSRF_HEADER_NAME];
      if (!cookieToken || typeof headerToken !== 'string' || headerToken !== cookieToken) {
        throw new ForbiddenError('Jeton CSRF manquant ou invalide. Rechargez la page.');
      }
    }

    const authPublic =
      urlPath === '/api/health' ||
      urlPath === '/api/auth/status' ||
      urlPath === '/api/auth/login' ||
      urlPath === '/api/auth/logout';

    if (!authPublic && auth.isAuthRequired()) {
      const sessionCookie = request.cookies[SESSION_COOKIE_NAME];
      if (!auth.verifySessionToken(sessionCookie)) {
        throw new UnauthorizedError('Veuillez vous connecter pour accéder au Gestionnaire Réseau.');
      }
    }
  });

  // Centralized error handler
  app.setErrorHandler((err: Error, _request, reply) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      const msg = first
        ? `${first.path.length ? `${first.path.join('.')} : ` : ''}${first.message}`
        : 'Données invalides.';
      return reply.status(400).send({ ok: false, code: 'VALIDATION_ERROR', error: msg });
    }
    if (err instanceof ValidationError) {
      return reply.status(400).send({ ok: false, code: 'VALIDATION_ERROR', error: err.message });
    }
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({ ok: false, code: err.code, error: err.message });
    }
    const fastifyErr = err as Error & { statusCode?: number };
    if (fastifyErr.statusCode && fastifyErr.statusCode < 500) {
      return reply
        .status(fastifyErr.statusCode)
        .send({ ok: false, code: 'HTTP_ERROR', error: err.message });
    }
    app.log.error({ err }, 'Unhandled API error');
    return reply
      .status(500)
      .send({ ok: false, code: 'INTERNAL_ERROR', error: `Erreur inattendue : ${err.message}` });
  });

  // --- Health & Auth --------------------------------------------------------
  app.get('/api/health', async () => ({
    ok: true,
    data: {
      status: 'healthy',
      version: APP_VERSION,
      uptimeSeconds: Math.floor(process.uptime()),
      demoMode: db.getSettings().demoMode,
      listenHost,
    },
  }));

  app.get('/api/auth/status', async (request, reply) => {
    const settings = db.getSettings();
    let csrfToken = request.cookies[CSRF_COOKIE_NAME];
    if (!csrfToken) {
      csrfToken = auth.generateCsrfToken();
      reply.setCookie(CSRF_COOKIE_NAME, csrfToken, {
        path: '/',
        httpOnly: false,
        sameSite: 'lax',
      });
    }
    const authRequired = auth.isAuthRequired();
    const authenticated =
      !authRequired || auth.verifySessionToken(request.cookies[SESSION_COOKIE_NAME]);

    const status: AuthStatusDTO = {
      lanAccessEnabled: settings.lanAccessEnabled,
      authRequired,
      authenticated,
      hasLanPassword: Boolean(settings.lanPasswordHash),
      listenHost,
      port: config.port,
      lanAddresses: listLanIpv4Addresses(),
    };
    return { ok: true, data: status, csrfToken };
  });

  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = parseBody(AuthLoginSchema, request.body);
      if (!auth.isAuthRequired()) {
        return { ok: true, data: { authenticated: true } };
      }
      if (!auth.verifyCredentials(body.password)) {
        throw new UnauthorizedError('Mot de passe incorrect.');
      }
      const token = auth.issueSessionToken();
      reply.setCookie(SESSION_COOKIE_NAME, token, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        maxAge: config.authSessionTtlSeconds,
      });
      return { ok: true, data: { authenticated: true } };
    },
  );

  app.post('/api/auth/logout', async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { ok: true };
  });

  // --- Global State & Settings ----------------------------------------------
  app.get('/api/state', async () => {
    const settings = db.getSettings();
    const devices = db.listDevices().map(toPublicDevice);
    const actionsByKind: Record<DeviceKind, ReturnType<typeof listActionsForKind>> = {
      ios_router: listActionsForKind('ios_router'),
      cat1900: listActionsForKind('cat1900'),
      ios_switch: listActionsForKind('ios_switch'),
      cisco_smb: listActionsForKind('cisco_smb'),
    };
    const lanRestartRequired =
      (settings.lanAccessEnabled && listenHost !== '0.0.0.0') ||
      (!settings.lanAccessEnabled && listenHost === '0.0.0.0');

    return {
      ok: true,
      data: {
        version: APP_VERSION,
        platform: process.platform,
        settings: {
          demoMode: settings.demoMode,
          autoSave: settings.autoSave,
          autoBackup: settings.autoBackup,
          lanAccessEnabled: settings.lanAccessEnabled,
          hasLanPassword: Boolean(settings.lanPasswordHash),
          lanRestartRequired,
        },
        devices,
        actionsByKind,
        kinds: DEVICE_KINDS,
        chassisLayouts: CHASSIS_LAYOUTS,
        unsaved: sessions.getUnsavedMap(),
      },
    };
  });

  app.patch('/api/settings', async (request, reply) => {
    const body = parseBody(AppSettingsUpdateSchema, request.body);
    const current = db.getSettings();

    if (body.lanPassword) {
      auth.setLanPassword(body.lanPassword);
    }

    const updatedAfterPass = db.getSettings();
    if (body.lanAccessEnabled === true && !updatedAfterPass.lanPasswordHash) {
      throw new ValidationError(
        "Définissez un mot de passe d'accès (8 caractères minimum) avant d'activer l'accès réseau local (LAN).",
      );
    }

    const next = db.updateSettings({
      demoMode: body.demoMode,
      autoSave: body.autoSave,
      autoBackup: body.autoBackup,
      lanAccessEnabled: body.lanAccessEnabled,
    });

    if (body.demoMode !== undefined && body.demoMode !== current.demoMode) {
      await sessions.dropAll();
      sessions.clearOverview();
      topology.clearCache();
    }

    // Automatically sign in the current browser session when enabling LAN mode so the user isn't locked out
    if (next.lanAccessEnabled && next.lanPasswordHash) {
      const token = auth.issueSessionToken();
      reply.setCookie(SESSION_COOKIE_NAME, token, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        maxAge: config.authSessionTtlSeconds,
      });
    }

    const lanRestartRequired =
      (next.lanAccessEnabled && listenHost !== '0.0.0.0') ||
      (!next.lanAccessEnabled && listenHost === '0.0.0.0');

    return {
      ok: true,
      data: {
        demoMode: next.demoMode,
        autoSave: next.autoSave,
        autoBackup: next.autoBackup,
        lanAccessEnabled: next.lanAccessEnabled,
        hasLanPassword: Boolean(next.lanPasswordHash),
        lanRestartRequired,
      },
    };
  });

  // --- Dynamic Device Fleet CRUD --------------------------------------------
  app.get('/api/devices', async () => ({
    ok: true,
    data: db.listDevices().map(toPublicDevice),
  }));

  app.post('/api/devices', async (request, reply) => {
    const body = parseBody(DeviceCreateSchema, request.body);
    const created = db.createDevice(body);
    topology.clearCache();
    return reply.status(201).send({ ok: true, data: toPublicDevice(created) });
  });

  app.patch('/api/devices/:id', async (request) => {
    const { id } = request.params as { id: string };
    const body = parseBody(DeviceUpdateSchema, request.body);
    const updated = db.updateDevice(id, body);
    await sessions.drop(id);
    sessions.clearOverview(id);
    topology.clearCache();
    return { ok: true, data: toPublicDevice(updated) };
  });

  app.delete('/api/devices/:id', async (request) => {
    const { id } = request.params as { id: string };
    await sessions.drop(id);
    sessions.clearOverview(id);
    sessions.unsaved.delete(id);
    db.deleteDevice(id);
    topology.clearCache();
    return { ok: true };
  });

  // --- Serial Ports, Fleet Status, PC Ping ----------------------------------
  app.get('/api/serial-ports', async () => ({
    ok: true,
    data: await listAvailableSerialPorts(),
  }));

  app.get('/api/status', async () => {
    const settings = db.getSettings();
    const devices = db.listDevices();
    const serialPorts = devices.some((d) => d.method === 'serial')
      ? await listAvailableSerialPorts()
      : [];

    const statuses = await Promise.all(
      devices.map(async (dev): Promise<DeviceStatusDTO> => {
        const sessionOpen = sessions.hasOpenSession(dev.id);
        if (settings.demoMode) {
          return {
            deviceId: dev.id,
            state: 'online',
            text: 'En ligne (démo)',
            sessionOpen,
            latencyMs: 1.2,
          };
        }
        if (dev.method === 'serial') {
          const found = Boolean(dev.comPort && serialPorts.some((p) => p.device === dev.comPort));
          return {
            deviceId: dev.id,
            state: found ? 'online' : 'offline',
            text: found
              ? `Câble console détecté (${dev.comPort})`
              : 'Câble console non détecté',
            sessionOpen,
            latencyMs: null,
          };
        }
        if (!dev.host) {
          return {
            deviceId: dev.id,
            state: 'unconfigured',
            text: 'Adresse IP non renseignée',
            sessionOpen,
            latencyMs: null,
          };
        }
        if (sessionOpen) {
          return {
            deviceId: dev.id,
            state: 'online',
            text: 'En ligne (session active)',
            sessionOpen: true,
            latencyMs: null,
          };
        }
        const ping = await pcPing(dev.host, 1, 1000, false);
        if (ping.ok) {
          return {
            deviceId: dev.id,
            state: 'online',
            text: `En ligne (${ping.avgMs ?? '<1'} ms)`,
            sessionOpen: false,
            latencyMs: ping.avgMs,
          };
        }
        const tcpOk = await tcpCheck(dev.host, dev.port || (dev.method === 'ssh' ? 22 : 23), 1500);
        if (tcpOk) {
          return {
            deviceId: dev.id,
            state: 'online',
            text: 'En ligne',
            sessionOpen: false,
            latencyMs: null,
          };
        }
        return {
          deviceId: dev.id,
          state: 'offline',
          text: 'Ne répond pas',
          sessionOpen: false,
          latencyMs: null,
        };
      }),
    );

    const byId: Record<string, DeviceStatusDTO> = {};
    for (const s of statuses) {
      byId[s.deviceId] = s;
    }

    return {
      ok: true,
      data: {
        devices: byId,
        checkedAt: new Date().toLocaleTimeString('fr-FR', { hour12: false }),
      },
    };
  });

  app.post('/api/pc-ping', async (request) => {
    const body = parseBody(PingRequestSchema, request.body);
    const settings = db.getSettings();
    const res = await pcPing(body.target, body.count, 1000, settings.demoMode);
    return { ok: true, data: res };
  });

  // --- Device Operations ----------------------------------------------------
  app.post('/api/devices/:id/connect-test', async (request) => {
    const { id } = request.params as { id: string };
    await sessions.drop(id);
    const start = Date.now();
    const res = await sessions.call(id, async (sess) => {
      await sess.ensureEnable();
      return { prompt: sess.prompt, hostname: sess.hostname };
    });
    return {
      ok: true,
      data: {
        ...res,
        seconds: Math.round(((Date.now() - start) / 1000) * 10) / 10,
      },
    };
  });

  app.get('/api/devices/:id/overview', async (request) => {
    const { id } = request.params as { id: string };
    const query = request.query as { cached?: string };
    if (query.cached && sessions.overviews.has(id)) {
      return { ok: true, data: sessions.overviews.get(id) };
    }
    const overview = await sessions.call(id, async (sess, dev) =>
      fetchDeviceOverview(sess, dev.id, dev.type),
    );
    sessions.overviews.set(id, overview);
    return { ok: true, data: overview };
  });

  async function saveDeviceConfig(sess: CiscoSession, kind: DeviceKind): Promise<string> {
    if (!DEVICE_KINDS[kind].canSave) {
      return 'Le Catalyst 1900 enregistre automatiquement chaque modification.';
    }
    await sess.ensureEnable();
    const saveCmd =
      kind === 'cisco_smb' ? 'copy running-config startup-config' : 'write memory';
    let out = await sess.run(saveCmd, 60000, SAVE_ANSWERS);
    if (
      kind !== 'cisco_smb' &&
      (/Unrecognized|Invalid|Wrong number/i.test(out) || (!out.includes('OK') && !/Copy succeeded/i.test(out)))
    ) {
      out = await sess.run('copy running-config startup-config', 60000, SAVE_ANSWERS);
    }
    if (!out.includes('OK') && !/Copy succeeded/i.test(out)) {
      throw new DeviceError(`L'enregistrement a peut-être échoué : ${out.trim().slice(0, 200)}`);
    }
    return 'Configuration enregistrée : elle sera conservée après un redémarrage.';
  }

  app.post('/api/devices/:id/action', async (request) => {
    const { id } = request.params as { id: string };
    const body = parseBody(ActionExecuteSchema, request.body);
    const device = db.getDevice(id);
    const cachedOv = sessions.overviews.get(id);

    const built = buildCiscoAction(device.type, body.action, body.params, {
      kind: device.type,
      host: device.host,
      networkMethod: device.method === 'telnet' || device.method === 'ssh',
      interfaces: cachedOv?.interfaces ?? [],
    });

    const flatCommands = built.commands.map((c) => c.command);
    if (body.preview) {
      return {
        ok: true,
        data: {
          title: built.title,
          commands: flatCommands,
          warning: built.warning,
        },
      };
    }

    const settings = db.getSettings();
    try {
      const res = await sessions.call(id, async (sess, dev, s) => {
        const { transcript, errors } = await sess.configure(
          built.commands,
          config.commandTimeoutMs,
        );
        let savedMessage: string | undefined;
        if (errors.length === 0 && s.autoSave && DEVICE_KINDS[dev.type].canSave) {
          savedMessage = await saveDeviceConfig(sess, dev.type);
          sessions.unsaved.set(dev.id, false);
        } else if (DEVICE_KINDS[dev.type].canSave) {
          sessions.unsaved.set(dev.id, true);
        }
        return { transcript, errors, savedMessage };
      });

      const settingsUpdated: string[] = [];
      if (res.errors.length === 0) {
        if (built.settingsUpdate) {
          const patch = { ...built.settingsUpdate };
          if (patch.host && device.method === 'serial') {
            delete patch.host;
          }
          if (Object.keys(patch).length > 0) {
            db.updateDevice(id, patch);
            settingsUpdated.push(...Object.keys(patch).sort());
          }
        }
        if (built.settingsHint?.host) {
          db.updateDevice(id, { host: built.settingsHint.host });
        }
      }

      sessions.clearOverview(id);
      topology.clearCache();
      db.insertJournal({
        deviceId: id,
        deviceName: device.name,
        title: built.title,
        ok: res.errors.length === 0,
        message:
          res.errors.length > 0
            ? `Erreurs : ${res.errors.map((e) => e.message).join('; ')}`
            : 'OK',
        commands: flatCommands,
        demo: settings.demoMode,
      });

      return {
        ok: true,
        data: {
          title: built.title,
          commands: flatCommands,
          transcript: res.transcript,
          errors: res.errors,
          savedMessage: res.savedMessage,
          settingsUpdated,
          unsaved: sessions.unsaved.get(id) ?? false,
        },
      };
    } catch (err) {
      if (
        (err instanceof TransportError || err instanceof CommandTimeoutError) &&
        built.mayDisconnect
      ) {
        if (built.settingsUpdate) {
          db.updateDevice(id, built.settingsUpdate);
        }
        sessions.unsaved.set(id, DEVICE_KINDS[device.type].canSave);
        const msg =
          "La connexion a été coupée, ce qui était attendu après ce changement. " +
          (built.settingsUpdate?.host
            ? `L'application utilisera désormais l'adresse ${built.settingsUpdate.host}. `
            : '') +
          (DEVICE_KINDS[device.type].canSave
            ? 'Pensez à reconnecter puis à cliquer sur « Enregistrer » pour garder ce réglage.'
            : '');
        db.insertJournal({
          deviceId: id,
          deviceName: device.name,
          title: built.title,
          ok: true,
          message: msg,
          commands: flatCommands,
          demo: settings.demoMode,
        });
        return {
          ok: true,
          data: {
            title: built.title,
            disconnected: true,
            message: msg,
            commands: flatCommands,
            errors: [],
          },
        };
      }

      if (err instanceof CommandTimeoutError) {
        app.log.warn(
          {
            deviceId: id,
            action: body.action,
            partialTail: err.partial.slice(-240),
          },
          'Cisco action command timeout',
        );
      }
      const msg = err instanceof Error ? err.message : String(err);
      db.insertJournal({
        deviceId: id,
        deviceName: device.name,
        title: built.title,
        ok: false,
        message: msg,
        commands: flatCommands,
        demo: settings.demoMode,
      });
      throw err;
    }
  });

  app.post('/api/devices/:id/save', async (request) => {
    const { id } = request.params as { id: string };
    const device = db.getDevice(id);
    const settings = db.getSettings();
    const message = await sessions.call(id, async (sess, dev) =>
      saveDeviceConfig(sess, dev.type),
    );
    sessions.unsaved.set(id, false);
    db.insertJournal({
      deviceId: id,
      deviceName: device.name,
      title: 'Enregistrer la configuration',
      ok: true,
      message,
      commands: [
        device.type === 'cisco_smb' ? 'copy running-config startup-config' : 'write memory',
      ],
      demo: settings.demoMode,
    });
    return { ok: true, data: { message } };
  });

  app.post('/api/devices/:id/reload', async (request) => {
    const { id } = request.params as { id: string };
    const body = parseBody(ReloadDeviceSchema, request.body);
    const device = db.getDevice(id);
    const settings = db.getSettings();

    await sessions.call(id, async (sess, dev) => {
      if (body.saveFirst) {
        await saveDeviceConfig(sess, dev.type);
      }
      await sess.ensureEnable();
      try {
        await sess.run('reload', 20000, RELOAD_ANSWERS);
      } catch (err) {
        if (!(err instanceof TransportError) && !(err instanceof CommandTimeoutError)) {
          throw err;
        }
      }
    });

    await sessions.drop(id);
    sessions.unsaved.set(id, false);
    sessions.clearOverview(id);
    db.insertJournal({
      deviceId: id,
      deviceName: device.name,
      title: "Redémarrage de l'appareil",
      ok: true,
      message: 'Redémarrage lancé',
      commands: ['reload'],
      demo: settings.demoMode,
    });
    return {
      ok: true,
      data: {
        message: "Redémarrage lancé. L'appareil sera de nouveau joignable dans 2 à 5 minutes.",
      },
    };
  });

  app.post('/api/devices/:id/command', async (request) => {
    const { id } = request.params as { id: string };
    const body = parseBody(CommandExecuteSchema, request.body);
    const cmd = body.command.trimEnd();

    if (cmd.includes('?')) {
      throw new ValidationError(
        "Le « ? » (aide Cisco) n'est pas pris en charge ici. Utilisez les raccourcis de commandes courantes.",
      );
    }
    // Reject ASCII control characters
    for (let i = 0; i < cmd.length; i += 1) {
      if (cmd.charCodeAt(i) < 0x20) {
        throw new ValidationError('Commande invalide.');
      }
    }
    if (DANGEROUS_COMMAND_REGEX.test(cmd) && !body.confirmed) {
      return {
        ok: false,
        needsConfirm: true,
        error:
          "Cette commande peut effacer, redémarrer ou modifier l'appareil en profondeur. Êtes-vous sûr ?",
      };
    }

    const device = db.getDevice(id);
    const settings = db.getSettings();
    const res = await sessions.call(id, async (sess, dev) => {
      let output = '';
      let waiting = false;
      try {
        output = await sess.run(cmd, body.timeoutMs ?? 45000);
      } catch (err) {
        if (err instanceof CommandTimeoutError) {
          output = CiscoSession.stripOutput(err.partial, cmd);
          waiting = true;
        } else {
          throw err;
        }
      }
      if (
        !waiting &&
        /^\s*(conf|int|line|router|vlan|ip\s|no\s|host|enable\s+s|user|banner)/i.test(cmd) &&
        DEVICE_KINDS[dev.type].canSave &&
        sess.prompt.includes('(config')
      ) {
        sessions.unsaved.set(dev.id, true);
      }
      return { output, prompt: sess.prompt, waiting };
    });

    if (DANGEROUS_COMMAND_REGEX.test(cmd) || res.prompt.includes('(config')) {
      db.insertJournal({
        deviceId: id,
        deviceName: device.name,
        title: 'Terminal',
        ok: true,
        message: '',
        commands: [cmd],
        demo: settings.demoMode,
      });
    }
    if (res.prompt.includes('(config') || /^\s*(wr|copy)/i.test(cmd)) {
      sessions.clearOverview(id);
    }

    return { ok: true, data: res };
  });

  app.post('/api/devices/:id/ping', async (request) => {
    const { id } = request.params as { id: string };
    const body = parseBody(PingRequestSchema, request.body);
    const target = validateIpv4(body.target, 'Adresse à tester');

    const data = await sessions.call(id, async (sess) => {
      await sess.ensureEnable();
      let output: string;
      try {
        output = await sess.run(`ping ${target}`, 45000);
      } catch (err) {
        if (err instanceof CommandTimeoutError) {
          await sess.abort();
          output = err.partial;
        } else {
          throw err;
        }
      }
      return parseCiscoPing(output);
    });
    return { ok: true, data };
  });

  app.post('/api/devices/:id/traceroute', async (request) => {
    const { id } = request.params as { id: string };
    const body = parseBody(TracerouteRequestSchema, request.body);
    const target = validateIpv4(body.target, 'Adresse à tester');

    const data = await sessions.call(id, async (sess, dev) => {
      if (!DEVICE_KINDS[dev.type].supportsTraceroute) {
        throw new DeviceError('Le Catalyst 1900 ne prend pas en charge la commande traceroute.', 400);
      }
      await sess.ensureEnable();
      let output: string;
      try {
        output = await sess.run(`traceroute ${target}`, 75000);
      } catch (err) {
        if (err instanceof CommandTimeoutError) {
          await sess.abort();
          output = `${err.partial}\n(arrêté après 75 secondes)`;
        } else {
          throw err;
        }
      }
      const parsed = parseCiscoTraceroute(output, target);
      return { output, ...parsed };
    });
    return { ok: true, data };
  });

  app.get('/api/devices/:id/neighbors', async (request) => {
    const { id } = request.params as { id: string };
    const data = await sessions.call(id, async (sess) => {
      await sess.ensureEnable();
      const output = await sess.run('show cdp neighbors', 20000);
      return { output, neighbors: parseCdpNeighbors(output) };
    });
    return { ok: true, data };
  });

  app.get('/api/devices/:id/running-config', async (request) => {
    const { id } = request.params as { id: string };
    const configText = await sessions.call(id, async (sess) => {
      await sess.ensureEnable();
      return sess.run('show running-config', 90000);
    });
    return { ok: true, data: { config: configText } };
  });

  // --- Backups, Diff, 1-Click Restore ---------------------------------------
  app.post('/api/devices/:id/backup', async (request, reply) => {
    const { id } = request.params as { id: string };
    const created = await backups.createBackup(id, false);
    return reply.status(201).send({ ok: true, data: created });
  });

  app.get('/api/backups', async (request) => {
    const q = parseBody(BackupListQuerySchema, request.query);
    const paged = db.listBackups(q);
    return {
      ok: true,
      data: {
        ...paged,
        items: paged.items.map(toBackupDTO),
      },
    };
  });

  app.get('/api/backups/diff', async (request) => {
    const q = parseBody(BackupDiffQuerySchema, request.query);
    const diffRes = await backups.diffBackups(q);
    return { ok: true, data: diffRes };
  });

  app.get('/api/backups/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as { download?: string };
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      throw new ValidationError('Identifiant de sauvegarde invalide.');
    }
    const { backup, content } = backups.readBackupContent(numericId);
    if (query.download === '1' || query.download === 'true') {
      reply.header('Content-Disposition', `attachment; filename="${backup.filename}"`);
      return reply.type('text/plain; charset=utf-8').send(content);
    }
    return { ok: true, data: { backup: toBackupDTO(backup), content } };
  });

  app.delete('/api/backups/:id', async (request) => {
    const { id } = request.params as { id: string };
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      throw new ValidationError('Identifiant de sauvegarde invalide.');
    }
    backups.deleteBackup(numericId);
    return { ok: true };
  });

  app.post('/api/backups/:id/restore', async (request) => {
    const { id } = request.params as { id: string };
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      throw new ValidationError('Identifiant de sauvegarde invalide.');
    }
    const body = parseBody(BackupRestoreSchema, request.body);
    const result = await backups.restoreBackup(numericId, body);
    return { ok: true, data: result };
  });

  app.post('/api/backups/open-folder', async () => {
    if (process.platform === 'win32') {
      execFile('explorer.exe', [config.backupDir], { windowsHide: true }, () => undefined);
    } else if (process.platform === 'darwin') {
      execFile('open', [config.backupDir], () => undefined);
    }
    return { ok: true };
  });

  // --- Network Topology & Endpoint Aliases ----------------------------------
  app.get('/api/topology', async (request) => {
    const query = request.query as { cached?: string };
    const useCache = query.cached === '1' || query.cached === 'true';
    const data = await topology.getTopology(useCache);
    return { ok: true, data };
  });

  app.put('/api/topology/aliases', async (request) => {
    const body = parseBody(EndpointAliasUpsertSchema, request.body);
    const normalized = normalizeMac(body.mac);
    if (!normalized) {
      throw new ValidationError('Adresse MAC invalide.');
    }
    const saved = db.upsertEndpointAlias({
      mac: normalized,
      label: body.label,
      icon: body.icon,
      notes: body.notes,
      panelUrl: body.panelUrl,
    });
    topology.clearCache();
    return { ok: true, data: saved };
  });

  app.delete('/api/topology/aliases/:mac', async (request) => {
    const { mac } = request.params as { mac: string };
    const normalized = normalizeMac(decodeURIComponent(mac));
    if (!normalized) {
      throw new ValidationError('Adresse MAC invalide.');
    }
    db.deleteEndpointAlias(normalized);
    topology.clearCache();
    return { ok: true };
  });

  // --- PoE, DHCP Leases, Wake-on-LAN, IPAM & Monitoring 24/7 ----------------
  app.get('/api/devices/:id/poe', async (request) => {
    const { id } = request.params as { id: string };
    const data = await sessions.call(id, async (sess, dev) => {
      if (DEVICE_KINDS[dev.type].role !== 'switch' || dev.type === 'cat1900') {
        return { supported: false, totalWatts: 0, usedWatts: 0, remainingWatts: 0, ports: [] };
      }
      await sess.ensureEnable();
      try {
        const raw = await sess.run('show power inline', 20000);
        return parsePowerInline(raw);
      } catch {
        return { supported: false, totalWatts: 0, usedWatts: 0, remainingWatts: 0, ports: [] };
      }
    });
    return { ok: true, data };
  });

  app.get('/api/devices/:id/dhcp', async (request) => {
    const { id } = request.params as { id: string };
    const data = await sessions.call(id, async (sess, dev) => {
      if (DEVICE_KINDS[dev.type].role !== 'router') {
        return { pools: [], leases: [] };
      }
      await sess.ensureEnable();
      let leases: ReturnType<typeof parseCiscoDhcpBindingsDetailed> = [];
      let pools: ReturnType<typeof parseCiscoDhcpPools> = [];
      try {
        leases = parseCiscoDhcpBindingsDetailed(await sess.run('show ip dhcp binding', 20000));
      } catch {
        leases = [];
      }
      try {
        pools = parseCiscoDhcpPools(await sess.run('show running-config', 45000));
      } catch {
        pools = [];
      }
      return { pools, leases };
    });
    return { ok: true, data };
  });

  app.delete('/api/devices/:id/dhcp/bindings/:ip', async (request) => {
    const { id, ip } = request.params as { id: string; ip: string };
    const safeIp = validateIpv4(decodeURIComponent(ip), 'Adresse IP du bail');
    const device = db.getDevice(id);
    const settings = db.getSettings();
    await sessions.call(id, async (sess) => {
      await sess.ensureEnable();
      await sess.run(`clear ip dhcp binding ${safeIp}`, 15000);
    });
    topology.clearCache();
    db.insertJournal({
      deviceId: id,
      deviceName: device.name,
      title: `Libérer le bail DHCP ${safeIp}`,
      ok: true,
      message: 'Bail DHCP libéré',
      commands: [`clear ip dhcp binding ${safeIp}`],
      demo: settings.demoMode,
    });
    return { ok: true };
  });

  app.post('/api/wol', async (request) => {
    const body = parseBody(WolRequestSchema, request.body);
    const settings = db.getSettings();
    const res = await sendWakeOnLan(body.mac, body.ip, settings.demoMode);
    return { ok: true, data: res };
  });

  app.get('/api/ipam', async () => {
    const data = await ipam.buildPlan();
    return { ok: true, data };
  });

  app.get('/api/monitor', async () => {
    return { ok: true, data: monitor.getDashboard() };
  });

  app.patch('/api/monitor/config', async (request) => {
    const body = parseBody(MonitorConfigUpdateSchema, request.body);
    const updated = db.updateMonitorConfig(body);
    if (config.nodeEnv !== 'test') {
      monitor.reschedule();
    }
    return { ok: true, data: db.toPublicMonitorConfig(updated) };
  });

  app.post('/api/monitor/targets', async (request, reply) => {
    const body = parseBody(MonitorTargetCreateSchema, request.body);
    const created = monitor.addTarget(body);
    return reply.status(201).send({ ok: true, data: created });
  });

  app.delete('/api/monitor/targets/:id', async (request) => {
    const { id } = request.params as { id: string };
    db.deleteMonitorTarget(id);
    return { ok: true };
  });

  app.post('/api/monitor/check-now', async () => {
    await monitor.runCheckCycle();
    return { ok: true, data: monitor.getDashboard() };
  });

  app.post('/api/monitor/test-alert', async () => {
    const res = await monitor.sendTestAlert();
    return { ok: true, data: res };
  });

  // --- Interactive Discord Bot ----------------------------------------------
  app.get('/api/discord-bot', async () => {
    return { ok: true, data: discordBot.getDashboard() };
  });

  app.patch('/api/discord-bot/config', async (request) => {
    const body = parseBody(DiscordBotConfigUpdateSchema, request.body);
    db.updateDiscordBotConfig(body);
    if (config.nodeEnv !== 'test') {
      discordBot.reconnect();
    }
    return { ok: true, data: discordBot.getDashboard() };
  });

  app.post('/api/discord-bot/reconnect', async () => {
    if (config.nodeEnv !== 'test') {
      discordBot.reconnect();
    }
    return { ok: true, data: discordBot.getDashboard() };
  });

  // --- Diagnostic & Journal -------------------------------------------------
  app.post('/api/diagnostic', async () => {
    const report = await diagnostic.runFullDiagnostic();
    return { ok: true, data: report };
  });

  app.get('/api/journal', async (request) => {
    const q = parseBody(JournalQuerySchema, request.query);
    return { ok: true, data: db.listJournal(q) };
  });

  app.post('/api/shutdown', async () => {
    if (config.nodeEnv !== 'test') {
      setTimeout(() => {
        void stopBackgroundTasks().finally(() => process.exit(0));
      }, 400);
    }
    return { ok: true };
  });

  // --- Static Frontend SPA (Production build) -------------------------------
  if (fs.existsSync(config.webDistDir)) {
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      prefix: '/',
      wildcard: false,
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.status(404).send({ ok: false, code: 'NOT_FOUND', error: 'Route API introuvable.' });
      }
      return reply.sendFile('index.html');
    });
  }

  // --- Background Scheduler (Daily auto-backup + Idle reaper) ---------------
  let backupTimer: ReturnType<typeof setInterval> | null = null;

  const runDailyAutoBackupCheck = async (): Promise<void> => {
    try {
      const settings = db.getSettings();
      if (!settings.autoBackup || settings.demoMode) {
        return;
      }
      const now = Date.now();
      for (const dev of db.listDevices()) {
        if (dev.method !== 'serial' && !dev.host) {
          continue;
        }
        const last = db.getLatestRealBackupTime(dev.id);
        if (!last || now - last.getTime() > 24 * 3600 * 1000) {
          try {
            await backups.createBackup(dev.id, true);
          } catch (err) {
            app.log.warn({ err, deviceId: dev.id }, 'Sauvegarde quotidienne impossible');
          }
        }
      }
    } catch (err) {
      app.log.error({ err }, 'Erreur dans la boucle de sauvegarde automatique');
    }
  };

  function startBackgroundTasks(): void {
    sessions.startReaper();
    monitor.start();
    discordBot.start();
    if (!backupTimer) {
      backupTimer = setInterval(() => {
        void runDailyAutoBackupCheck();
      }, config.backupCheckIntervalMs);
      backupTimer.unref();
    }
  }

  async function stopBackgroundTasks(): Promise<void> {
    sessions.stopReaper();
    monitor.stop();
    discordBot.stop();
    if (backupTimer) {
      clearInterval(backupTimer);
      backupTimer = null;
    }
    await sessions.dropAll();
    await app.close();
    db.close();
  }

  return {
    app,
    db,
    sessions,
    backups,
    discordBot,
    config,
    listenHost,
    startBackgroundTasks,
    stopBackgroundTasks,
  };
}
