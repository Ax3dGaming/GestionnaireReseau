import crypto from 'node:crypto';
import {
  DEVICE_KINDS,
  buildCiscoAction,
  validateIpv4,
  type DiscordBotCommandInfoDTO,
  type NetworkTopologyDTO,
  type TopologyEndpointDTO,
  type TopologyNodeDTO,
  type TopologyPortDTO,
} from '@gr/shared';
import {
  fetchDeviceOverview,
  normalizeMac,
  parseCiscoDhcpBindingsDetailed,
  parseCiscoDhcpPools,
  parsePowerInline,
} from '../infrastructure/cisco/cisco-parsers.js';
import { SAVE_ANSWERS } from '../infrastructure/cisco/cisco-session.js';
import type { AppDatabase } from '../infrastructure/db/database.js';
import type { BackupService } from './backup-service.js';
import type { DiagnosticService } from './diagnostic-service.js';
import type { IpamService } from './ipam-service.js';
import type { MonitorService } from './monitor-service.js';
import { pcPing } from './network-probe.js';
import type { SessionManager } from './session-manager.js';
import type { TopologyService } from './topology-service.js';
import { sendWakeOnLan } from './wol-service.js';

export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordEmbed {
  title?: string;
  description?: string;
  color?: number;
  fields?: DiscordEmbedField[];
  footer?: { text: string };
  timestamp?: string;
}

export interface DiscordButtonComponent {
  type: 2;
  style: 1 | 2 | 3 | 4;
  label: string;
  custom_id: string;
  disabled?: boolean;
}

export interface DiscordActionRow {
  type: 1;
  components: DiscordButtonComponent[];
}

export interface DiscordInteractionReply {
  embeds: DiscordEmbed[];
  components?: DiscordActionRow[];
  ephemeral?: boolean;
  ok: boolean;
  logSummary: string;
}

export interface DiscordSlashOptionPayload {
  type: 3 | 4 | 5;
  name: string;
  description: string;
  required?: boolean;
  min_value?: number;
  max_value?: number;
  choices?: Array<{ name: string; value: string | number }>;
}

export interface DiscordSlashCommandPayload {
  name: string;
  description: string;
  options?: DiscordSlashOptionPayload[];
}

const COLOR_OK = 0x16a34a;
const COLOR_INFO = 0x2563eb;
const COLOR_WARN = 0xd97706;
const COLOR_ERR = 0xdc2626;
const COLOR_NEUTRAL = 0x475569;

export const DISCORD_SLASH_COMMANDS: DiscordSlashCommandPayload[] = [
  {
    name: 'status',
    description: 'État global du réseau : R1, SW1, Internet et serveurs surveillés 24/7',
  },
  {
    name: 'list',
    description: 'Liste des équipements branchés sur le réseau (IP, VLAN, port)',
    options: [
      {
        type: 3,
        name: 'filtre',
        description: 'Filtrer par VLAN (ex: 10), nom, IP ou port',
        required: false,
      },
    ],
  },
  {
    name: 'info',
    description: "Fiche détaillée d'une machine (IP, MAC, port, ping en direct, panel)",
    options: [
      {
        type: 3,
        name: 'machine',
        description: 'Nom, IP ou adresse MAC (ex: truenas, proxmox, 192.168.10.10)',
        required: true,
      },
    ],
  },
  {
    name: 'ping',
    description: 'Lancer un ping en direct depuis le PC admin',
    options: [
      {
        type: 3,
        name: 'cible',
        description: 'IP, nom de machine ou domaine (ex: 192.168.10.10, truenas, 8.8.8.8)',
        required: true,
      },
    ],
  },
  {
    name: 'ipam',
    description: 'Plan IP par VLAN et prochaine adresse IP fixe disponible',
    options: [
      {
        type: 4,
        name: 'vlan',
        description: 'Numéro de VLAN précis (ex: 10, 20, 99)',
        required: false,
        min_value: 1,
        max_value: 4094,
      },
    ],
  },
  {
    name: 'alerts',
    description: 'Afficher les dernières coupures et rétablissements (surveillance 24/7)',
  },
  {
    name: 'help',
    description: 'Afficher la liste des commandes du bot Gestionnaire Réseau',
  },
  {
    name: 'wol',
    description: 'Allumer un PC ou serveur à distance (Wake-on-LAN)',
    options: [
      {
        type: 3,
        name: 'machine',
        description: 'Nom de la machine (Carte réseau) ou adresse MAC',
        required: true,
      },
    ],
  },
  {
    name: 'poe',
    description: 'Budget PoE+ du switch (watts utilisés / disponibles + ports alimentés)',
  },
  {
    name: 'poe-restart',
    description: "Redémarrer l'alimentation PoE d'un port du switch (avec confirmation)",
    options: [
      {
        type: 4,
        name: 'port',
        description: 'Numéro du port physique sur le switch (ex: 5)',
        required: true,
        min_value: 1,
        max_value: 48,
      },
    ],
  },
  {
    name: 'dhcp',
    description: 'Afficher les pools et baux DHCP actifs sur le routeur',
  },
  {
    name: 'dhcp-release',
    description: 'Libérer un bail DHCP coincé sur le routeur (avec confirmation)',
    options: [
      {
        type: 3,
        name: 'ip',
        description: 'Adresse IP du bail à libérer (ex: 192.168.10.21)',
        required: true,
      },
    ],
  },
  {
    name: 'port',
    description: "Afficher l'état détaillé d'un port du switch",
    options: [
      {
        type: 4,
        name: 'numero',
        description: 'Numéro du port (ex: 2)',
        required: true,
        min_value: 1,
        max_value: 48,
      },
    ],
  },
  {
    name: 'backup',
    description: 'Sauvegarder la configuration des appareils Cisco',
    options: [
      {
        type: 3,
        name: 'appareil',
        description: 'Nom ou ID (vide = tous les appareils)',
        required: false,
      },
    ],
  },
  {
    name: 'diag',
    description: 'Lancer un diagnostic complet du réseau (R1, SW1, liaisons)',
  },
  {
    name: 'port-toggle',
    description: 'Activer ou couper un port du switch (confirmation + sécurité Trunk/Admin)',
    options: [
      {
        type: 4,
        name: 'port',
        description: 'Numéro du port sur le switch',
        required: true,
        min_value: 1,
        max_value: 48,
      },
      {
        type: 3,
        name: 'etat',
        description: 'Action souhaitée',
        required: true,
        choices: [
          { name: 'Activer (on)', value: 'on' },
          { name: 'Couper (off)', value: 'off' },
        ],
      },
    ],
  },
  {
    name: 'port-profile',
    description: 'Appliquer un profil VLAN + PortFast sur un port du switch',
    options: [
      {
        type: 4,
        name: 'port',
        description: 'Numéro du port sur le switch',
        required: true,
        min_value: 1,
        max_value: 48,
      },
      {
        type: 3,
        name: 'profil',
        description: 'Profil réseau à appliquer',
        required: true,
        choices: [
          { name: 'Serveur / NAS (VLAN 10 + PortFast)', value: 'serveur' },
          { name: 'Poste / Imprimante (VLAN 20 + PortFast)', value: 'poste' },
          { name: 'Administration (VLAN 99 + PortFast)', value: 'admin' },
        ],
      },
      {
        type: 3,
        name: 'nom',
        description: 'Description du port (ex: Imprimante-3D)',
        required: false,
      },
    ],
  },
];

export const DISCORD_BOT_COMMANDS_INFO: DiscordBotCommandInfoDTO[] = [
  {
    name: 'status',
    usage: '/status',
    description: 'État de R1, SW1, Internet et des cibles surveillées 24/7',
    category: 'essential',
    requiresConfirmation: false,
  },
  {
    name: 'list',
    usage: '/list [filtre]',
    description: 'Équipements branchés (IP, VLAN, port) avec filtre optionnel',
    category: 'essential',
    requiresConfirmation: false,
  },
  {
    name: 'info',
    usage: '/info <machine>',
    description: "Fiche détaillée d'un équipement + ping en direct + lien panel",
    category: 'essential',
    requiresConfirmation: false,
  },
  {
    name: 'ping',
    usage: '/ping <cible>',
    description: 'Ping en direct depuis le PC admin vers une IP ou un nom',
    category: 'essential',
    requiresConfirmation: false,
  },
  {
    name: 'ipam',
    usage: '/ipam [vlan]',
    description: 'Plan IP par VLAN + prochaine adresse IP fixe libre',
    category: 'essential',
    requiresConfirmation: false,
  },
  {
    name: 'alerts',
    usage: '/alerts',
    description: 'Dernières coupures et rétablissements détectés',
    category: 'essential',
    requiresConfirmation: false,
  },
  {
    name: 'help',
    usage: '/help',
    description: 'Aide et rappel de toutes les commandes',
    category: 'essential',
    requiresConfirmation: false,
  },
  {
    name: 'wol',
    usage: '/wol <machine>',
    description: 'Allumer un PC ou serveur à distance (Wake-on-LAN)',
    category: 'manage',
    requiresConfirmation: false,
  },
  {
    name: 'poe',
    usage: '/poe',
    description: 'Budget PoE+ du switch (watts utilisés / 382 W) et ports alimentés',
    category: 'manage',
    requiresConfirmation: false,
  },
  {
    name: 'dhcp',
    usage: '/dhcp',
    description: 'Pools et baux DHCP actifs sur le routeur',
    category: 'manage',
    requiresConfirmation: false,
  },
  {
    name: 'port',
    usage: '/port <numero>',
    description: "Détails d'un port du switch (état, VLAN, appareil, PoE)",
    category: 'manage',
    requiresConfirmation: false,
  },
  {
    name: 'backup',
    usage: '/backup [appareil]',
    description: 'Sauvegarder la config de R1 et/ou SW1',
    category: 'manage',
    requiresConfirmation: false,
  },
  {
    name: 'diag',
    usage: '/diag',
    description: 'Lancer un diagnostic complet du réseau',
    category: 'manage',
    requiresConfirmation: false,
  },
  {
    name: 'poe-restart',
    usage: '/poe-restart <port>',
    description: "Redémarrer l'alimentation PoE d'un port",
    category: 'control',
    requiresConfirmation: true,
  },
  {
    name: 'dhcp-release',
    usage: '/dhcp-release <ip>',
    description: 'Libérer un bail DHCP coincé sur le routeur',
    category: 'control',
    requiresConfirmation: true,
  },
  {
    name: 'port-toggle',
    usage: '/port-toggle <port> <on|off>',
    description: 'Activer ou couper un port du switch (protection Trunk/Admin)',
    category: 'control',
    requiresConfirmation: true,
  },
  {
    name: 'port-profile',
    usage: '/port-profile <port> <serveur|poste|admin> [nom]',
    description: 'Appliquer un profil VLAN + PortFast sur un port',
    category: 'control',
    requiresConfirmation: true,
  },
];

interface PendingConfirmation {
  readonly id: string;
  readonly userId: string;
  readonly label: string;
  readonly expiresAt: number;
  readonly execute: () => Promise<DiscordInteractionReply>;
}

export interface DiscordCommandDeps {
  db: AppDatabase;
  sessions: SessionManager;
  topology: TopologyService;
  ipam: IpamService;
  monitor: MonitorService;
  backups: BackupService;
  diagnostic: DiagnosticService;
}

interface FlatEndpoint {
  node: TopologyNodeDTO;
  port: TopologyPortDTO;
  endpoint: TopologyEndpointDTO;
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 3)}...`;
}

function parseAllowedUsers(raw: string): Set<string> {
  return new Set(
    raw
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

function flattenEndpoints(topo: NetworkTopologyDTO): FlatEndpoint[] {
  const out: FlatEndpoint[] = [];
  for (const node of topo.nodes) {
    for (const port of node.ports) {
      for (const endpoint of port.endpoints) {
        out.push({ node, port, endpoint });
      }
    }
  }
  return out;
}

function isProtectedSwitchPort(
  port: TopologyPortDTO | undefined,
  ifaceDesc: string,
  ifaceVlan: number | null,
): string | null {
  if (port?.isUplink) {
    return 'Ce port est un lien Trunk/Uplink vers un autre équipement Cisco.';
  }
  if (ifaceVlan === 99) {
    return "Ce port appartient au VLAN 99 (ADMIN) — modification bloquée depuis Discord pour éviter de couper l'accès administration.";
  }
  if (/\b(admin|trunk|uplink|routeur|r1)\b/i.test(ifaceDesc)) {
    return `Ce port porte une description protégée (« ${ifaceDesc} »).`;
  }
  return null;
}

export class DiscordCommandHandler {
  private readonly deps: DiscordCommandDeps;
  private readonly pending = new Map<string, PendingConfirmation>();

  constructor(deps: DiscordCommandDeps) {
    this.deps = deps;
  }

  checkAuthorization(userId: string, channelId: string): { ok: true } | { ok: false; reason: string } {
    const cfg = this.deps.db.getDiscordBotConfig();
    const allowedUsers = parseAllowedUsers(cfg.allowedUserIds);
    if (allowedUsers.size === 0) {
      return {
        ok: false,
        reason:
          "Aucun utilisateur Discord n'est encore autorisé. Ajoute ton ID utilisateur dans Gestionnaire Réseau → Surveillance 24/7 → Bot Discord.",
      };
    }
    if (!allowedUsers.has(userId)) {
      return {
        ok: false,
        reason: "Accès refusé : ton compte Discord n'est pas dans la liste blanche du réseau.",
      };
    }
    if (cfg.allowedChannelId && channelId && cfg.allowedChannelId !== channelId) {
      return {
        ok: false,
        reason: `Ce bot est restreint au salon <#${cfg.allowedChannelId}>.`,
      };
    }
    return { ok: true };
  }

  private pruneExpiredConfirmations(): void {
    const now = Date.now();
    for (const [key, item] of this.pending.entries()) {
      if (item.expiresAt <= now) {
        this.pending.delete(key);
      }
    }
  }

  private createConfirmation(
    userId: string,
    label: string,
    previewEmbed: DiscordEmbed,
    execute: () => Promise<DiscordInteractionReply>,
  ): DiscordInteractionReply {
    this.pruneExpiredConfirmations();
    const id = crypto.randomBytes(6).toString('hex');
    this.pending.set(id, {
      id,
      userId,
      label,
      expiresAt: Date.now() + 2 * 60 * 1000,
      execute,
    });

    return {
      ok: true,
      logSummary: `Confirmation demandée : ${label}`,
      embeds: [
        {
          ...previewEmbed,
          footer: { text: 'Confirmation requise (expire dans 2 minutes)' },
        },
      ],
      components: [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 3,
              label: 'Confirmer',
              custom_id: `confirm:${id}`,
            },
            {
              type: 2,
              style: 4,
              label: 'Annuler',
              custom_id: `cancel:${id}`,
            },
          ],
        },
      ],
    };
  }

  async executeButtonAction(ctx: {
    userId: string;
    username: string;
    channelId: string;
    customId: string;
  }): Promise<DiscordInteractionReply> {
    this.pruneExpiredConfirmations();
    const auth = this.checkAuthorization(ctx.userId, ctx.channelId);
    if (!auth.ok) {
      return {
        ok: false,
        ephemeral: true,
        logSummary: `Bouton refusé (${ctx.username})`,
        embeds: [{ title: 'Accès refusé', description: auth.reason, color: COLOR_ERR }],
      };
    }

    const [action, id] = ctx.customId.split(':');
    const item = id ? this.pending.get(id) : undefined;
    if (!item) {
      return {
        ok: false,
        logSummary: 'Confirmation expirée ou déjà utilisée',
        embeds: [
          {
            title: 'Action expirée',
            description: 'Cette demande de confirmation a expiré ou a déjà été traitée.',
            color: COLOR_NEUTRAL,
          },
        ],
        components: [],
      };
    }

    if (item.userId !== ctx.userId) {
      return {
        ok: false,
        ephemeral: true,
        logSummary: 'Bouton cliqué par un autre utilisateur',
        embeds: [
          {
            title: 'Action réservée',
            description: "Seul l'utilisateur ayant lancé la commande peut confirmer cette action.",
            color: COLOR_WARN,
          },
        ],
      };
    }

    this.pending.delete(item.id);
    if (action === 'cancel') {
      return {
        ok: true,
        logSummary: `Action annulée : ${item.label}`,
        embeds: [
          {
            title: 'Action annulée',
            description: `L'opération **${item.label}** a été annulée. Aucune modification n'a été envoyée.`,
            color: COLOR_NEUTRAL,
          },
        ],
        components: [],
      };
    }

    if (action === 'confirm') {
      try {
        const res = await item.execute();
        return { ...res, components: [] };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          logSummary: `Échec ${item.label} : ${msg}`,
          embeds: [
            {
              title: `Échec : ${item.label}`,
              description: truncate(msg, 1800),
              color: COLOR_ERR,
            },
          ],
          components: [],
        };
      }
    }

    return {
      ok: false,
      logSummary: 'Bouton inconnu',
      embeds: [{ title: 'Interaction inconnue', color: COLOR_NEUTRAL }],
      components: [],
    };
  }

  async executeSlashCommand(ctx: {
    userId: string;
    username: string;
    channelId: string;
    name: string;
    options: Record<string, string | number | boolean | undefined>;
  }): Promise<DiscordInteractionReply> {
    const auth = this.checkAuthorization(ctx.userId, ctx.channelId);
    if (!auth.ok) {
      return {
        ok: false,
        ephemeral: true,
        logSummary: `Accès refusé (${ctx.username})`,
        embeds: [{ title: 'Accès refusé', description: auth.reason, color: COLOR_ERR }],
      };
    }

    const cfg = this.deps.db.getDiscordBotConfig();
    const controlCommands = new Set([
      'poe-restart',
      'dhcp-release',
      'port-toggle',
      'port-profile',
    ]);
    if (controlCommands.has(ctx.name) && !cfg.allowControlCommands) {
      return {
        ok: false,
        ephemeral: true,
        logSummary: `Commande /${ctx.name} bloquée (mode lecture seule)`,
        embeds: [
          {
            title: 'Mode lecture seule actif',
            description:
              'Les commandes de pilotage du réseau sont désactivées dans **Surveillance 24/7 → Bot Discord**.',
            color: COLOR_WARN,
          },
        ],
      };
    }

    try {
      switch (ctx.name) {
        case 'help':
          return this.cmdHelp();
        case 'status':
          return await this.cmdStatus();
        case 'list':
          return await this.cmdList(String(ctx.options.filtre ?? '').trim());
        case 'info':
          return await this.cmdInfo(String(ctx.options.machine ?? '').trim());
        case 'ping':
          return await this.cmdPing(String(ctx.options.cible ?? '').trim());
        case 'ipam':
          return await this.cmdIpam(
            ctx.options.vlan !== undefined ? Number(ctx.options.vlan) : null,
          );
        case 'alerts':
          return this.cmdAlerts();
        case 'wol':
          return await this.cmdWol(String(ctx.options.machine ?? '').trim(), ctx.username);
        case 'poe':
          return await this.cmdPoe();
        case 'poe-restart':
          return await this.cmdPoeRestart(Number(ctx.options.port), ctx.userId, ctx.username);
        case 'dhcp':
          return await this.cmdDhcp();
        case 'dhcp-release':
          return await this.cmdDhcpRelease(
            String(ctx.options.ip ?? '').trim(),
            ctx.userId,
            ctx.username,
          );
        case 'port':
          return await this.cmdPort(Number(ctx.options.numero));
        case 'backup':
          return await this.cmdBackup(String(ctx.options.appareil ?? '').trim(), ctx.username);
        case 'diag':
          return await this.cmdDiag();
        case 'port-toggle':
          return await this.cmdPortToggle(
            Number(ctx.options.port),
            String(ctx.options.etat ?? '').toLowerCase() === 'on',
            ctx.userId,
            ctx.username,
          );
        case 'port-profile':
          return await this.cmdPortProfile(
            Number(ctx.options.port),
            String(ctx.options.profil ?? '').toLowerCase(),
            String(ctx.options.nom ?? '').trim(),
            ctx.userId,
            ctx.username,
          );
        default:
          return {
            ok: false,
            logSummary: `Commande inconnue /${ctx.name}`,
            embeds: [
              {
                title: 'Commande inconnue',
                description: `Utilise \`/help\` pour voir la liste des commandes disponibles.`,
                color: COLOR_WARN,
              },
            ],
          };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        logSummary: `Erreur /${ctx.name} : ${msg}`,
        embeds: [
          {
            title: `Erreur sur /${ctx.name}`,
            description: truncate(msg, 1800),
            color: COLOR_ERR,
          },
        ],
      };
    }
  }

  private findPrimarySwitch() {
    const devices = this.deps.db.listDevices();
    return (
      devices.find((d) => d.type === 'cisco_smb') ??
      devices.find((d) => DEVICE_KINDS[d.type].role === 'switch') ??
      null
    );
  }

  private findPrimaryRouter() {
    const devices = this.deps.db.listDevices();
    return devices.find((d) => DEVICE_KINDS[d.type].role === 'router') ?? null;
  }

  private async maybeAutoSave(deviceId: string): Promise<string | null> {
    const settings = this.deps.db.getSettings();
    const dev = this.deps.db.getDevice(deviceId);
    if (!settings.autoSave || !DEVICE_KINDS[dev.type].canSave) {
      return null;
    }
    return this.deps.sessions.call(deviceId, async (sess, d) => {
      await sess.ensureEnable();
      const cmd = d.type === 'cisco_smb' ? 'copy running-config startup-config' : 'write memory';
      const out = await sess.run(cmd, 60000, SAVE_ANSWERS);
      return out.includes('OK') || /Copy succeeded/i.test(out)
        ? 'Configuration enregistrée en mémoire.'
        : 'Attention : enregistrement à vérifier.';
    });
  }

  private cmdHelp(): DiscordInteractionReply {
    const formatGroup = (cat: DiscordBotCommandInfoDTO['category']) =>
      DISCORD_BOT_COMMANDS_INFO.filter((c) => c.category === cat)
        .map((c) => `\`${c.usage}\` — ${c.description}`)
        .join('\n');

    return {
      ok: true,
      logSummary: 'Aide affichée',
      embeds: [
        {
          title: 'Gestionnaire Réseau — Commandes Discord',
          color: COLOR_INFO,
          fields: [
            { name: 'Essentielles (lecture)', value: formatGroup('essential') },
            { name: 'Gestion & dépannage', value: formatGroup('manage') },
            { name: 'Pilotage (avec confirmation)', value: formatGroup('control') },
          ],
          footer: { text: 'Gestionnaire Réseau V2' },
        },
      ],
    };
  }

  private async cmdStatus(): Promise<DiscordInteractionReply> {
    await this.deps.monitor.runCheckCycle();
    const dash = this.deps.monitor.getDashboard();
    const downCount = dash.targets.filter((t) => t.status === 'down').length;
    const upCount = dash.targets.filter((t) => t.status === 'up').length;

    const lines = dash.targets.map((t) => {
      const dot = t.status === 'up' ? '🟢' : t.status === 'down' ? '🔴' : '⚪';
      const lat = t.latencyMs !== null ? ` • ${t.latencyMs} ms` : '';
      const up24 = t.uptimePercent24h !== null ? ` • ${t.uptimePercent24h}% (24h)` : '';
      return `${dot} **${t.name}** (\`${t.host}\`)${lat}${up24}`;
    });

    return {
      ok: true,
      logSummary: `${upCount} UP, ${downCount} DOWN`,
      embeds: [
        {
          title:
            downCount === 0
              ? `Réseau opérationnel (${upCount}/${dash.targets.length})`
              : `Alerte réseau : ${downCount} cible(s) hors ligne`,
          description: truncate(lines.join('\n') || 'Aucune cible configurée.', 3800),
          color: downCount === 0 ? COLOR_OK : COLOR_ERR,
          timestamp: new Date().toISOString(),
        },
      ],
    };
  }

  private async cmdList(filter: string): Promise<DiscordInteractionReply> {
    const topo = await this.deps.topology.getTopology(false);
    const all = flattenEndpoints(topo);
    const q = filter.toLowerCase();

    const filtered = all.filter(({ node, port, endpoint }) => {
      if (!q) return true;
      if (/^\d{1,4}$/.test(q)) {
        return String(endpoint.vlan ?? port.vlan ?? '') === q || port.label === q;
      }
      return (
        endpoint.displayName.toLowerCase().includes(q) ||
        (endpoint.ip ?? '').toLowerCase().includes(q) ||
        endpoint.mac.toLowerCase().includes(q) ||
        port.label.toLowerCase().includes(q) ||
        port.description.toLowerCase().includes(q) ||
        node.name.toLowerCase().includes(q)
      );
    });

    const lines = filtered.slice(0, 35).map(({ node, port, endpoint }) => {
      const vlan = endpoint.vlan ?? port.vlan;
      const vlanTag = vlan ? ` • VLAN ${vlan}` : '';
      const ip = endpoint.ip ? `\`${endpoint.ip}\`` : '`IP inconnue`';
      const portLabel = node.role === 'switch' ? `Port ${port.label}` : port.short;
      return `• **${endpoint.displayName}** — ${ip} • ${node.hostname || node.name} ${portLabel}${vlanTag}`;
    });

    const extra =
      filtered.length > 35 ? `\n*…et ${filtered.length - 35} autre(s) équipement(s).*` : '';

    return {
      ok: true,
      logSummary: `${filtered.length} équipement(s) listé(s)`,
      embeds: [
        {
          title: filter
            ? `Équipements branchés — filtre « ${filter} » (${filtered.length})`
            : `Équipements branchés (${filtered.length})`,
          description: truncate(
            lines.length > 0 ? lines.join('\n') + extra : 'Aucun équipement trouvé.',
            3900,
          ),
          color: COLOR_INFO,
          footer: {
            text: `${topo.summary.reachableDevices}/${topo.summary.managedDevices} appareils Cisco joignables • ${topo.summary.activePorts} ports actifs`,
          },
        },
      ],
    };
  }

  private async cmdInfo(query: string): Promise<DiscordInteractionReply> {
    const topo = await this.deps.topology.getTopology(false);
    const q = query.toLowerCase();
    const normQueryMac = normalizeMac(query);
    const match = flattenEndpoints(topo).find(({ endpoint }) => {
      if (normQueryMac && endpoint.mac === normQueryMac) return true;
      if (endpoint.ip && endpoint.ip.toLowerCase() === q) return true;
      return endpoint.displayName.toLowerCase().includes(q);
    });

    if (!match) {
      return {
        ok: false,
        logSummary: `Machine introuvable : ${query}`,
        embeds: [
          {
            title: `Équipement introuvable : « ${query} »`,
            description: 'Essaie `/list` pour voir les noms et adresses IP détectés.',
            color: COLOR_WARN,
          },
        ],
      };
    }

    const { node, port, endpoint } = match;
    const settings = this.deps.db.getSettings();
    let pingText = 'Non testable (pas d’IP)';
    let pingOk: boolean | null = null;
    if (endpoint.ip) {
      const ping = await pcPing(endpoint.ip, 2, 1000, settings.demoMode);
      pingOk = ping.ok;
      pingText = ping.ok
        ? `🟢 En ligne (${ping.avgMs !== null ? `${ping.avgMs} ms` : 'OK'})`
        : '🔴 Ne répond pas au ping';
    }

    const fields: DiscordEmbedField[] = [
      { name: 'Adresse IP', value: endpoint.ip ? `\`${endpoint.ip}\`` : 'Inconnue', inline: true },
      { name: 'Adresse MAC', value: `\`${endpoint.mac}\``, inline: true },
      { name: 'Statut ping', value: pingText, inline: true },
      {
        name: 'Branchement',
        value: `${node.hostname || node.name} — ${node.role === 'switch' ? `Port ${port.label}` : port.short}`,
        inline: true,
      },
      {
        name: 'VLAN',
        value: endpoint.vlan ?? port.vlan ? `VLAN ${endpoint.vlan ?? port.vlan}` : '—',
        inline: true,
      },
      { name: 'Fabricant', value: endpoint.vendor || 'Inconnu', inline: true },
    ];
    if (endpoint.panelUrl) {
      fields.push({ name: 'Interface Web', value: endpoint.panelUrl, inline: false });
    }
    if (endpoint.notes) {
      fields.push({ name: 'Notes', value: endpoint.notes, inline: false });
    }

    return {
      ok: true,
      logSummary: `Fiche ${endpoint.displayName} (${endpoint.ip ?? endpoint.mac})`,
      embeds: [
        {
          title: `Fiche équipement : ${endpoint.displayName}`,
          color: pingOk === false ? COLOR_WARN : COLOR_OK,
          fields,
        },
      ],
    };
  }

  private async cmdPing(targetRaw: string): Promise<DiscordInteractionReply> {
    const settings = this.deps.db.getSettings();
    let targetHost = targetRaw;
    let resolvedLabel = targetRaw;

    // Allow resolving friendly machine name from topology/aliases if not an IP/domain with dot
    if (!targetRaw.includes('.')) {
      const topo = await this.deps.topology.getTopology(true);
      const q = targetRaw.toLowerCase();
      const found = flattenEndpoints(topo).find(
        ({ endpoint }) => endpoint.ip && endpoint.displayName.toLowerCase().includes(q),
      );
      if (found?.endpoint.ip) {
        targetHost = found.endpoint.ip;
        resolvedLabel = `${found.endpoint.displayName} (${targetHost})`;
      } else {
        const dev = this.deps.db
          .listDevices()
          .find((d) => d.host && (d.name.toLowerCase().includes(q) || d.id.toLowerCase() === q));
        if (dev?.host) {
          targetHost = dev.host;
          resolvedLabel = `${dev.name} (${targetHost})`;
        }
      }
    }

    const res = await pcPing(targetHost, 4, 1000, settings.demoMode);
    return {
      ok: res.ok,
      logSummary: `Ping ${targetHost} : ${res.received}/${res.sent}`,
      embeds: [
        {
          title: res.ok ? `🟢 Ping réussi : ${resolvedLabel}` : `🔴 Ping échoué : ${resolvedLabel}`,
          color: res.ok ? COLOR_OK : COLOR_ERR,
          fields: [
            { name: 'Paquets reçus', value: `${res.received} / ${res.sent}`, inline: true },
            {
              name: 'Latence moyenne',
              value: res.avgMs !== null ? `${res.avgMs} ms` : '—',
              inline: true,
            },
          ],
          description: res.output ? `\`\`\`\n${truncate(res.output.trim(), 900)}\n\`\`\`` : undefined,
        },
      ],
    };
  }

  private async cmdIpam(vlanFilter: number | null): Promise<DiscordInteractionReply> {
    const plan = await this.deps.ipam.buildPlan();
    const subnets = vlanFilter
      ? plan.subnets.filter((s) => s.vlanId === vlanFilter)
      : plan.subnets;

    if (subnets.length === 0) {
      return {
        ok: false,
        logSummary: `IPAM : aucun VLAN ${vlanFilter ?? ''}`,
        embeds: [
          {
            title: 'Plan IP (IPAM)',
            description: vlanFilter
              ? `Aucun sous-réseau trouvé pour le VLAN ${vlanFilter}.`
              : 'Aucun sous-réseau détecté.',
            color: COLOR_WARN,
          },
        ],
      };
    }

    const fields: DiscordEmbedField[] = subnets.slice(0, 10).map((sub) => {
      const nextIp = sub.nextSuggestedStaticIp
        ? `✨ Prochaine IP fixe libre : **\`${sub.nextSuggestedStaticIp}\`**`
        : 'Plage fixe complète';
      const list = sub.entries
        .slice(0, 12)
        .map((e) => `\`${e.ip}\` — ${e.name} *(${e.kind})*`)
        .join('\n');
      const more =
        sub.entries.length > 12 ? `\n*…+${sub.entries.length - 12} autre(s)*` : '';
      return {
        name: `${sub.vlanId ? `VLAN ${sub.vlanId} — ` : ''}${sub.name} (${sub.cidr})`,
        value: truncate(`${nextIp}\n${list || 'Aucune IP active'}${more}`, 1000),
      };
    });

    return {
      ok: true,
      logSummary: `IPAM affiché (${subnets.length} sous-réseau(x))`,
      embeds: [
        {
          title: vlanFilter ? `Plan IP — VLAN ${vlanFilter}` : 'Plan IP automatique (IPAM)',
          color: COLOR_INFO,
          fields,
          footer: { text: `Généré à ${plan.generatedAt}` },
        },
      ],
    };
  }

  private cmdAlerts(): DiscordInteractionReply {
    const dash = this.deps.monitor.getDashboard();
    const events = dash.recentEvents.slice(0, 15);
    const lines = events.map((ev) => {
      const icon = ev.status === 'up' ? '🟢' : '🔴';
      return `${icon} **${ev.targetName}** (\`${ev.host}\`) — ${ev.message} *(${ev.createdAt})*`;
    });

    return {
      ok: true,
      logSummary: `${events.length} événement(s) affiché(s)`,
      embeds: [
        {
          title: 'Journal des alertes 24/7',
          description:
            lines.length > 0
              ? truncate(lines.join('\n'), 3900)
              : 'Aucune coupure enregistrée pour le moment.',
          color: events.some((e) => e.status === 'down') ? COLOR_WARN : COLOR_OK,
        },
      ],
    };
  }

  private async cmdWol(machineQuery: string, username: string): Promise<DiscordInteractionReply> {
    const settings = this.deps.db.getSettings();
    let mac = normalizeMac(machineQuery);
    let ip: string | undefined;
    let display = machineQuery;

    if (!mac) {
      const q = machineQuery.toLowerCase();
      // 1. Search saved endpoint aliases first (works even when the machine is powered off!)
      const aliases = this.deps.db.listEndpointAliases();
      const aliasMatch = Array.from(aliases.values()).find((a) =>
        a.label.toLowerCase().includes(q),
      );
      if (aliasMatch) {
        mac = aliasMatch.mac;
        display = aliasMatch.label;
      }
      // 2. Also check topology for IP / live MAC
      const topo = await this.deps.topology.getTopology(true);
      const topoMatch = flattenEndpoints(topo).find(
        ({ endpoint }) =>
          (mac && endpoint.mac === mac) ||
          endpoint.displayName.toLowerCase().includes(q) ||
          (endpoint.ip && endpoint.ip.toLowerCase() === q),
      );
      if (topoMatch) {
        mac = topoMatch.endpoint.mac;
        ip = topoMatch.endpoint.ip ?? undefined;
        display = topoMatch.endpoint.displayName;
      }
    }

    if (!mac) {
      return {
        ok: false,
        logSummary: `WoL introuvable : ${machineQuery}`,
        embeds: [
          {
            title: `Machine introuvable pour Wake-on-LAN`,
            description: `Aucune MAC trouvée pour « **${machineQuery}** ». Astuce : renomme la machine dans la Carte réseau pour que sa MAC soit mémorisée même éteinte, ou passe directement sa MAC (\`/wol aa:bb:cc:dd:ee:ff\`).`,
            color: COLOR_WARN,
          },
        ],
      };
    }

    const res = await sendWakeOnLan(mac, ip, settings.demoMode);
    this.deps.db.insertJournal({
      deviceId: 'network',
      deviceName: 'Bot Discord',
      title: `[Discord] Wake-on-LAN ${display}`,
      ok: true,
      message: `${res.message} (par ${username})`,
      commands: [`wol ${mac}`],
      demo: settings.demoMode,
    });

    return {
      ok: true,
      logSummary: `WoL envoyé à ${display} (${mac})`,
      embeds: [
        {
          title: `Paquet Wake-on-LAN envoyé`,
          description: `**${display}** (\`${mac}\`)\n${res.message}`,
          color: COLOR_OK,
        },
      ],
    };
  }

  private async cmdPoe(): Promise<DiscordInteractionReply> {
    const sw = this.findPrimarySwitch();
    if (!sw) {
      return {
        ok: false,
        logSummary: 'Aucun switch configuré',
        embeds: [{ title: 'Aucun switch trouvé', color: COLOR_WARN }],
      };
    }

    const poe = await this.deps.sessions.call(sw.id, async (sess, dev) => {
      if (dev.type === 'cat1900') {
        return { supported: false, totalWatts: 0, usedWatts: 0, remainingWatts: 0, ports: [] };
      }
      await sess.ensureEnable();
      return parsePowerInline(await sess.run('show power inline', 20000));
    });

    if (!poe.supported) {
      return {
        ok: false,
        logSummary: `PoE non supporté sur ${sw.name}`,
        embeds: [
          {
            title: `PoE non disponible sur ${sw.name}`,
            description: 'Ce switch ne remonte pas de données PoE.',
            color: COLOR_WARN,
          },
        ],
      };
    }

    const pct = poe.totalWatts > 0 ? Math.round((poe.usedWatts / poe.totalWatts) * 100) : 0;
    const activePorts = poe.ports.filter((p) => p.powerWatts > 0 || p.status === 'on');
    const portLines = activePorts.map(
      (p) => `• **${p.port}** — \`${p.powerWatts.toFixed(1)} W\` (${p.status}${p.deviceClass ? `, ${p.deviceClass}` : ''})`,
    );

    return {
      ok: true,
      logSummary: `PoE ${poe.usedWatts}W / ${poe.totalWatts}W`,
      embeds: [
        {
          title: `Alimentation PoE+ — ${sw.name}`,
          color: pct > 85 ? COLOR_WARN : COLOR_OK,
          fields: [
            { name: 'Consommé', value: `**${poe.usedWatts} W** (${pct}%)`, inline: true },
            { name: 'Disponible', value: `${poe.remainingWatts} W`, inline: true },
            { name: 'Budget total', value: `${poe.totalWatts} W`, inline: true },
            {
              name: `Ports alimentés (${activePorts.length})`,
              value:
                portLines.length > 0
                  ? truncate(portLines.join('\n'), 1000)
                  : 'Aucun appareil PoE alimenté actuellement.',
            },
          ],
        },
      ],
    };
  }

  private async cmdPoeRestart(
    portNum: number,
    userId: string,
    username: string,
  ): Promise<DiscordInteractionReply> {
    const sw = this.findPrimarySwitch();
    if (!sw) {
      return {
        ok: false,
        logSummary: 'Aucun switch configuré',
        embeds: [{ title: 'Aucun switch trouvé', color: COLOR_WARN }],
      };
    }
    const ov = await this.deps.sessions.call(sw.id, async (sess, dev) =>
      fetchDeviceOverview(sess, dev.id, dev.type),
    );
    const iface = ov.interfaces.find((i) => i.physical && i.label === String(portNum));
    if (!iface) {
      return {
        ok: false,
        logSummary: `Port ${portNum} introuvable`,
        embeds: [
          {
            title: `Port ${portNum} introuvable`,
            description: `Aucun port physique n°${portNum} trouvé sur ${sw.name}.`,
            color: COLOR_WARN,
          },
        ],
      };
    }

    const built = buildCiscoAction(
      sw.type,
      'port_poe',
      { interface: iface.name, mode: 'cycle' },
      { kind: sw.type, host: sw.host, networkMethod: true, interfaces: ov.interfaces },
    );

    return this.createConfirmation(
      userId,
      `Redémarrage PoE port ${portNum} (${iface.name})`,
      {
        title: `Confirmer le redémarrage PoE — Port ${portNum}`,
        description: `L'appareil branché sur **${sw.name} • Port ${portNum}**${iface.description ? ` (${iface.description})` : ''} va être coupé électriquement puis rallumé.\n\n\`\`\`\n${built.commands.map((c) => c.command).join('\n')}\n\`\`\``,
        color: COLOR_WARN,
      },
      async () => {
        const settings = this.deps.db.getSettings();
        const res = await this.deps.sessions.call(sw.id, async (sess) =>
          sess.configure(built.commands),
        );
        const ok = res.errors.length === 0;
        this.deps.db.insertJournal({
          deviceId: sw.id,
          deviceName: sw.name,
          title: `[Discord] Redémarrer PoE port ${portNum}`,
          ok,
          message: ok ? `PoE redémarré par ${username}` : res.errors.map((e) => e.message).join(' ; '),
          commands: built.commands.map((c) => c.command),
          demo: settings.demoMode,
        });
        return {
          ok,
          logSummary: `PoE port ${portNum} redémarré`,
          embeds: [
            {
              title: ok ? `PoE redémarré sur le port ${portNum}` : `Erreur PoE port ${portNum}`,
              description: ok
                ? `L'alimentation PoE du port **${portNum}** (${iface.name}) a été coupée puis réactivée.`
                : res.errors.map((e) => `${e.command}: ${e.message}`).join('\n'),
              color: ok ? COLOR_OK : COLOR_ERR,
            },
          ],
        };
      },
    );
  }

  private async cmdDhcp(): Promise<DiscordInteractionReply> {
    const rt = this.findPrimaryRouter();
    if (!rt) {
      return {
        ok: false,
        logSummary: 'Aucun routeur configuré',
        embeds: [{ title: 'Aucun routeur trouvé', color: COLOR_WARN }],
      };
    }

    const { pools, leases } = await this.deps.sessions.call(rt.id, async (sess) => {
      await sess.ensureEnable();
      const l = parseCiscoDhcpBindingsDetailed(await sess.run('show ip dhcp binding', 20000));
      const p = parseCiscoDhcpPools(await sess.run('show running-config', 45000));
      return { pools: p, leases: l };
    });

    const poolLines = pools.map(
      (p) => `• **${p.name}** : \`${p.network}\` (GW \`${p.gateway ?? '—'}\`)`,
    );
    const leaseLines = leases
      .slice(0, 25)
      .map(
        (l) =>
          `• \`${l.ip}\` — \`${l.mac}\`${l.hostname ? ` (**${l.hostname}**)` : ''} • ${l.expiration}`,
      );

    return {
      ok: true,
      logSummary: `DHCP : ${pools.length} pool(s), ${leases.length} bail(aux)`,
      embeds: [
        {
          title: `Serveur DHCP — ${rt.name}`,
          color: COLOR_INFO,
          fields: [
            {
              name: `Pools configurés (${pools.length})`,
              value: poolLines.length > 0 ? truncate(poolLines.join('\n'), 1000) : 'Aucun pool.',
            },
            {
              name: `Baux actifs (${leases.length})`,
              value:
                leaseLines.length > 0
                  ? truncate(leaseLines.join('\n'), 1000)
                  : 'Aucun bail DHCP actif.',
            },
          ],
        },
      ],
    };
  }

  private async cmdDhcpRelease(
    ipRaw: string,
    userId: string,
    username: string,
  ): Promise<DiscordInteractionReply> {
    const safeIp = validateIpv4(ipRaw, 'Adresse IP du bail');
    const rt = this.findPrimaryRouter();
    if (!rt) {
      return {
        ok: false,
        logSummary: 'Aucun routeur configuré',
        embeds: [{ title: 'Aucun routeur trouvé', color: COLOR_WARN }],
      };
    }

    return this.createConfirmation(
      userId,
      `Libération bail DHCP ${safeIp}`,
      {
        title: `Confirmer la libération du bail DHCP`,
        description: `Commande envoyée sur **${rt.name}** :\n\`\`\`\nclear ip dhcp binding ${safeIp}\n\`\`\``,
        color: COLOR_WARN,
      },
      async () => {
        const settings = this.deps.db.getSettings();
        await this.deps.sessions.call(rt.id, async (sess) => {
          await sess.ensureEnable();
          await sess.run(`clear ip dhcp binding ${safeIp}`, 15000);
        });
        this.deps.topology.clearCache();
        this.deps.db.insertJournal({
          deviceId: rt.id,
          deviceName: rt.name,
          title: `[Discord] Libérer bail DHCP ${safeIp}`,
          ok: true,
          message: `Bail libéré par ${username}`,
          commands: [`clear ip dhcp binding ${safeIp}`],
          demo: settings.demoMode,
        });
        return {
          ok: true,
          logSummary: `Bail DHCP ${safeIp} libéré`,
          embeds: [
            {
              title: `Bail DHCP libéré`,
              description: `Le bail \`${safeIp}\` a été supprimé sur **${rt.name}**.`,
              color: COLOR_OK,
            },
          ],
        };
      },
    );
  }

  private async cmdPort(portNum: number): Promise<DiscordInteractionReply> {
    const sw = this.findPrimarySwitch();
    if (!sw) {
      return {
        ok: false,
        logSummary: 'Aucun switch configuré',
        embeds: [{ title: 'Aucun switch trouvé', color: COLOR_WARN }],
      };
    }

    const topo = await this.deps.topology.getTopology(false);
    const swNode = topo.nodes.find((n) => n.deviceId === sw.id);
    const port = swNode?.ports.find((p) => p.label === String(portNum));
    if (!port) {
      return {
        ok: false,
        logSummary: `Port ${portNum} introuvable`,
        embeds: [
          {
            title: `Port ${portNum} introuvable`,
            description: `Aucun port n°${portNum} détecté sur ${sw.name}.`,
            color: COLOR_WARN,
          },
        ],
      };
    }

    let poeText = 'Non disponible';
    if (sw.type !== 'cat1900') {
      try {
        const poe = await this.deps.sessions.call(sw.id, async (sess) => {
          await sess.ensureEnable();
          return parsePowerInline(await sess.run('show power inline', 20000));
        });
        const p = poe.ports.find(
          (item) => item.port.toLowerCase() === port.name.toLowerCase() || item.port.endsWith(String(portNum)),
        );
        if (p) {
          poeText = `${p.admin} / ${p.status} (${p.powerWatts.toFixed(1)} W)`;
        }
      } catch {
        // optional
      }
    }

    const stateIcon = port.state === 'up' ? '🟢' : port.state === 'disabled' ? '🔴' : '⚪';
    const epLines = port.endpoints.map(
      (e) => `• **${e.displayName}** — \`${e.ip ?? 'IP ?'}\` (\`${e.mac}\`)`,
    );

    return {
      ok: true,
      logSummary: `Port ${portNum} (${port.state})`,
      embeds: [
        {
          title: `${stateIcon} ${sw.name} — Port ${port.label} (${port.name})`,
          color: port.state === 'up' ? COLOR_OK : port.state === 'disabled' ? COLOR_ERR : COLOR_NEUTRAL,
          fields: [
            { name: 'État', value: port.stateText, inline: true },
            { name: 'VLAN', value: port.vlan ? `VLAN ${port.vlan}` : '—', inline: true },
            { name: 'Type', value: port.isUplink ? 'Trunk / Uplink' : 'Access', inline: true },
            { name: 'Description', value: port.description || '—', inline: true },
            { name: 'PoE', value: poeText, inline: true },
            {
              name: `Appareils branchés (${port.endpoints.length})`,
              value: epLines.length > 0 ? truncate(epLines.join('\n'), 1000) : 'Aucun appareil détecté.',
            },
          ],
        },
      ],
    };
  }

  private async cmdBackup(filter: string, username: string): Promise<DiscordInteractionReply> {
    const devices = this.deps.db.listDevices();
    const q = filter.toLowerCase();
    const targets = q
      ? devices.filter(
          (d) => d.id.toLowerCase() === q || d.name.toLowerCase().includes(q),
        )
      : devices;

    if (targets.length === 0) {
      return {
        ok: false,
        logSummary: `Backup : appareil introuvable (${filter})`,
        embeds: [
          {
            title: `Appareil introuvable : « ${filter} »`,
            description: `Appareils disponibles : ${devices.map((d) => `\`${d.id}\` (${d.name})`).join(', ')}`,
            color: COLOR_WARN,
          },
        ],
      };
    }

    const lines: string[] = [];
    let allOk = true;
    for (const dev of targets) {
      try {
        const b = await this.deps.backups.createBackup(dev.id, false);
        lines.push(`🟢 **${dev.name}** — \`${b.filename}\` (${Math.round(b.sizeBytes / 1024)} Ko)`);
      } catch (err) {
        allOk = false;
        const msg = err instanceof Error ? err.message : String(err);
        lines.push(`🔴 **${dev.name}** — Échec : ${msg}`);
      }
    }

    this.deps.db.insertJournal({
      deviceId: targets.length === 1 ? targets[0]!.id : 'network',
      deviceName: targets.length === 1 ? targets[0]!.name : 'Bot Discord',
      title: `[Discord] Sauvegarde configuration (${targets.length} appareil(s))`,
      ok: allOk,
      message: `Déclenchée par ${username}`,
      commands: ['show running-config'],
      demo: this.deps.db.getSettings().demoMode,
    });

    return {
      ok: allOk,
      logSummary: `Backup : ${targets.length} appareil(s)`,
      embeds: [
        {
          title: allOk ? 'Sauvegarde terminée' : 'Sauvegarde partielle',
          description: lines.join('\n'),
          color: allOk ? COLOR_OK : COLOR_WARN,
        },
      ],
    };
  }

  private async cmdDiag(): Promise<DiscordInteractionReply> {
    const report = await this.deps.diagnostic.runFullDiagnostic();
    const lines = report.steps.map((s) => {
      const icon = s.status === 'ok' ? '🟢' : s.status === 'warn' ? '🟠' : '🔴';
      return `${icon} **${s.deviceName} — ${s.label}** : ${s.summary}`;
    });

    return {
      ok: report.overallStatus !== 'error',
      logSummary: `Diagnostic : ${report.overallStatus}`,
      embeds: [
        {
          title:
            report.overallStatus === 'ok'
              ? 'Diagnostic réseau : tout est OK'
              : report.overallStatus === 'warn'
                ? 'Diagnostic réseau : avertissements'
                : 'Diagnostic réseau : problèmes détectés',
          description: truncate(lines.join('\n'), 3900),
          color:
            report.overallStatus === 'ok'
              ? COLOR_OK
              : report.overallStatus === 'warn'
                ? COLOR_WARN
                : COLOR_ERR,
        },
      ],
    };
  }

  private async cmdPortToggle(
    portNum: number,
    enable: boolean,
    userId: string,
    username: string,
  ): Promise<DiscordInteractionReply> {
    const sw = this.findPrimarySwitch();
    if (!sw) {
      return {
        ok: false,
        logSummary: 'Aucun switch configuré',
        embeds: [{ title: 'Aucun switch trouvé', color: COLOR_WARN }],
      };
    }

    const topo = await this.deps.topology.getTopology(false);
    const swNode = topo.nodes.find((n) => n.deviceId === sw.id);
    const topoPort = swNode?.ports.find((p) => p.label === String(portNum));
    const ov = await this.deps.sessions.call(sw.id, async (sess, dev) =>
      fetchDeviceOverview(sess, dev.id, dev.type),
    );
    const iface = ov.interfaces.find((i) => i.physical && i.label === String(portNum));
    if (!iface) {
      return {
        ok: false,
        logSummary: `Port ${portNum} introuvable`,
        embeds: [{ title: `Port ${portNum} introuvable sur ${sw.name}`, color: COLOR_WARN }],
      };
    }

    if (!enable) {
      const guard = isProtectedSwitchPort(topoPort, iface.description, iface.vlan);
      if (guard) {
        return {
          ok: false,
          logSummary: `Coupure port ${portNum} bloquée par sécurité`,
          embeds: [
            {
              title: 'Action bloquée par sécurité',
              description: `Impossible de couper le **Port ${portNum}** (${iface.name}) depuis Discord.\n\n**Raison :** ${guard}`,
              color: COLOR_ERR,
            },
          ],
        };
      }
    }

    const built = buildCiscoAction(
      sw.type,
      'port_toggle',
      { interface: iface.name, enable },
      { kind: sw.type, host: sw.host, networkMethod: true, interfaces: ov.interfaces },
    );

    const verb = enable ? 'Activer' : 'Couper';
    return this.createConfirmation(
      userId,
      `${verb} port ${portNum} (${iface.name})`,
      {
        title: `Confirmer : ${verb} le port ${portNum}`,
        description: `Switch **${sw.name}** — Port **${portNum}**${iface.description ? ` (${iface.description})` : ''}\n\`\`\`\n${built.commands.map((c) => c.command).join('\n')}\n\`\`\``,
        color: enable ? COLOR_INFO : COLOR_WARN,
      },
      async () => {
        const settings = this.deps.db.getSettings();
        const res = await this.deps.sessions.call(sw.id, async (sess) =>
          sess.configure(built.commands),
        );
        const ok = res.errors.length === 0;
        const savedMsg = ok ? await this.maybeAutoSave(sw.id) : null;
        this.deps.sessions.overviews.delete(sw.id);
        this.deps.topology.clearCache();
        this.deps.db.insertJournal({
          deviceId: sw.id,
          deviceName: sw.name,
          title: `[Discord] ${verb} port ${portNum}`,
          ok,
          message: ok ? `Exécuté par ${username}` : res.errors.map((e) => e.message).join(' ; '),
          commands: built.commands.map((c) => c.command),
          demo: settings.demoMode,
        });
        return {
          ok,
          logSummary: `${verb} port ${portNum} : ${ok ? 'OK' : 'Erreur'}`,
          embeds: [
            {
              title: ok ? `Port ${portNum} ${enable ? 'activé' : 'coupé'}` : `Erreur sur le port ${portNum}`,
              description: ok
                ? `Modification appliquée sur **${sw.name} • Port ${portNum}**.${savedMsg ? `\n${savedMsg}` : ''}`
                : res.errors.map((e) => `${e.command}: ${e.message}`).join('\n'),
              color: ok ? COLOR_OK : COLOR_ERR,
            },
          ],
        };
      },
    );
  }

  private async cmdPortProfile(
    portNum: number,
    profile: string,
    desc: string,
    userId: string,
    username: string,
  ): Promise<DiscordInteractionReply> {
    const sw = this.findPrimarySwitch();
    if (!sw) {
      return {
        ok: false,
        logSummary: 'Aucun switch configuré',
        embeds: [{ title: 'Aucun switch trouvé', color: COLOR_WARN }],
      };
    }

    const vlanByProfile: Record<string, { vlan: number; label: string }> = {
      serveur: { vlan: 10, label: 'Serveur / NAS (VLAN 10)' },
      poste: { vlan: 20, label: 'Poste / Imprimante (VLAN 20)' },
      admin: { vlan: 99, label: 'Administration (VLAN 99)' },
    };
    const chosen = vlanByProfile[profile];
    if (!chosen) {
      return {
        ok: false,
        logSummary: `Profil inconnu : ${profile}`,
        embeds: [{ title: 'Profil invalide (serveur, poste ou admin)', color: COLOR_WARN }],
      };
    }

    const topo = await this.deps.topology.getTopology(false);
    const swNode = topo.nodes.find((n) => n.deviceId === sw.id);
    const topoPort = swNode?.ports.find((p) => p.label === String(portNum));
    const ov = await this.deps.sessions.call(sw.id, async (sess, dev) =>
      fetchDeviceOverview(sess, dev.id, dev.type),
    );
    const iface = ov.interfaces.find((i) => i.physical && i.label === String(portNum));
    if (!iface) {
      return {
        ok: false,
        logSummary: `Port ${portNum} introuvable`,
        embeds: [{ title: `Port ${portNum} introuvable sur ${sw.name}`, color: COLOR_WARN }],
      };
    }

    const guard = isProtectedSwitchPort(topoPort, iface.description, iface.vlan);
    if (guard) {
      return {
        ok: false,
        logSummary: `Profil port ${portNum} bloqué par sécurité`,
        embeds: [
          {
            title: 'Action bloquée par sécurité',
            description: `Impossible de modifier le profil du **Port ${portNum}** (${iface.name}) depuis Discord.\n\n**Raison :** ${guard}`,
            color: COLOR_ERR,
          },
        ],
      };
    }

    const built = buildCiscoAction(
      sw.type,
      'port_profile',
      { interface: iface.name, vlan: chosen.vlan, description: desc, portfast: true },
      { kind: sw.type, host: sw.host, networkMethod: true, interfaces: ov.interfaces },
    );

    return this.createConfirmation(
      userId,
      `Profil ${chosen.label} sur port ${portNum}`,
      {
        title: `Confirmer le profil sur le port ${portNum}`,
        description: `Switch **${sw.name}** — Port **${portNum}** → **${chosen.label}**${desc ? ` (${desc})` : ''}\n\`\`\`\n${built.commands.map((c) => c.command).join('\n')}\n\`\`\``,
        color: COLOR_INFO,
      },
      async () => {
        const settings = this.deps.db.getSettings();
        const res = await this.deps.sessions.call(sw.id, async (sess) =>
          sess.configure(built.commands),
        );
        const ok = res.errors.length === 0;
        const savedMsg = ok ? await this.maybeAutoSave(sw.id) : null;
        this.deps.sessions.overviews.delete(sw.id);
        this.deps.topology.clearCache();
        this.deps.db.insertJournal({
          deviceId: sw.id,
          deviceName: sw.name,
          title: `[Discord] Profil ${chosen.label} sur port ${portNum}`,
          ok,
          message: ok ? `Appliqué par ${username}` : res.errors.map((e) => e.message).join(' ; '),
          commands: built.commands.map((c) => c.command),
          demo: settings.demoMode,
        });
        return {
          ok,
          logSummary: `Profil ${chosen.label} appliqué port ${portNum}`,
          embeds: [
            {
              title: ok ? `Profil appliqué sur le port ${portNum}` : `Erreur sur le port ${portNum}`,
              description: ok
                ? `Le port **${portNum}** est maintenant configuré en **${chosen.label}** avec PortFast.${savedMsg ? `\n${savedMsg}` : ''}`
                : res.errors.map((e) => `${e.command}: ${e.message}`).join('\n'),
              color: ok ? COLOR_OK : COLOR_ERR,
            },
          ],
        };
      },
    );
  }
}
