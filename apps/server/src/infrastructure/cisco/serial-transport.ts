import type { SerialPortDTO } from '@gr/shared';
import { TransportError } from '../../domain/errors.js';
import type { DeviceTransport } from '../../domain/ports.js';

interface MinimalSerialPort {
  write(data: Buffer, cb: (err?: Error | null) => void): void;
  close(cb?: (err?: Error | null) => void): void;
  on(event: 'data', listener: (chunk: Buffer) => void): void;
  on(event: 'close', listener: () => void): void;
  on(event: 'error', listener: (err: Error) => void): void;
}

export async function listAvailableSerialPorts(): Promise<SerialPortDTO[]> {
  try {
    const { SerialPort } = await import('serialport');
    const ports = await SerialPort.list();
    return ports.map((p) => {
      const friendly =
        'friendlyName' in p && typeof p.friendlyName === 'string' ? p.friendlyName : undefined;
      return {
        device: p.path,
        description: [friendly, p.manufacturer].filter(Boolean).join(' — ') || p.path,
      };
    });
  } catch {
    return [];
  }
}

export class SerialTransport implements DeviceTransport {
  readonly kind = 'serial' as const;
  readonly newline = '\r';

  private readonly port: MinimalSerialPort;
  private readonly chunks: string[] = [];
  private closed = false;
  private closeError: Error | null = null;
  private waiter: (() => void) | null = null;

  private constructor(port: MinimalSerialPort) {
    this.port = port;
    this.port.on('data', (chunk: Buffer) => {
      const text = chunk.toString('latin1');
      if (text) {
        this.chunks.push(text);
        this.notifyWaiter();
      }
    });
    this.port.on('close', () => {
      this.closed = true;
      this.notifyWaiter();
    });
    this.port.on('error', (err: Error) => {
      this.closeError = err;
      this.closed = true;
      this.notifyWaiter();
    });
  }

  static async open(comPort: string, baudRate = 9600): Promise<SerialTransport> {
    if (!comPort) {
      throw new TransportError('Aucun port COM choisi : choisissez-le dans les Paramètres.');
    }

    let SerialPortCtor: (typeof import('serialport'))['SerialPort'];
    try {
      const mod = await import('serialport');
      SerialPortCtor = mod.SerialPort;
    } catch {
      throw new TransportError(
        "Le module série (serialport) n'est pas disponible sur cet environnement. Relancez INSTALLER.bat.",
      );
    }

    return new Promise((resolve, reject) => {
      const port = new SerialPortCtor(
        {
          path: comPort,
          baudRate,
          dataBits: 8,
          parity: 'none',
          stopBits: 1,
          autoOpen: false,
        },
      );

      port.open((err) => {
        if (err) {
          reject(
            new TransportError(
              `Impossible d'ouvrir le port ${comPort} : ${err.message}. Vérifiez que le câble console est branché, que le pilote USB est installé, et qu'aucun autre logiciel (PuTTY…) n'utilise déjà ce port.`,
            ),
          );
          return;
        }
        resolve(new SerialTransport(port));
      });
    });
  }

  async send(text: string): Promise<void> {
    if (this.closed) {
      throw new TransportError('Câble console débranché ou port fermé.');
    }
    await new Promise<void>((resolve, reject) => {
      this.port.write(Buffer.from(text, 'latin1'), (err) => {
        if (err) {
          reject(new TransportError(`Câble console : erreur d'envoi (${err.message})`));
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
      throw new TransportError(
        `Câble console débranché ? ${this.closeError ? `(${this.closeError.message})` : ''}`,
      );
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
    return '';
  }

  async close(): Promise<void> {
    this.closed = true;
    this.notifyWaiter();
    await new Promise<void>((resolve) => {
      try {
        this.port.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  private notifyWaiter(): void {
    const w = this.waiter;
    if (w) {
      this.waiter = null;
      w();
    }
  }
}
