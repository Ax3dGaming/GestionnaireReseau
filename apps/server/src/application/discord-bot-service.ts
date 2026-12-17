import type {
  DiscordBotConnectionState,
  DiscordBotDashboardDTO,
  DiscordBotLogEntryDTO,
  DiscordBotStatusDTO,
} from '@gr/shared';
import {
  DISCORD_BOT_COMMANDS_INFO,
  DISCORD_SLASH_COMMANDS,
  DiscordCommandHandler,
  type DiscordCommandDeps,
  type DiscordInteractionReply,
} from './discord-commands.js';

const DISCORD_API_BASE = 'https://discord.com/api/v10';
const FATAL_CLOSE_CODES = new Set([4004, 4010, 4011, 4013, 4014]);

interface GatewayPayload {
  op: number;
  d: unknown;
  s?: number | null;
  t?: string | null;
}

interface DiscordInteractionUser {
  id: string;
  username?: string;
  global_name?: string | null;
}

interface DiscordInteractionOption {
  name: string;
  value?: string | number | boolean;
}

interface DiscordInteractionData {
  name?: string;
  options?: DiscordInteractionOption[];
  custom_id?: string;
}

interface DiscordInteractionPayload {
  id: string;
  type: number;
  token: string;
  application_id: string;
  channel_id?: string;
  guild_id?: string;
  member?: { user?: DiscordInteractionUser };
  user?: DiscordInteractionUser;
  data?: DiscordInteractionData;
}

function describeCloseCode(code: number): string {
  switch (code) {
    case 4004:
      return 'Token du bot Discord invalide ou révoqué.';
    case 4013:
    case 4014:
      return 'Intents Discord refusés par le portail développeur.';
    default:
      return `Connexion Discord fermée (code ${code}).`;
  }
}

export class DiscordBotService {
  private readonly deps: DiscordCommandDeps;
  readonly commands: DiscordCommandHandler;

  private ws: WebSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatAcked = true;
  private lastSeq: number | null = null;
  private sessionId: string | null = null;
  private resumeGatewayUrl: string | null = null;
  private backoffMs = 3000;
  private intentionallyStopped = false;

  private state: DiscordBotConnectionState = 'disabled';
  private botTag: string | null = null;
  private applicationId: string | null = null;
  private registeredCommandsCount = 0;
  private lastConnectedAt: string | null = null;
  private lastError: string | null = null;

  private logSeq = 1;
  private readonly recentLogs: DiscordBotLogEntryDTO[] = [];

  constructor(deps: DiscordCommandDeps) {
    this.deps = deps;
    this.commands = new DiscordCommandHandler(deps);
  }

  getStatus(): DiscordBotStatusDTO {
    return {
      state: this.state,
      botTag: this.botTag,
      applicationId: this.applicationId,
      registeredCommandsCount: this.registeredCommandsCount,
      lastConnectedAt: this.lastConnectedAt,
      lastError: this.lastError,
    };
  }

  getDashboard(): DiscordBotDashboardDTO {
    const cfg = this.deps.db.getDiscordBotConfig();
    return {
      config: this.deps.db.toPublicDiscordBotConfig(cfg),
      status: this.getStatus(),
      commands: DISCORD_BOT_COMMANDS_INFO,
      recentLogs: [...this.recentLogs],
    };
  }

  private pushLog(entry: Omit<DiscordBotLogEntryDTO, 'id' | 'timestamp'>): void {
    this.recentLogs.unshift({
      id: this.logSeq++,
      timestamp: new Date().toLocaleTimeString('fr-FR', { hour12: false }),
      ...entry,
    });
    if (this.recentLogs.length > 40) {
      this.recentLogs.length = 40;
    }
  }

  start(): void {
    const cfg = this.deps.db.getDiscordBotConfig();
    if (!cfg.enabled) {
      this.stop();
      return;
    }
    if (!cfg.botToken) {
      this.stop();
      this.state = 'error';
      this.lastError = 'Bot activé mais aucun token n’est renseigné.';
      return;
    }
    this.intentionallyStopped = false;
    void this.connect(false);
  }

  stop(): void {
    this.intentionallyStopped = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close(1000, 'shutdown');
      } catch {
        // ignore close error
      }
      this.ws = null;
    }
    this.sessionId = null;
    this.resumeGatewayUrl = null;
    this.lastSeq = null;
    this.state = 'disabled';
    this.lastError = null;
  }

  reconnect(): void {
    this.stop();
    this.backoffMs = 3000;
    this.start();
  }

  private clearTimers(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(tryResume: boolean): void {
    if (this.intentionallyStopped) return;
    if (this.reconnectTimer) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 60000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect(tryResume);
    }, delay);
    this.reconnectTimer.unref();
  }

  private async connect(tryResume: boolean): Promise<void> {
    const cfg = this.deps.db.getDiscordBotConfig();
    if (this.intentionallyStopped || !cfg.enabled || !cfg.botToken) {
      return;
    }

    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close(1000, 'reconnecting');
      } catch {
        // ignore
      }
      this.ws = null;
    }

    this.state = 'connecting';
    this.lastError = null;

    let gatewayBaseUrl = this.resumeGatewayUrl;
    if (!tryResume || !gatewayBaseUrl) {
      try {
        const res = await fetch(`${DISCORD_API_BASE}/gateway/bot`, {
          headers: { Authorization: `Bot ${cfg.botToken}` },
          signal: AbortSignal.timeout(10000),
        });
        if (res.status === 401) {
          this.state = 'error';
          this.lastError =
            'Token du bot Discord invalide ou révoqué. Vérifie-le sur le Discord Developer Portal.';
          return;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as { url?: string };
        gatewayBaseUrl = json.url ?? 'wss://gateway.discord.gg';
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.state = 'error';
        this.lastError = `Impossible de joindre Discord (${msg}). Nouvelle tentative automatique…`;
        this.scheduleReconnect(false);
        return;
      }
    }

    const wsUrl = `${gatewayBaseUrl.replace(/\/+$/, '')}/?v=10&encoding=json`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.addEventListener('message', (event) => {
      try {
        const text = typeof event.data === 'string' ? event.data : String(event.data);
        const payload = JSON.parse(text) as GatewayPayload;
        this.handleGatewayPayload(payload, cfg.botToken, tryResume);
      } catch {
        // ignore malformed gateway frame
      }
    });

    ws.addEventListener('close', (event) => {
      if (this.ws === ws) {
        this.ws = null;
      }
      this.clearTimers();
      if (this.intentionallyStopped) {
        return;
      }
      const code = event.code;
      if (FATAL_CLOSE_CODES.has(code)) {
        this.state = 'error';
        this.lastError = describeCloseCode(code);
        return;
      }
      this.state = 'connecting';
      this.lastError = `${describeCloseCode(code)} Reconnexion…`;
      const canResume = Boolean(this.sessionId && this.lastSeq !== null);
      this.scheduleReconnect(canResume);
    });

    ws.addEventListener('error', () => {
      // 'close' event always follows and triggers reconnect
    });
  }

  private sendGateway(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private startHeartbeat(intervalMs: number): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }
    this.heartbeatAcked = true;
    this.heartbeatTimer = setInterval(() => {
      if (!this.heartbeatAcked) {
        // Missed ACK: reconnect & resume
        try {
          this.ws?.close(4000, 'zombie heartbeat');
        } catch {
          // ignore
        }
        return;
      }
      this.heartbeatAcked = false;
      this.sendGateway({ op: 1, d: this.lastSeq });
    }, intervalMs);
    this.heartbeatTimer.unref();
  }

  private handleGatewayPayload(
    payload: GatewayPayload,
    token: string,
    tryResume: boolean,
  ): void {
    if (typeof payload.s === 'number') {
      this.lastSeq = payload.s;
    }

    switch (payload.op) {
      case 10: {
        // HELLO
        const d = payload.d as { heartbeat_interval?: number };
        const interval = Math.max(5000, Number(d?.heartbeat_interval ?? 41250));
        this.startHeartbeat(interval);

        if (tryResume && this.sessionId && this.lastSeq !== null) {
          this.sendGateway({
            op: 6,
            d: {
              token,
              session_id: this.sessionId,
              seq: this.lastSeq,
            },
          });
        } else {
          this.sendGateway({
            op: 2,
            d: {
              token,
              // GUILDS (1 << 0) only: slash commands & button interactions require NO privileged intents
              intents: 1,
              properties: {
                os: process.platform,
                browser: 'gestionnaire-reseau-v2',
                device: 'gestionnaire-reseau-v2',
              },
              presence: {
                status: 'online',
                afk: false,
                since: null,
                activities: [{ name: 'le réseau (/status)', type: 3 }],
              },
            },
          });
        }
        break;
      }

      case 1:
        // Immediate heartbeat requested
        this.sendGateway({ op: 1, d: this.lastSeq });
        break;

      case 11:
        // HEARTBEAT_ACK
        this.heartbeatAcked = true;
        break;

      case 7:
        // RECONNECT requested by Discord
        try {
          this.ws?.close(4000, 'discord requested reconnect');
        } catch {
          // ignore
        }
        break;

      case 9: {
        // INVALID_SESSION
        const resumable = payload.d === true;
        if (!resumable) {
          this.sessionId = null;
          this.resumeGatewayUrl = null;
          this.lastSeq = null;
        }
        try {
          this.ws?.close(4000, 'invalid session');
        } catch {
          // ignore
        }
        break;
      }

      case 0: {
        // DISPATCH
        if (payload.t === 'READY') {
          const d = payload.d as {
            session_id?: string;
            resume_gateway_url?: string;
            user?: { username?: string; discriminator?: string };
            application?: { id?: string };
          };
          this.sessionId = d.session_id ?? null;
          this.resumeGatewayUrl = d.resume_gateway_url ?? null;
          this.applicationId = d.application?.id ?? null;
          const uname = d.user?.username ?? 'Bot';
          const disc = d.user?.discriminator;
          this.botTag = disc && disc !== '0' ? `${uname}#${disc}` : `@${uname}`;
          this.state = 'connected';
          this.lastError = null;
          this.backoffMs = 3000;
          this.lastConnectedAt = new Date().toLocaleTimeString('fr-FR', { hour12: false });

          if (this.applicationId) {
            void this.registerSlashCommands(this.applicationId, token);
          }
        } else if (payload.t === 'RESUMED') {
          this.state = 'connected';
          this.lastError = null;
          this.backoffMs = 3000;
        } else if (payload.t === 'INTERACTION_CREATE') {
          void this.handleInteraction(payload.d as DiscordInteractionPayload);
        }
        break;
      }
    }
  }

  private async registerSlashCommands(applicationId: string, token: string): Promise<void> {
    const cfg = this.deps.db.getDiscordBotConfig();
    const url = cfg.guildId
      ? `${DISCORD_API_BASE}/applications/${applicationId}/guilds/${cfg.guildId}/commands`
      : `${DISCORD_API_BASE}/applications/${applicationId}/commands`;

    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: {
          Authorization: `Bot ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(DISCORD_SLASH_COMMANDS),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        this.lastError = `Échec de synchronisation des commandes Discord (HTTP ${res.status}${text ? `: ${text.slice(0, 140)}` : ''}).`;
        return;
      }
      const list = (await res.json()) as unknown[];
      this.registeredCommandsCount = Array.isArray(list)
        ? list.length
        : DISCORD_SLASH_COMMANDS.length;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = `Erreur synchro slash commands : ${msg}`;
    }
  }

  private async postInteractionCallback(
    interactionId: string,
    interactionToken: string,
    body: unknown,
  ): Promise<void> {
    await fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
  }

  private async editOriginalInteractionReply(
    applicationId: string,
    interactionToken: string,
    reply: DiscordInteractionReply,
  ): Promise<void> {
    await fetch(
      `${DISCORD_API_BASE}/webhooks/${applicationId}/${interactionToken}/messages/@original`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          embeds: reply.embeds,
          components: reply.components ?? [],
        }),
        signal: AbortSignal.timeout(15000),
      },
    );
  }

  private async handleInteraction(interaction: DiscordInteractionPayload): Promise<void> {
    const user = interaction.member?.user ?? interaction.user;
    const userId = user?.id ?? '';
    const username = user?.global_name || user?.username || 'inconnu';
    const channelId = interaction.channel_id ?? '';
    const appId = interaction.application_id || this.applicationId || '';

    try {
      // Type 2: Slash Command
      if (interaction.type === 2 && interaction.data?.name) {
        const cmdName = interaction.data.name;
        const options: Record<string, string | number | boolean | undefined> = {};
        for (const opt of interaction.data.options ?? []) {
          options[opt.name] = opt.value;
        }
        const optSummary = Object.entries(options)
          .map(([k, v]) => `${k}:${String(v)}`)
          .join(' ');
        const cmdLabel = optSummary ? `/${cmdName} ${optSummary}` : `/${cmdName}`;

        // Quick authorization check before deferring so unauthorized replies are ephemeral
        const auth = this.commands.checkAuthorization(userId, channelId);
        if (!auth.ok) {
          await this.postInteractionCallback(interaction.id, interaction.token, {
            type: 4,
            data: {
              flags: 64,
              embeds: [{ title: 'Accès refusé', description: auth.reason, color: 0xdc2626 }],
            },
          });
          this.pushLog({
            userId,
            username,
            command: cmdLabel,
            ok: false,
            summary: 'Accès refusé',
          });
          return;
        }

        // Immediately acknowledge (<3s Discord requirement) so Cisco SSH calls can finish calmly
        await this.postInteractionCallback(interaction.id, interaction.token, {
          type: 5,
        });

        const reply = await this.commands.executeSlashCommand({
          userId,
          username,
          channelId,
          name: cmdName,
          options,
        });

        await this.editOriginalInteractionReply(appId, interaction.token, reply);
        this.pushLog({
          userId,
          username,
          command: cmdLabel,
          ok: reply.ok,
          summary: reply.logSummary,
        });
        return;
      }

      // Type 3: Message Component (Confirm / Cancel button)
      if (interaction.type === 3 && interaction.data?.custom_id) {
        const customId = interaction.data.custom_id;
        await this.postInteractionCallback(interaction.id, interaction.token, {
          type: 6,
        });

        const reply = await this.commands.executeButtonAction({
          userId,
          username,
          channelId,
          customId,
        });

        await this.editOriginalInteractionReply(appId, interaction.token, reply);
        this.pushLog({
          userId,
          username,
          command: customId.startsWith('confirm:') ? 'Bouton Confirmer' : 'Bouton Annuler',
          ok: reply.ok,
          summary: reply.logSummary,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.pushLog({
        userId,
        username,
        command: interaction.data?.name ? `/${interaction.data.name}` : 'interaction',
        ok: false,
        summary: msg.slice(0, 120),
      });
    }
  }
}
