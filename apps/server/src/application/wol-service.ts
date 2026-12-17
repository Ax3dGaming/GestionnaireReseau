import dgram from 'node:dgram';
import os from 'node:os';
import { ValidationError } from '@gr/shared';
import { normalizeMac } from '../infrastructure/cisco/cisco-parsers.js';

export interface WolSendResult {
  readonly mac: string;
  readonly targets: string[];
  readonly demoMode: boolean;
  readonly message: string;
}

export function buildMagicPacket(normalizedMac: string): Buffer {
  const bytes = normalizedMac.split(':').map((hex) => parseInt(hex, 16));
  if (bytes.length !== 6 || bytes.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) {
    throw new ValidationError('Adresse MAC invalide pour Wake-on-LAN.');
  }
  const packet = Buffer.alloc(6 + 16 * 6);
  packet.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i += 1) {
    for (let j = 0; j < 6; j += 1) {
      packet[6 + i * 6 + j] = bytes[j]!;
    }
  }
  return packet;
}

function collectBroadcastTargets(optionalIp?: string): string[] {
  const targets = new Set<string>(['255.255.255.255']);

  if (optionalIp && /^\d+\.\d+\.\d+\.\d+$/.test(optionalIp)) {
    const parts = optionalIp.split('.');
    targets.add(`${parts[0]}.${parts[1]}.${parts[2]}.255`);
  }

  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal && entry.netmask) {
        const ipParts = entry.address.split('.').map(Number);
        const maskParts = entry.netmask.split('.').map(Number);
        if (ipParts.length === 4 && maskParts.length === 4) {
          const bcast = ipParts.map((octet, idx) => (octet | (~maskParts[idx]! & 255)) & 255);
          targets.add(bcast.join('.'));
        }
      }
    }
  }

  return Array.from(targets);
}

export async function sendWakeOnLan(
  rawMac: string,
  optionalIp?: string,
  demoMode = false,
): Promise<WolSendResult> {
  const mac = normalizeMac(rawMac);
  if (!mac) {
    throw new ValidationError('Adresse MAC invalide pour Wake-on-LAN.');
  }
  const packet = buildMagicPacket(mac);
  const targets = collectBroadcastTargets(optionalIp);

  if (demoMode) {
    return {
      mac,
      targets,
      demoMode: true,
      message: `(mode démo) Paquet magique Wake-on-LAN simulé envoyé à ${mac.toUpperCase()}.`,
    };
  }

  const socket = dgram.createSocket('udp4');
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(() => {
        socket.setBroadcast(true);
        resolve();
      });
    });

    for (const target of targets) {
      await new Promise<void>((resolve) => {
        socket.send(packet, 0, packet.length, 9, target, () => resolve());
      });
    }
  } finally {
    try {
      socket.close();
    } catch {
      // ignore
    }
  }

  return {
    mac,
    targets,
    demoMode: false,
    message: `Paquet magique Wake-on-LAN envoyé à ${mac.toUpperCase()} (${targets.join(', ')}). Note : le WoL traverse uniquement un autre VLAN si le broadcast dirigé est autorisé.`,
  };
}
