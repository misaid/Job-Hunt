import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Settings } from './types.js';

export const DEFAULT_SETTINGS: Settings = {
  invitesPerDay: 10,
  invitesPerWeek: 40,
  messagesPerDay: 25,
  minDelayMs: 3000,
  maxDelayMs: 9000,
  noteMaxChars: 300,
  messageMaxChars: 1900,
  quietHoursEnabled: false,
  quietHoursStartHour: 22,
  quietHoursEndHour: 7,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  followUpAfterDays: 7,
  maxInvitesPerCampaignPerDay: 0,
  maxMessagesPerCampaignPerDay: 0,
  dailyGoalApplied: 5,
  dailyGoalInvites: 15,
  dailyGoalMessages: 5,
};

export const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;
const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
/** How long an interactive browser request queues behind the running one before BROWSER_BUSY. */
export const DEFAULT_BROWSER_WAIT_MS = 180_000;

export interface Config {
  dataDir: string;
  dbPath: string;
  artifactsDir: string;
  profileDir: string;
  loginTimeoutMs: number;
  /** Env JOBHUNT_BROWSER_WAIT_MS. An env var, not a dashboard setting: the mutex is built before the store is read. */
  browserWaitMs: number;
  serve: { port: number; allowedHosts: string[]; allowedTailscaleLogins: string[] };
  /**
   * Env JOBHUNT_DIR, default ~/.jobhunt. The job-search data folder (resume variants, preferences,
   * humanized.json). Distinct from `dataDir`, which holds the MCP's own state.
   */
  jobhuntDir: string;
  /** Env JOBHUNT_REQUIRE_HUMANIZER; `0` (or `false`) turns the humanizer gate off. On by default. */
  requireHumanizer: boolean;
}

export const DEFAULT_SERVE_PORT = 8788;

function csv(value: string | undefined): string[] {
  return (value ?? '').split(',').map((s) => s.trim()).filter((s) => s.length > 0);
}

function servePort(value: string | undefined): number {
  const raw = value?.trim();
  if (!raw) return DEFAULT_SERVE_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`JOBHUNT_HTTP_PORT must be a port number between 0 and 65535, got "${raw}".`);
  return port;
}

function browserWaitMs(value: string | undefined): number {
  const raw = value?.trim();
  if (!raw) return DEFAULT_BROWSER_WAIT_MS;
  const ms = Number(raw);
  if (!Number.isInteger(ms) || ms <= 0) throw new Error(`JOBHUNT_BROWSER_WAIT_MS must be a positive number of milliseconds, got "${raw}".`);
  return ms;
}

function requireHumanizer(value: string | undefined): boolean {
  const raw = value?.trim().toLowerCase();
  if (!raw || raw === '1' || raw === 'true') return true;
  if (raw === '0' || raw === 'false') return false;
  throw new Error(`JOBHUNT_REQUIRE_HUMANIZER must be 0 or 1, got "${value?.trim()}".`);
}

export function adoptLegacyEnv(env: NodeJS.ProcessEnv | Record<string, string>): void {
  const legacy = 'LINKEDIN_MCP_';
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith(legacy)) env[`JOBHUNT_${key.slice(legacy.length)}`] ??= value as string;
  }
}

adoptLegacyEnv(process.env);

function defaultDataDir(): string {
  const share = path.join(os.homedir(), '.local', 'share');
  const current = path.join(share, 'job-hunt');
  const legacy = path.join(share, 'linkedin-mcp');
  return !fs.existsSync(current) && fs.existsSync(legacy) ? legacy : current;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const override = env.JOBHUNT_DATA_DIR?.trim();
  const dataDir = override && override.length > 0
    ? override
    : defaultDataDir();
  return {
    dataDir,
    dbPath: path.join(dataDir, 'state.db'),
    artifactsDir: path.join(dataDir, 'screenshots'),
    profileDir: path.join(dataDir, 'profile'),
    loginTimeoutMs: DEFAULT_LOGIN_TIMEOUT_MS,
    browserWaitMs: browserWaitMs(env.JOBHUNT_BROWSER_WAIT_MS),
    serve: {
      port: servePort(env.JOBHUNT_HTTP_PORT),
      allowedHosts: csv(env.JOBHUNT_ALLOWED_HOSTS),
      allowedTailscaleLogins: csv(env.JOBHUNT_TAILSCALE_LOGINS),
    },
    jobhuntDir: env.JOBHUNT_DIR?.trim() || path.join(os.homedir(), '.jobhunt'),
    requireHumanizer: requireHumanizer(env.JOBHUNT_REQUIRE_HUMANIZER),
  };
}
