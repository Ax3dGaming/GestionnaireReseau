import type {
  MonitorDashboardDTO,
  MonitorTargetKind,
  MonitorTargetStatusDTO,
} from '@gr/shared';
import type { AppDatabase, StoredMonitorConfig, StoredMonitorTarget } from '../infrastructure/db/database.js';
import { pcPing } from './network-probe.js';

interface TargetLiveState {
  status: 'up' | 'down' | 'unknown';
  latencyMs: number | null;
  lastCheckedAt: string | null;
  consecutiveFailures: number;
}

export class MonitorService {
  private readonly db: AppDatabase;
  private readonly live = new Map<string, TargetLiveState>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private runningCycle = false;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  start(): void {
    this.reschedule();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  reschedule(): void {
    this.stop();
    const cfg = this.db.getMonitorConfig();
    if (!cfg.enabled) {
      return;
    }
    const ms = Math.max(30, cfg.intervalSeconds) * 1000;
    this.timer = setInterval(() => {
      void this.runCheckCycle();
    }, ms);
    this.timer.unref();
  }

  syncManagedDevices(): void {
    const devices = this.db.listDevices();
    const existing = this.db.listMonitorTargets();

    for (const dev of devices) {
      if (!dev.host) continue;
      const targetId = `dev-${dev.id}`;
      const found = existing.find((t) => t.id === targetId || t.managedDeviceId === dev.id);
      if (!found) {
        this.db.upsertMonitorTarget({
          id: targetId,
          name: dev.name,
          host: dev.host,
          kind: 'cisco',
          enabled: true,
          managedDeviceId: dev.id,
        });
      } else if (found.managedDeviceId === dev.id && (found.host !== dev.host || found.name !== dev.name)) {
        this.db.upsertMonitorTarget({
          id: found.id,
          name: dev.name,
          host: dev.host,
          kind: 'cisco',
          enabled: found.enabled,
          managedDeviceId: dev.id,
        });
      }
    }
  }

  async runCheckCycle(): Promise<void> {
    if (this.runningCycle) return;
    this.runningCycle = true;
    try {
      this.syncManagedDevices();
      const settings = this.db.getSettings();
      const cfg = this.db.getMonitorConfig();
      const targets = this.db.listMonitorTargets().filter((t) => t.enabled);

      await Promise.all(
        targets.map((target) => this.checkTarget(target, settings.demoMode, cfg)),
      );
    } finally {
      this.runningCycle = false;
    }
  }

  private async checkTarget(
    target: StoredMonitorTarget,
    demoMode: boolean,
    cfg: StoredMonitorConfig,
  ): Promise<void> {
    let ok = false;
    let latencyMs: number | null = null;
    try {
      const res = await pcPing(target.host, 1, 1000, demoMode);
      ok = res.ok;
      latencyMs = res.avgMs;
    } catch {
      ok = false;
    }

    const nowStr = new Date().toLocaleTimeString('fr-FR', { hour12: false });
    this.db.insertMonitorCheck(target.id, ok, latencyMs);

    const prev = this.live.get(target.id) ?? {
      status: 'unknown' as const,
      latencyMs: null,
      lastCheckedAt: null,
      consecutiveFailures: 0,
    };

    if (ok) {
      const wasDown = prev.status === 'down';
      this.live.set(target.id, {
        status: 'up',
        latencyMs,
        lastCheckedAt: nowStr,
        consecutiveFailures: 0,
      });

      if (wasDown) {
        const msg = `${target.name} (${target.host}) est de nouveau en ligne${latencyMs !== null ? ` (${latencyMs} ms)` : ''}.`;
        let notified = false;
        if (cfg.notifyOnRecovery) {
          notified = await this.dispatchExternalAlert(cfg, '✅ Rétablissement réseau', msg, true);
        }
        this.db.insertMonitorEvent({
          targetId: target.id,
          targetName: target.name,
          host: target.host,
          status: 'up',
          message: msg,
          notified,
        });
      }
    } else {
      const nextFails = prev.consecutiveFailures + 1;
      // Trigger DOWN transition after 2 consecutive failures (or immediately on first check if previously up and manual)
      const isNowDown = nextFails >= 2 || prev.status === 'down';
      const becameDown = prev.status !== 'down' && isNowDown;

      this.live.set(target.id, {
        status: isNowDown ? 'down' : prev.status === 'unknown' ? 'down' : prev.status,
        latencyMs: null,
        lastCheckedAt: nowStr,
        consecutiveFailures: nextFails,
      });

      if (becameDown) {
        const msg = `${target.name} (${target.host}) ne répond plus au ping (${nextFails} échecs consécutifs).`;
        let notified = false;
        if (cfg.notifyOnDown) {
          notified = await this.dispatchExternalAlert(cfg, '🚨 Panne détectée', msg, false);
        }
        this.db.insertMonitorEvent({
          targetId: target.id,
          targetName: target.name,
          host: target.host,
          status: 'down',
          message: msg,
          notified,
        });
      }
    }
  }

  async sendTestAlert(): Promise<{ sent: boolean; channels: string[]; message: string }> {
    const cfg = this.db.getMonitorConfig();
    const channels: string[] = [];
    const errors: string[] = [];

    if (cfg.discordWebhookUrl) {
      try {
        await this.postDiscord(
          cfg.discordWebhookUrl,
          '🧪 Test Gestionnaire Réseau V2',
          'Les alertes de surveillance 24/7 Discord fonctionnent correctement !',
          0x2563eb,
        );
        channels.push('Discord');
      } catch (err) {
        errors.push(`Discord : ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (cfg.telegramBotToken && cfg.telegramChatId) {
      try {
        await this.postTelegram(
          cfg.telegramBotToken,
          cfg.telegramChatId,
          '🧪 *Test Gestionnaire Réseau V2*\nLes alertes de surveillance 24/7 Telegram fonctionnent !',
        );
        channels.push('Telegram');
      } catch (err) {
        errors.push(`Telegram : ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (channels.length === 0 && errors.length === 0) {
      return {
        sent: false,
        channels: [],
        message: 'Aucun canal externe configuré (renseignez un webhook Discord ou un bot Telegram).',
      };
    }
    if (errors.length > 0) {
      return {
        sent: channels.length > 0,
        channels,
        message: `Erreur d'envoi : ${errors.join(' | ')}`,
      };
    }
    return {
      sent: true,
      channels,
      message: `Alerte de test envoyée avec succès sur : ${channels.join(', ')}.`,
    };
  }

  private async dispatchExternalAlert(
    cfg: StoredMonitorConfig,
    title: string,
    body: string,
    isRecovery: boolean,
  ): Promise<boolean> {
    let anySent = false;
    if (cfg.discordWebhookUrl) {
      try {
        await this.postDiscord(cfg.discordWebhookUrl, title, body, isRecovery ? 0x10b981 : 0xe11d48);
        anySent = true;
      } catch {
        // non-fatal
      }
    }
    if (cfg.telegramBotToken && cfg.telegramChatId) {
      try {
        await this.postTelegram(cfg.telegramBotToken, cfg.telegramChatId, `*${title}*\n${body}`);
        anySent = true;
      } catch {
        // non-fatal
      }
    }
    return anySent;
  }

  private async postDiscord(
    webhookUrl: string,
    title: string,
    description: string,
    color: number,
  ): Promise<void> {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        embeds: [
          {
            title,
            description,
            color,
            timestamp: new Date().toISOString(),
            footer: { text: 'Gestionnaire Réseau V2' },
          },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
  }

  private async postTelegram(botToken: string, chatId: string, text: string): Promise<void> {
    const url = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'Markdown',
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
  }

  getDashboard(): MonitorDashboardDTO {
    this.syncManagedDevices();
    const cfg = this.db.getMonitorConfig();
    const targets = this.db.listMonitorTargets();

    const targetDtos: MonitorTargetStatusDTO[] = targets.map((t) => {
      const history = this.db.getMonitorHistory(t.id, 30);
      const lastPoint = history[history.length - 1];
      const liveState = this.live.get(t.id);
      const status =
        liveState?.status ?? (lastPoint ? (lastPoint.ok ? 'up' : 'down') : 'unknown');

      return {
        id: t.id,
        name: t.name,
        host: t.host,
        kind: t.kind,
        enabled: t.enabled,
        managedDeviceId: t.managedDeviceId,
        status,
        latencyMs: liveState?.latencyMs ?? lastPoint?.latencyMs ?? null,
        uptimePercent24h: this.db.getMonitorUptime24h(t.id),
        lastCheckedAt: liveState?.lastCheckedAt ?? lastPoint?.checkedAt ?? null,
        consecutiveFailures: liveState?.consecutiveFailures ?? 0,
        history,
      };
    });

    return {
      config: this.db.toPublicMonitorConfig(cfg),
      targets: targetDtos,
      recentEvents: this.db.listMonitorEvents(30),
    };
  }

  addTarget(input: {
    name: string;
    host: string;
    kind: MonitorTargetKind;
    enabled: boolean;
  }): StoredMonitorTarget {
    return this.db.upsertMonitorTarget(input);
  }
}
