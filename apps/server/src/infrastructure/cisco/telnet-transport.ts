import net from 'node:net';
import { TransportError } from '../../domain/errors.js';
import type { DeviceTransport } from '../../domain/ports.js';

const IAC = 255;
const DONT = 254;
const DO = 253;
const WONT = 252;
const WILL = 251;
const SB = 250;
const SE = 240;

export class TelnetTransport implements DeviceTransport {
  readonly kind = 'telnet' as const;
  readonly newline = '\r\n';

  private readonly socket: net.Socket;
  private pending: Buffer = Buffer.alloc(0);
  private readonly chunks: string[] = [];
  private closed = false;
  private closeError: Error | null = null;
  private waiter: (() => void) | null = null;

  private constructor(socket: net.Socket) {
    this.socket = socket;
    this.socket.on('data', (data: Buffer) => {
      const text = this.processTelnetBytes(Buffer.concat([this.pending, data]));
      if (text) {
        this.chunks.push(text);
        this.notifyWaiter();
      }
    });
    this.socket.on('close', () => {
      this.closed = true;
      this.notifyWaiter();
    });
    this.socket.on('error', (err: Error) => {
      this.closeError = err;
      this.closed = true;
      this.notifyWaiter();
    });
  }

  static connect(host: string, port = 23, timeoutMs = 10000): Promise<TelnetTransport> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host, port });
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          socket.destroy();
          reject(
            new TransportError(
              `L'appareil ${host} ne répond pas (délai dépassé). Vérifiez qu'il est allumé, branché au réseau et que l'adresse IP est la bonne.`,
            ),
          );
        }
      }, timeoutMs);

      socket.once('connect', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(new TelnetTransport(socket));
        }
      });

      socket.once('error', (err: NodeJS.ErrnoException) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (err.code === 'ECONNREFUSED') {
            reject(
              new TransportError(
                `${host} refuse la connexion Telnet (port ${port}). Telnet n'est peut-être pas activé sur l'appareil : configurez-le d'abord avec le câble console.`,
              ),
            );
          } else {
            reject(new TransportError(`Impossible de joindre ${host} : ${err.message}`));
          }
        }
      });
    });
  }

  async send(text: string): Promise<void> {
    if (this.closed) {
      throw new TransportError("La connexion Telnet avec l'appareil a été fermée.");
    }
    const raw = Buffer.from(text, 'latin1');
    const escaped: number[] = [];
    for (const byte of raw) {
      escaped.push(byte);
      if (byte === IAC) {
        escaped.push(IAC);
      }
    }
    await this.writeRaw(Buffer.from(escaped));
  }

  async read(timeoutMs = 200): Promise<string> {
    if (this.chunks.length > 0) {
      return this.chunks.splice(0).join('');
    }
    if (this.closed) {
      if (this.closeError) {
        throw new TransportError(`Connexion perdue : ${this.closeError.message}`);
      }
      throw new TransportError("L'appareil a fermé la connexion.");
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
      if (this.closeError) {
        throw new TransportError(`Connexion perdue : ${this.closeError.message}`);
      }
      throw new TransportError("L'appareil a fermé la connexion.");
    }
    return '';
  }

  async close(): Promise<void> {
    this.closed = true;
    this.notifyWaiter();
    try {
      this.socket.destroy();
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

  private writeRaw(buf: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.write(buf, (err) => {
        if (err) {
          reject(new TransportError(`Connexion perdue : ${err.message}`));
        } else {
          resolve();
        }
      });
    });
  }

  private processTelnetBytes(data: Buffer): string {
    const out: number[] = [];
    let i = 0;
    const len = data.length;
    this.pending = Buffer.alloc(0);

    while (i < len) {
      const b = data[i]!;
      if (b !== IAC) {
        out.push(b);
        i += 1;
        continue;
      }
      if (i + 1 >= len) {
        this.pending = data.subarray(i);
        break;
      }
      const cmd = data[i + 1]!;
      if (cmd === IAC) {
        out.push(IAC);
        i += 2;
      } else if (cmd === DO || cmd === DONT || cmd === WILL || cmd === WONT) {
        if (i + 2 >= len) {
          this.pending = data.subarray(i);
          break;
        }
        const opt = data[i + 2]!;
        if (cmd === DO) {
          void this.writeRaw(Buffer.from([IAC, WONT, opt])).catch(() => undefined);
        } else if (cmd === WILL) {
          const reply = opt === 1 || opt === 3 ? DO : DONT;
          void this.writeRaw(Buffer.from([IAC, reply, opt])).catch(() => undefined);
        }
        i += 3;
      } else if (cmd === SB) {
        const endSeq = data.indexOf(Buffer.from([IAC, SE]), i + 2);
        if (endSeq < 0) {
          this.pending = data.subarray(i);
          break;
        }
        i = endSeq + 2;
      } else {
        i += 2;
      }
    }

    return Buffer.from(out).toString('latin1');
  }
}
