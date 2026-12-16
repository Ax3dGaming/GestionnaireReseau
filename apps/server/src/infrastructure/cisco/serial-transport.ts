import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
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
      const details = [friendly, p.manufacturer].filter(Boolean).join(' — ');
      return {
        device: p.path,
        description: details || p.path,
      };
    });
  } catch {
    return [];
  }
}

/**
 * Fallback Windows serial transport using built-in .NET System.IO.Ports.SerialPort
 * via PowerShell. Used when @serialport/bindings-cpp fails with Win32 SetCommState
 * error 31 on certain USB-to-Serial (CH340/PL2303/CDC) drivers.
 */
class WindowsDotNetSerialTransport implements DeviceTransport {
  readonly kind = 'serial' as const;
  readonly newline = '\r';

  private readonly proc: ChildProcessWithoutNullStreams;
  private readonly chunks: string[] = [];
  private closed = false;
  private closeError: string | null = null;
  private waiter: (() => void) | null = null;

  private constructor(proc: ChildProcessWithoutNullStreams) {
    this.proc = proc;
    let lineBuf = '';
    this.proc.stdout.on('data', (data: Buffer) => {
      lineBuf += data.toString('utf8');
      const lines = lineBuf.split(/\r?\n/);
      lineBuf = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('DATA:')) {
          const decoded = Buffer.from(line.slice(5), 'base64').toString('latin1');
          if (decoded) {
            this.chunks.push(decoded);
            this.notifyWaiter();
          }
        } else if (line.startsWith('ERR:')) {
          this.closeError = line.slice(4);
          this.closed = true;
          this.notifyWaiter();
        }
      }
    });
    this.proc.on('exit', () => {
      this.closed = true;
      this.notifyWaiter();
    });
    this.proc.on('error', (err) => {
      this.closeError = err.message;
      this.closed = true;
      this.notifyWaiter();
    });
  }

  static open(comPort: string, baudRate: number): Promise<WindowsDotNetSerialTransport> {
    if (!/^COM\d+$/i.test(comPort)) {
      return Promise.reject(new TransportError(`Nom de port COM invalide : ${comPort}`));
    }
    const safeBaud = Math.min(Math.max(1200, Math.trunc(baudRate || 9600)), 115200);
    const script = [
      '$ErrorActionPreference = "Stop";',
      `$sp = New-Object System.IO.Ports.SerialPort "${comPort}", ${safeBaud}, "None", 8, "One";`,
      '$sp.Handshake = [System.IO.Ports.Handshake]::None;',
      '$sp.ReadTimeout = 50;',
      '$sp.WriteTimeout = 3000;',
      'try { $sp.Open(); [Console]::Out.WriteLine("READY"); [Console]::Out.Flush(); }',
      'catch { [Console]::Out.WriteLine("OPENERR:" + $_.Exception.Message); [Console]::Out.Flush(); exit 1; }',
      '$buf = New-Object byte[] 4096;',
      '$inTask = [Console]::In.ReadLineAsync();',
      'while ($sp.IsOpen) {',
      '  if ($inTask.IsCompleted) {',
      '    $cmd = $inTask.Result;',
      '    if ($null -eq $cmd -or $cmd -eq "QUIT") { break }',
      '    if ($cmd.StartsWith("SEND:")) {',
      '      $bytes = [Convert]::FromBase64String($cmd.Substring(5));',
      '      $sp.Write($bytes, 0, $bytes.Length);',
      '    }',
      '    $inTask = [Console]::In.ReadLineAsync();',
      '  }',
      '  $avail = $sp.BytesToRead;',
      '  if ($avail -gt 0) {',
      '    $n = $sp.Read($buf, 0, [Math]::Min($avail, $buf.Length));',
      '    if ($n -gt 0) {',
      '      [Console]::Out.WriteLine("DATA:" + [Convert]::ToBase64String($buf, 0, $n));',
      '      [Console]::Out.Flush();',
      '    }',
      '  } else { Start-Sleep -Milliseconds 15 }',
      '}',
      'try { $sp.Close() } catch {}',
    ].join(' ');

    return new Promise((resolve, reject) => {
      const proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true },
      );

      let settled = false;
      let initBuf = '';
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          proc.kill();
          reject(new TransportError(`Délai dépassé lors de l'ouverture du port ${comPort}.`));
        }
      }, 6000);

      const onData = (chunk: Buffer): void => {
        initBuf += chunk.toString('utf8');
        if (initBuf.includes('READY')) {
          settled = true;
          clearTimeout(timer);
          proc.stdout.off('data', onData);
          resolve(new WindowsDotNetSerialTransport(proc));
        } else if (initBuf.includes('OPENERR:')) {
          settled = true;
          clearTimeout(timer);
          proc.stdout.off('data', onData);
          const msg = initBuf.split('OPENERR:')[1]?.trim() ?? 'Erreur ouverture port COM';
          proc.kill();
          reject(new TransportError(msg));
        }
      };

      proc.stdout.on('data', onData);
      proc.once('exit', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new TransportError(`Le port ${comPort} n'a pas pu être ouvert.`));
        }
      });
    });
  }

  async send(text: string): Promise<void> {
    if (this.closed) {
      throw new TransportError('Câble console débranché ou port fermé.');
    }
    const b64 = Buffer.from(text, 'latin1').toString('base64');
    this.proc.stdin.write(`SEND:${b64}\n`);
  }

  async read(timeoutMs = 200): Promise<string> {
    if (this.chunks.length > 0) {
      return this.chunks.splice(0).join('');
    }
    if (this.closed) {
      throw new TransportError(
        `Câble console débranché ? ${this.closeError ? `(${this.closeError})` : ''}`,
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

    return this.chunks.splice(0).join('');
  }

  async close(): Promise<void> {
    this.closed = true;
    this.notifyWaiter();
    try {
      this.proc.stdin.write('QUIT\n');
      this.proc.kill();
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

function formatSerialOpenError(comPort: string, rawMessage: string): string {
  const isError31 =
    rawMessage.includes('error code 31') ||
    rawMessage.includes('SetCommState') ||
    rawMessage.toLowerCase().includes('not functioning');

  if (isError31) {
    return (
      `Impossible d'ouvrir ${comPort} (${rawMessage}). Causes fréquentes sous Windows 11 : ` +
      `1) ${comPort} est peut-être un port Bluetooth ou virtuel et non le câble console (vérifiez son nom dans Gestionnaire de périphériques > Ports COM) ; ` +
      `2) Le pilote USB-série (Prolific PL2303 / CH340 / FTDI) est bloqué : faites un clic droit > Désactiver puis Réactiver sur ${comPort}, ou installez le pilote officiel du fabricant ; ` +
      `3) Débranchez et rebranchez le câble directement sur un port USB du PC (sans hub) et vérifiez que PuTTY est fermé.`
    );
  }

  return (
    `Impossible d'ouvrir le port ${comPort} : ${rawMessage}. Vérifiez que le câble console est branché, ` +
    `que le pilote USB est installé, et qu'aucun autre logiciel (PuTTY…) n'utilise déjà ce port.`
  );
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

  static async open(comPort: string, baudRate = 9600): Promise<DeviceTransport> {
    if (!comPort) {
      throw new TransportError('Aucun port COM choisi : choisissez-le dans les Paramètres.');
    }

    let SerialPortCtor: (typeof import('serialport'))['SerialPort'] | null = null;
    try {
      const mod = await import('serialport');
      SerialPortCtor = mod.SerialPort;
    } catch {
      SerialPortCtor = null;
    }

    if (SerialPortCtor) {
      try {
        return await new Promise<SerialTransport>((resolve, reject) => {
          // Disable hardware/software flow control and hupcl to prevent Windows SetCommState error 31
          const port = new SerialPortCtor({
            path: comPort,
            baudRate,
            dataBits: 8,
            parity: 'none',
            stopBits: 1,
            rtscts: false,
            xon: false,
            xoff: false,
            xany: false,
            hupcl: false,
            autoOpen: false,
          });

          port.open((err) => {
            if (err) {
              reject(err);
              return;
            }
            resolve(new SerialTransport(port));
          });
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // On Windows, retry via built-in .NET System.IO.Ports.SerialPort if SetCommState fails
        if (process.platform === 'win32' && (msg.includes('SetCommState') || msg.includes('error code 31'))) {
          try {
            return await WindowsDotNetSerialTransport.open(comPort, baudRate);
          } catch {
            // Fall through with clear French diagnostic message
          }
        }
        throw new TransportError(formatSerialOpenError(comPort, msg));
      }
    }

    if (process.platform === 'win32') {
      try {
        return await WindowsDotNetSerialTransport.open(comPort, baudRate);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new TransportError(formatSerialOpenError(comPort, msg));
      }
    }

    throw new TransportError(
      "Le module série (serialport) n'est pas disponible sur cet environnement. Relancez INSTALLER.bat.",
    );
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
