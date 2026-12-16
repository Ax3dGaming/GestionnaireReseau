import type { CiscoCommandSpec, DeviceKind } from '@gr/shared';
import {
  CommandTimeoutError,
  DeviceError,
  LoginError,
  TransportError,
} from '../../domain/errors.js';
import type { DeviceTransport } from '../../domain/ports.js';

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]|\x1b[=>]/g;
// eslint-disable-next-line no-control-regex
const ERASE_RE = /\x08+ +\x08+/g;
const MORE_RE =
  / ?-{1,2} ?More ?-{1,2} ?|<--- More --->|More:\s*<space>[^\n]*<return>[^\n]*/i;
const MORE_FALLBACK_RE = /More:\s*<space>[^\n]*$/i;
const PROMPT_RE =
  /(?:^|\n)[ \t]*([A-Za-z0-9_.\-/]*)(\([A-Za-z0-9_.\-/,: ]+\))?([>#])[ \t]*$/;
const SYSLOG_TAG_RE = /%[A-Za-z0-9_]+-[0-7A-Za-z]-[A-Za-z0-9_]+:/;
const INLINE_SYSLOG_AFTER_PROMPT_RE =
  /((?:^|\n)[ \t]*[A-Za-z0-9_.\-/]*(?:\([A-Za-z0-9_.\-/,: ]+\))?[>#])[ \t]*[^\n]*%[A-Za-z0-9_]+-[0-7A-Za-z]-[A-Za-z0-9_]+:[^\n]*\n*$/;
const ERR_RE =
  /%\s*(Invalid|Incomplete|Ambiguous|Unknown|Unrecognized|Bad |Error|Cannot|Can't|No such|Failed|Denied|Access denied|Not allowed)|%[^\n]*(does not exist|must be|out of range|not supported|too long|too short)/i;

export interface PromptAnswerRule {
  readonly pattern: RegExp;
  readonly response: string;
}

export const CONFIG_ANSWERS: readonly PromptAnswerRule[] = [
  { pattern: /\[yes\/no\]:?\s*$/i, response: 'yes' },
  { pattern: /\[confirm\]\s*$/i, response: '' },
  { pattern: /How many bits in the modulus[^:]*:\s*$/i, response: '2048' },
];

export const SAVE_ANSWERS: readonly PromptAnswerRule[] = [
  { pattern: /Destination filename \[[^\]]*\]\?\s*$/i, response: '' },
  { pattern: /Overwrite file[^?]*\?\s*$/i, response: 'Y' },
  { pattern: /\(Y\/N\)\s*(?:\[[YN]\])?\s*\??\s*$/i, response: 'Y' },
  { pattern: /\[Y\/N\]\s*\??\s*$/i, response: 'Y' },
  { pattern: /\[confirm\]\s*$/i, response: '' },
];

export const RELOAD_ANSWERS: readonly PromptAnswerRule[] = [
  { pattern: /Save\?\s*\[yes\/no\]:\s*$/i, response: 'no' },
  { pattern: /\[confirm\]\s*$/i, response: '' },
  { pattern: /\[Y\]es or \[N\]o\??\s*$/i, response: 'Y' },
  { pattern: /\(y\/n\)\??\s*$/i, response: 'y' },
];

const NO_ENABLE_SET =
  "Aucun mot de passe administrateur (enable) n'est configuré sur l'appareil : " +
  "Cisco refuse alors l'accès administrateur à distance. Connectez-vous une première fois " +
  "avec le câble console et utilisez « Mots de passe » dans Réglages.";

const WRONG_ENABLE =
  'Le mot de passe administrateur (enable) a été refusé. Corrigez-le dans les Paramètres.';

export function cleanCiscoText(text: string): string {
  return text
    .replace(ANSI_RE, '')
    .replace(ERASE_RE, '')
    .replaceAll('\x08', '')
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '')
    .replaceAll('\x00', '')
    .replaceAll('\x07', '');
}

export function stripTrailingSyslog(buf: string): string {
  let out = buf;
  while (true) {
    const afterInline = out.replace(INLINE_SYSLOG_AFTER_PROMPT_RE, '$1');
    if (afterInline !== out) {
      out = afterInline;
      break;
    }
    const trimmed = out.replace(/\n+$/, '');
    const nlIdx = trimmed.lastIndexOf('\n');
    if (nlIdx < 0) {
      break;
    }
    const lastLine = trimmed.slice(nlIdx + 1);
    if (SYSLOG_TAG_RE.test(lastLine)) {
      out = trimmed.slice(0, nlIdx).replace(/\n+$/, '');
      continue;
    }
    break;
  }
  return out;
}

function endsWithSyslogLine(buf: string): boolean {
  const trimmed = buf.replace(/\n+$/, '');
  const lastLine = trimmed.slice(trimmed.lastIndexOf('\n') + 1);
  return SYSLOG_TAG_RE.test(lastLine);
}

export function hasCiscoPrompt(buf: string): boolean {
  const cleaned = stripTrailingSyslog(buf);
  return PROMPT_RE.test(cleaned);
}

export function extractLastLine(buf: string): string {
  const cleaned = stripTrailingSyslog(buf).replace(/\n+$/, '');
  const lines = cleaned.split('\n');
  return (lines[lines.length - 1] ?? '').trim();
}

export interface CiscoSessionCredentials {
  readonly username: string;
  readonly password: string;
  readonly enablePassword: string;
}

export interface ConfigureCommandError {
  readonly command: string;
  readonly message: string;
}

export class CiscoSession {
  private readonly transport: DeviceTransport;
  private readonly nl: string;
  private readonly username: string;
  private readonly password: string;
  private readonly enablePassword: string;

  prompt = '';
  lastUsedMs = Date.now();

  constructor(transport: DeviceTransport, creds: CiscoSessionCredentials) {
    this.transport = transport;
    this.nl = transport.newline;
    this.username = creds.username;
    this.password = creds.password;
    this.enablePassword = creds.enablePassword;
  }

  get hostname(): string {
    const m = /^([A-Za-z0-9_.\-/]*)/.exec(this.prompt.trim());
    return m?.[1] ?? '';
  }

  async close(): Promise<void> {
    await this.transport.close();
  }

  private async readClean(timeoutMs = 250): Promise<string> {
    return cleanCiscoText(await this.transport.read(timeoutMs));
  }

  private async drain(quietMs?: number, maxMs = 800): Promise<void> {
    const slice = quietMs ?? (this.transport.kind === 'sim' ? 5 : 80);
    const end = Date.now() + maxMs;
    while (Date.now() < end) {
      const chunk = await this.transport.read(slice);
      if (!chunk) {
        return;
      }
    }
  }

  private async waitPrompt(
    timeoutMs = 20000,
    answers: readonly PromptAnswerRule[] = [],
  ): Promise<string> {
    let buf = '';
    let mark = 0;
    const end = Date.now() + timeoutMs;
    let lastDataMs = Date.now();
    let syslogNudges = 0;
    const syslogNudgeDelayMs = this.transport.kind === 'sim' ? 100 : 2000;

    while (true) {
      if (Date.now() > end) {
        throw new CommandTimeoutError("L'appareil n'a pas répondu à temps.", buf);
      }
      const chunk = await this.readClean(this.transport.kind === 'sim' ? 20 : 200);
      if (chunk) {
        buf += chunk;
        lastDataMs = Date.now();
        if (MORE_RE.test(buf.slice(-120))) {
          buf = buf.replace(MORE_RE, '');
          await this.transport.send(' ');
          continue;
        }
        const tail = buf.slice(mark).slice(-250);
        for (const rule of answers) {
          if (rule.pattern.test(tail)) {
            await this.transport.send(rule.response + this.nl);
            mark = buf.length;
            break;
          }
        }
        continue;
      }
      if (MORE_FALLBACK_RE.test(buf.slice(-120))) {
        buf = buf.replace(MORE_FALLBACK_RE, '');
        await this.transport.send(' ');
        continue;
      }
      if (buf.length > mark && hasCiscoPrompt(buf)) {
        this.prompt = extractLastLine(buf);
        return buf;
      }
      if (
        buf.length > mark &&
        answers.length === 0 &&
        /(?:^|\n)[ \t]*(?:username|user name|login|password)\s*:\s*$/i.test(buf.slice(-120))
      ) {
        // Device returned to login prompt (e.g. console/VTY idle timeout): trigger clean session reconnect
        throw new TransportError('Session expirée sur l’appareil (reconnexion automatique).');
      }
      if (
        buf.length > mark &&
        syslogNudges < 2 &&
        Date.now() - lastDataMs >= syslogNudgeDelayMs &&
        endsWithSyslogLine(buf)
      ) {
        syslogNudges += 1;
        lastDataMs = Date.now();
        await this.transport.send(this.nl);
      }
    }
  }

  static stripOutput(buf: string, cmd: string): string {
    const cleaned = stripTrailingSyslog(buf);
    const lines = cleaned.split('\n');
    while (lines.length > 0 && !lines[0]!.trim()) {
      lines.shift();
    }
    const trimmedCmd = cmd.trim();
    if (lines.length > 0 && trimmedCmd && lines[0]!.includes(trimmedCmd.slice(0, 15))) {
      lines.shift();
    }
    if (lines.length > 0 && PROMPT_RE.test('\n' + lines[lines.length - 1]!)) {
      lines.pop();
    }
    return lines.join('\n').replace(/^\n+|\n+$/g, '');
  }

  async login(timeoutMs = 40000): Promise<string> {
    let buf = '';
    const end = Date.now() + timeoutMs;
    let lastActivity = Date.now();
    let nudges = 0;
    let pwdSent = 0;
    let userSent = 0;
    let menuSent = 0;

    if (this.transport.kind !== 'telnet') {
      await this.transport.send(this.nl);
    }

    const readSlice = this.transport.kind === 'sim' ? 25 : 250;
    const nudgeDelay = this.transport.kind === 'sim' ? 300 : 2500;

    while (Date.now() < end) {
      const chunk = await this.readClean(readSlice);
      if (chunk) {
        buf += chunk;
        lastActivity = Date.now();
        const tail = buf.slice(-400);
        const low = tail.toLowerCase();

        if (low.includes('password required, but none set')) {
          throw new LoginError(
            "L'appareil refuse Telnet car aucun mot de passe Telnet n'y est configuré. " +
              'Branchez le câble console et utilisez « Mots de passe » dans Réglages.',
          );
        }
        if (/%\s?(bad passwords|login invalid|authentication failed|access denied)/.test(low)) {
          throw new LoginError(
            "Identifiants refusés par l'appareil. Corrigez-les dans les Paramètres.",
          );
        }
        if (MORE_RE.test(tail.slice(-120)) || MORE_FALLBACK_RE.test(tail.slice(-120))) {
          buf = buf.replace(MORE_RE, '').replace(MORE_FALLBACK_RE, '');
          await this.transport.send('q');
          continue;
        }
        if (/initial configuration dialog\?.*\[yes\/no\]:\s*$/is.test(tail)) {
          await this.transport.send('no' + this.nl);
          buf = '';
          continue;
        }
        if (/terminate autoinstall\?.*\[yes\]:?\s*$/is.test(tail)) {
          await this.transport.send('yes' + this.nl);
          buf = '';
          continue;
        }
        if (/press (return|enter)[^\n]*$/i.test(tail)) {
          await this.transport.send(this.nl);
          buf = '';
          continue;
        }
        if (/(username|login|user name)\s*:\s*$/i.test(tail)) {
          if (!this.username) {
            throw new LoginError(
              "L'appareil demande un nom d'utilisateur, mais aucun n'est renseigné dans les Paramètres.",
            );
          }
          if (userSent >= 1) {
            throw new LoginError(
              "Nom d'utilisateur ou mot de passe refusé. Corrigez-les dans les Paramètres.",
            );
          }
          await this.transport.send(this.username + this.nl);
          userSent += 1;
          buf = '';
          continue;
        }
        if (/password\s*:\s*$/i.test(tail)) {
          if (!this.password) {
            throw new LoginError(
              "L'appareil demande un mot de passe de connexion, mais aucun n'est renseigné dans les Paramètres.",
            );
          }
          if (pwdSent >= 1) {
            throw new LoginError(
              'Mot de passe de connexion refusé. Corrigez-le dans les Paramètres.',
            );
          }
          await this.transport.send(this.password + this.nl);
          pwdSent += 1;
          buf = '';
          continue;
        }
        if (/Enter Selection:\s*$/.test(tail)) {
          // Catalyst 1900 startup menu: [K] enters the Command Line Interface.
          if (menuSent >= 3) {
            throw new LoginError(
              'Le menu du switch Catalyst 1900 ne propose pas la ligne de commande [K].',
            );
          }
          await this.transport.send('K');
          menuSent += 1;
          buf = '';
          continue;
        }
        continue;
      }

      if (buf && hasCiscoPrompt(buf)) {
        this.prompt = extractLastLine(buf);
        return this.prompt;
      }

      if (Date.now() - lastActivity > nudgeDelay) {
        if (nudges >= 5) {
          break;
        }
        await this.transport.send(this.nl);
        nudges += 1;
        lastActivity = Date.now();
      }
    }

    throw new LoginError(
      "L'appareil ne répond pas comme un appareil Cisco (pas d'invite de commande). " +
        "Vérifiez le type d'appareil et la vitesse du port (9600).",
    );
  }

  async afterLogin(kind: DeviceKind): Promise<void> {
    if (kind === 'cisco_smb') {
      try {
        await this.run('terminal datadump', 8000);
      } catch {
        // Non-fatal
      }
      return;
    }
    if (kind !== 'cat1900') {
      const cmds =
        kind === 'ios_switch'
          ? ['terminal length 0', 'terminal width 0', 'terminal datadump']
          : ['terminal length 0', 'terminal width 0'];
      for (const command of cmds) {
        try {
          await this.run(command, 8000);
        } catch {
          // Non-fatal if device ignores terminal width/length/datadump
        }
      }
    }
  }

  async syncPrompt(): Promise<string> {
    await this.drain();
    await this.transport.send(this.nl);
    await this.waitPrompt(10000);
    return this.prompt;
  }

  async leaveConfig(): Promise<void> {
    for (let i = 0; i < 4; i += 1) {
      if (!this.prompt.includes('(')) {
        return;
      }
      await this.run('end', 8000);
      if (this.prompt.includes('(')) {
        await this.run('exit', 8000);
      }
    }
  }

  async ensureEnable(): Promise<void> {
    let p = await this.syncPrompt();
    if (p.includes('(')) {
      await this.leaveConfig();
      p = this.prompt;
    }
    if (p.endsWith('#')) {
      return;
    }

    await this.drain();
    await this.transport.send('enable' + this.nl);
    let buf = '';
    let sent = false;
    const end = Date.now() + 15000;
    const readSlice = this.transport.kind === 'sim' ? 25 : 200;

    while (Date.now() < end) {
      const chunk = await this.readClean(readSlice);
      if (chunk) {
        buf += chunk;
        if (/password\s*:\s*$/i.test(buf)) {
          if (sent) {
            await this.transport.send(this.nl);
            throw new LoginError(WRONG_ENABLE);
          }
          if (!this.enablePassword) {
            await this.transport.send(this.nl);
            throw new LoginError(
              "L'appareil demande le mot de passe administrateur (enable), mais il n'est pas renseigné dans les Paramètres.",
            );
          }
          await this.transport.send(this.enablePassword + this.nl);
          sent = true;
          buf = '';
        }
        continue;
      }

      if (/no password set/i.test(buf)) {
        throw new LoginError(NO_ENABLE_SET);
      }
      if (/(bad secrets|access denied|bad passwords|invalid password|incorrect)/i.test(buf)) {
        throw new LoginError(WRONG_ENABLE);
      }
      if (hasCiscoPrompt(buf)) {
        this.prompt = extractLastLine(buf);
        if (this.prompt.endsWith('#')) {
          return;
        }
        throw new LoginError(WRONG_ENABLE);
      }
    }

    throw new LoginError("Pas de réponse à la commande 'enable'.");
  }

  async run(
    cmd: string,
    timeoutMs = 20000,
    answers: readonly PromptAnswerRule[] = [],
  ): Promise<string> {
    this.lastUsedMs = Date.now();
    await this.drain();
    await this.transport.send(cmd + this.nl);
    const buf = await this.waitPrompt(timeoutMs, answers);
    this.lastUsedMs = Date.now();
    return CiscoSession.stripOutput(buf, cmd);
  }

  async abort(): Promise<void> {
    try {
      await this.transport.send('\x1e');
      await new Promise((r) => setTimeout(r, 150));
      await this.transport.send('x');
      await this.waitPrompt(8000);
    } catch {
      // ignore
    }
  }

  async configure(
    commands: readonly CiscoCommandSpec[],
    defaultTimeoutMs = 25000,
  ): Promise<{ transcript: string[]; errors: ConfigureCommandError[] }> {
    await this.ensureEnable();
    const transcript: string[] = [];
    const errors: ConfigureCommandError[] = [];

    await this.run('configure terminal', 10000);
    if (!this.prompt.includes('(config')) {
      throw new DeviceError("Impossible d'entrer en mode configuration.");
    }

    try {
      for (const spec of commands) {
        const promptBefore = this.prompt;
        const out = await this.run(
          spec.command,
          spec.timeoutMs ?? defaultTimeoutMs,
          CONFIG_ANSWERS,
        );
        transcript.push(`${promptBefore}${spec.command}${out ? `\n${out}` : ''}`);
        if (ERR_RE.test(out)) {
          errors.push({ command: spec.command, message: out.trim() });
        }
      }
    } finally {
      try {
        await this.leaveConfig();
      } catch {
        // ignore cleanup failure if link dropped intentionally
      }
    }

    return { transcript, errors };
  }
}
