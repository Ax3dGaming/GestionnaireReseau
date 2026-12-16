import type { DiagnosticReportDTO, DiagnosticStepDTO } from '@gr/shared';
import { fetchDeviceOverview } from '../infrastructure/cisco/cisco-parsers.js';
import { listAvailableSerialPorts } from '../infrastructure/cisco/serial-transport.js';
import type { AppDatabase } from '../infrastructure/db/database.js';
import { pcPing, tcpCheck } from './network-probe.js';
import type { SessionManager } from './session-manager.js';

export class DiagnosticService {
  private readonly db: AppDatabase;
  private readonly sessions: SessionManager;

  constructor(db: AppDatabase, sessions: SessionManager) {
    this.db = db;
    this.sessions = sessions;
  }

  async runFullDiagnostic(): Promise<DiagnosticReportDTO> {
    const startedAt = new Date().toISOString();
    const settings = this.db.getSettings();
    const devices = this.db.listDevices();
    const steps: DiagnosticStepDTO[] = [];
    const serialPorts = devices.some((d) => d.method === 'serial')
      ? await listAvailableSerialPorts()
      : [];

    for (const dev of devices) {
      // 1. Paramétrage de base
      const cfgStart = Date.now();
      const missingTarget =
        dev.method === 'serial' ? !dev.comPort : !dev.host;
      if (missingTarget && !settings.demoMode) {
        steps.push({
          id: `${dev.id}-config`,
          deviceId: dev.id,
          deviceName: dev.name,
          label: 'Paramètres de connexion',
          status: 'error',
          summary:
            dev.method === 'serial'
              ? 'Aucun port COM sélectionné.'
              : 'Aucune adresse IP configurée.',
          remedy:
            'Ouvrez Paramètres et renseignez l’adresse IP ou le port COM de cet appareil.',
          durationMs: Date.now() - cfgStart,
        });
        continue;
      }

      steps.push({
        id: `${dev.id}-config`,
        deviceId: dev.id,
        deviceName: dev.name,
        label: 'Paramètres de connexion',
        status: 'ok',
        summary:
          dev.method === 'serial'
            ? `Câble console (${dev.comPort || 'mode démo'} à ${dev.baud} bauds)`
            : `${dev.method.toUpperCase()} vers ${dev.host}:${dev.port}`,
        durationMs: Date.now() - cfgStart,
      });

      // 2. Joignabilité réseau / port COM
      const reachStart = Date.now();
      if (!settings.demoMode && dev.method === 'serial') {
        const found = serialPorts.some((p) => p.device === dev.comPort);
        steps.push({
          id: `${dev.id}-reach`,
          deviceId: dev.id,
          deviceName: dev.name,
          label: 'Détection du câble console',
          status: found ? 'ok' : 'error',
          summary: found
            ? `Port ${dev.comPort} détecté par Windows.`
            : `Port ${dev.comPort} introuvable.`,
          remedy: found
            ? undefined
            : 'Vérifiez le branchement USB/RJ45, le pilote Prolific/FTDI et fermez PuTTY.',
          durationMs: Date.now() - reachStart,
        });
        if (!found) {
          continue;
        }
      } else {
        const ping = await pcPing(dev.host || '127.0.0.1', 2, 1000, settings.demoMode);
        const portOk =
          settings.demoMode ||
          (await tcpCheck(dev.host, dev.port || (dev.method === 'ssh' ? 22 : 23), 1500));

        if (ping.ok && portOk) {
          steps.push({
            id: `${dev.id}-reach`,
            deviceId: dev.id,
            deviceName: dev.name,
            label: 'Joignabilité réseau',
            status: 'ok',
            summary: `Répond au ping (${ping.avgMs ?? '<1'} ms) et port ${dev.port} ouvert.`,
            durationMs: Date.now() - reachStart,
          });
        } else if (ping.ok && !portOk) {
          steps.push({
            id: `${dev.id}-reach`,
            deviceId: dev.id,
            deviceName: dev.name,
            label: 'Joignabilité réseau',
            status: 'warn',
            summary: `L'appareil répond au ping mais le port ${dev.method.toUpperCase()} (${dev.port}) semble fermé.`,
            remedy:
              dev.method === 'ssh'
                ? 'Activez SSH depuis Réglages rapides ou basculez temporairement en Telnet / câble console.'
                : 'Vérifiez que Telnet est activé sur les lignes VTY (ou passez par le câble console).',
            durationMs: Date.now() - reachStart,
          });
        } else {
          steps.push({
            id: `${dev.id}-reach`,
            deviceId: dev.id,
            deviceName: dev.name,
            label: 'Joignabilité réseau',
            status: 'error',
            summary: `Aucune réponse réseau depuis ${dev.host}.`,
            remedy:
              'Vérifiez que l’appareil est allumé, le câble Ethernet branché, et que le PC est dans le même sous-réseau IP.',
            details: ping.output,
            durationMs: Date.now() - reachStart,
          });
          continue;
        }
      }

      // 3. Connexion CLI + passage en mode administrateur + lecture d'état
      const cliStart = Date.now();
      try {
        const overview = await this.sessions.call(dev.id, async (sess, d) =>
          fetchDeviceOverview(sess, d.id, d.type),
        );
        this.sessions.overviews.set(dev.id, overview);
        steps.push({
          id: `${dev.id}-cli`,
          deviceId: dev.id,
          deviceName: dev.name,
          label: 'Connexion administrateur & état',
          status: 'ok',
          summary: `${overview.hostname} (${overview.model || dev.type}) — ${overview.summary.up}/${overview.summary.total} ports actifs.`,
          details: `Version ${overview.version || '?'} · Allumé depuis ${overview.uptime || '?'}`,
          durationMs: Date.now() - cliStart,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        steps.push({
          id: `${dev.id}-cli`,
          deviceId: dev.id,
          deviceName: dev.name,
          label: 'Connexion administrateur & état',
          status: 'error',
          summary: 'Échec de connexion ou d’accès administrateur.',
          remedy: msg,
          details: msg,
          durationMs: Date.now() - cliStart,
        });
      }
    }

    const overallStatus: DiagnosticReportDTO['overallStatus'] = steps.some(
      (s) => s.status === 'error',
    )
      ? 'error'
      : steps.some((s) => s.status === 'warn')
        ? 'warn'
        : 'ok';

    return {
      startedAt,
      finishedAt: new Date().toISOString(),
      demoMode: settings.demoMode,
      overallStatus,
      steps,
    };
  }
}
