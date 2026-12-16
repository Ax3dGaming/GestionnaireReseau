import type { ChassisLayout, ConnectionMethod, DeviceKind } from '@gr/shared';

export interface DeviceTransport {
  readonly kind: 'telnet' | 'ssh' | 'serial' | 'sim';
  readonly newline: string;
  send(text: string): Promise<void>;
  read(timeoutMs?: number): Promise<string>;
  close(): Promise<void>;
}

export interface SecretVault {
  protect(plain: string): string;
  unprotect(stored: string): string;
}

export interface StoredDevice {
  readonly id: string;
  readonly name: string;
  readonly type: DeviceKind;
  readonly chassisLayout: ChassisLayout;
  readonly method: ConnectionMethod;
  readonly host: string;
  readonly port: number;
  readonly comPort: string;
  readonly baud: number;
  readonly username: string;
  readonly passwordEnc: string;
  readonly enablePasswordEnc: string;
  readonly sshLegacyAlgorithms: boolean;
  readonly positionOrder: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DecryptedDevice extends StoredDevice {
  readonly password: string;
  readonly enablePassword: string;
}

export interface StoredSettings {
  readonly demoMode: boolean;
  readonly autoSave: boolean;
  readonly autoBackup: boolean;
  readonly lanAccessEnabled: boolean;
  readonly lanPasswordHash: string;
  readonly updatedAt: string;
}

export interface StoredBackup {
  readonly id: number;
  readonly deviceId: string;
  readonly deviceName: string;
  readonly filename: string;
  readonly filePath: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly isAuto: boolean;
  readonly isDemo: boolean;
  readonly createdAt: string;
}
