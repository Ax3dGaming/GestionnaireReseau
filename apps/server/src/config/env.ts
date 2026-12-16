import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// apps/server/src/config -> workspace root is 4 levels up
const WORKSPACE_ROOT = path.resolve(__dirname, '..', '..', '..', '..');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('production'),
  GR_HOST: z.string().trim().min(1).default('127.0.0.1'),
  GR_PORT: z.coerce.number().int().min(0).max(65535).default(8765),
  GR_DATA_DIR: z.string().trim().min(1).default('./donnees'),
  GR_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  GR_OPEN_BROWSER: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((v) => v === true || v === 'true' || v === '1')
    .default(false),
  GR_SESSION_IDLE_SECONDS: z.coerce.number().int().min(10).max(3600).default(90),
  GR_COMMAND_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(25000),
  GR_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
  GR_BACKUP_RETENTION_COUNT: z.coerce.number().int().min(5).max(1000).default(100),
  GR_BACKUP_CHECK_INTERVAL_MS: z.coerce.number().int().min(5000).max(86400000).default(1800000),
  GR_RATE_LIMIT_MAX: z.coerce.number().int().min(20).max(5000).default(240),
  GR_AUTH_SESSION_TTL_SECONDS: z.coerce.number().int().min(300).max(2592000).default(86400),
  GR_USE_DPAPI: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((v) => v === true || v === 'true' || v === '1')
    .optional(),
});

export interface AppConfig {
  readonly nodeEnv: 'development' | 'test' | 'staging' | 'production';
  readonly host: string;
  readonly port: number;
  readonly workspaceRoot: string;
  readonly dataDir: string;
  readonly backupDir: string;
  readonly dbPath: string;
  readonly logPath: string;
  readonly webDistDir: string;
  readonly logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  readonly openBrowser: boolean;
  readonly sessionIdleSeconds: number;
  readonly commandTimeoutMs: number;
  readonly connectTimeoutMs: number;
  readonly backupRetentionCount: number;
  readonly backupCheckIntervalMs: number;
  readonly rateLimitMax: number;
  readonly authSessionTtlSeconds: number;
  readonly useDpapi: boolean;
}

export function loadConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  dotenv.config({ path: path.join(WORKSPACE_ROOT, '.env'), quiet: true });
  const merged = { ...process.env, ...overrides };
  const parsed = EnvSchema.parse(merged);

  const dataDir = path.isAbsolute(parsed.GR_DATA_DIR)
    ? parsed.GR_DATA_DIR
    : path.resolve(WORKSPACE_ROOT, parsed.GR_DATA_DIR);

  const useDpapi =
    parsed.GR_USE_DPAPI !== undefined
      ? parsed.GR_USE_DPAPI
      : process.platform === 'win32' && parsed.NODE_ENV !== 'test';

  return {
    nodeEnv: parsed.NODE_ENV,
    host: parsed.GR_HOST,
    port: parsed.GR_PORT,
    workspaceRoot: WORKSPACE_ROOT,
    dataDir,
    backupDir: path.join(dataDir, 'sauvegardes'),
    dbPath: parsed.NODE_ENV === 'test' && overrides.GR_DB_PATH
      ? overrides.GR_DB_PATH
      : path.join(dataDir, 'gestionnaire.db'),
    logPath: path.join(dataDir, 'application.log'),
    webDistDir: path.join(WORKSPACE_ROOT, 'apps', 'web', 'dist'),
    logLevel: parsed.NODE_ENV === 'test' ? 'silent' : parsed.GR_LOG_LEVEL,
    openBrowser: parsed.GR_OPEN_BROWSER,
    sessionIdleSeconds: parsed.GR_SESSION_IDLE_SECONDS,
    commandTimeoutMs: parsed.GR_COMMAND_TIMEOUT_MS,
    connectTimeoutMs: parsed.GR_CONNECT_TIMEOUT_MS,
    backupRetentionCount: parsed.GR_BACKUP_RETENTION_COUNT,
    backupCheckIntervalMs: parsed.GR_BACKUP_CHECK_INTERVAL_MS,
    rateLimitMax: parsed.GR_RATE_LIMIT_MAX,
    authSessionTtlSeconds: parsed.GR_AUTH_SESSION_TTL_SECONDS,
    useDpapi,
  };
}
