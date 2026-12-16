import { Client, type ClientChannel, type ConnectConfig } from 'ssh2';
import { LoginError, TransportError } from '../../domain/errors.js';
import type { DeviceTransport } from '../../domain/ports.js';

export interface SshConnectOptions {
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly password: string;
  readonly timeoutMs: number;
  readonly legacyAlgorithms: boolean;
}

export class SshTransport implements DeviceTransport {
  readonly kind = 'ssh' as const;
  readonly newline = '\n';

  private readonly client: Client;
  private readonly stream: ClientChannel;
  private readonly chunks: string[] = [];
  private closed = false;
  private closeError: Error | null = null;
  private waiter: (() => void) | null = null;

  private constructor(client: Client, stream: ClientChannel) {
    this.client = client;
    this.stream = stream;

    this.stream.on('data', (data: Buffer) => {
      const text = data.toString('utf8');
      if (text) {
        this.chunks.push(text);
        this.notifyWaiter();
      }
    });
    this.stream.on('close', () => {
      this.closed = true;
      this.notifyWaiter();
    });
    this.stream.on('error', (err: Error) => {
      this.closeError = err;
      this.closed = true;
      this.notifyWaiter();
    });
    this.client.on('close', () => {
      this.closed = true;
      this.notifyWaiter();
    });
  }

  static connect(opts: SshConnectOptions): Promise<SshTransport> {
    if (!opts.username) {
      return Promise.reject(
        new LoginError(
          "SSH demande un nom d'utilisateur : renseignez-le dans les Paramètres de l'appareil.",
        ),
      );
    }

    return new Promise((resolve, reject) => {
      const client = new Client();
      let settled = false;

      const finishError = (err: Error): void => {
        if (!settled) {
          settled = true;
          try {
            client.end();
          } catch {
            // ignore
          }
          reject(err);
        }
      };

      const config: ConnectConfig = {
        host: opts.host,
        port: opts.port,
        username: opts.username,
        password: opts.password,
        readyTimeout: opts.timeoutMs,
        tryKeyboard: true,
        // Cisco 1921 (IOS 15.x) commonly requires legacy DH/RSA/CBC fallback alongside modern suites.
        algorithms: opts.legacyAlgorithms
          ? {
              kex: [
                'curve25519-sha256',
                'curve25519-sha256@libssh.org',
                'ecdh-sha2-nistp256',
                'diffie-hellman-group-exchange-sha256',
                'diffie-hellman-group14-sha256',
                'diffie-hellman-group14-sha1',
                'diffie-hellman-group-exchange-sha1',
                'diffie-hellman-group1-sha1',
              ],
              serverHostKey: [
                'ssh-ed25519',
                'ecdsa-sha2-nistp256',
                'rsa-sha2-512',
                'rsa-sha2-256',
                'ssh-rsa',
              ],
              cipher: [
                'aes128-gcm@openssh.com',
                'aes256-gcm@openssh.com',
                'aes128-ctr',
                'aes192-ctr',
                'aes256-ctr',
                'aes128-cbc',
                'aes256-cbc',
                '3des-cbc',
              ],
              hmac: ['hmac-sha2-256', 'hmac-sha2-512', 'hmac-sha1'],
            }
          : undefined,
      };

      client.on('keyboard-interactive', (_name, _instr, _lang, prompts, finish) => {
        finish(prompts.map(() => opts.password));
      });

      client.on('ready', () => {
        client.shell({ cols: 250, rows: 1000, term: 'dumb' }, (err, stream) => {
          if (err) {
            finishError(new TransportError(`Impossible d'ouvrir le shell SSH : ${err.message}`));
            return;
          }
          if (!settled) {
            settled = true;
            resolve(new SshTransport(client, stream));
          }
        });
      });

      client.on('error', (err: Error & { level?: string; code?: string }) => {
        if (err.level === 'client-authentication') {
          finishError(
            new LoginError("Nom d'utilisateur ou mot de passe SSH refusé par l'appareil."),
          );
        } else if (err.code === 'ECONNREFUSED') {
          finishError(
            new TransportError(
              `${opts.host} refuse la connexion SSH : SSH n'est peut-être pas activé (utilisez Telnet ou « Activer SSH » dans Réglages).`,
            ),
          );
        } else if (err.level === 'client-timeout' || err.code === 'ETIMEDOUT') {
          finishError(
            new TransportError(`L'appareil ${opts.host} ne répond pas en SSH (délai dépassé).`),
          );
        } else {
          finishError(new TransportError(`Connexion SSH impossible : ${err.message}`));
        }
      });

      client.connect(config);
    });
  }

  async send(text: string): Promise<void> {
    if (this.closed) {
      throw new TransportError("L'appareil a fermé la connexion SSH.");
    }
    await new Promise<void>((resolve, reject) => {
      this.stream.write(text, (err) => {
        if (err) {
          reject(new TransportError(`Connexion SSH perdue : ${err.message}`));
        } else {
          resolve();
        }
      });
    });
  }

  async read(timeoutMs = 200): Promise<string> {
    if (this.chunks.length > 0) {
      return this.chunks.splice(0).join('');
    }
    if (this.closed) {
      if (this.closeError) {
        throw new TransportError(`Connexion SSH perdue : ${this.closeError.message}`);
      }
      throw new TransportError("L'appareil a fermé la connexion SSH.");
    }

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (this.waiter === onWake) {
          this.waiter = null;
        }
        resolve();
      }, timeoutMs);

      const onWake = (): void => {
        clearTimeout(timer);
        this.waiter = null;
        resolve();
      };
      this.waiter = onWake;
    });

    if (this.chunks.length > 0) {
      return this.chunks.splice(0).join('');
    }
    if (this.closed) {
      throw new TransportError("L'appareil a fermé la connexion SSH.");
    }
    return '';
  }

  async close(): Promise<void> {
    this.closed = true;
    this.notifyWaiter();
    try {
      this.stream.end();
      this.client.end();
    } catch {
      // ignore
    }
  }

  private notifyWaiter(): void {
    const w = this.waiter;
    if (w) {
      this.waiter = null;
      w();
    }
  }
}
