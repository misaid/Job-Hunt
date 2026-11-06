import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Per-client bearer tokens for the central MCP HTTP server. Each client gets
 * its own secret so one can be rotated or revoked without touching the others.
 * Stored in clients.json (0600 in a 0700 dir). A revoked name is stored as
 * null and stays revoked until rotateClientToken issues a new token.
 */
export type ClientName = 'claude' | 'codex' | 'muse';
export const CLIENT_NAMES: readonly ClientName[] = ['claude', 'codex', 'muse'];

/** null means revoked. */
export type ClientTokens = Record<ClientName, string | null>;

const TOKEN_BYTES = 24;
const TOKEN_PATTERN = /^[a-f0-9]{48}$/;

export function clientsPath(dataDir: string): string {
  return path.join(dataDir, 'clients.json');
}

function newToken(): string {
  return crypto.randomBytes(TOKEN_BYTES).toString('hex');
}

/** Read the stored entries. Missing or malformed entries are `undefined`; revoked are `null`. */
function readStored(dataDir: string): Partial<Record<ClientName, string | null>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(clientsPath(dataDir), 'utf8'));
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null) return {};
  const out: Partial<Record<ClientName, string | null>> = {};
  for (const name of CLIENT_NAMES) {
    const value = (parsed as Record<string, unknown>)[name];
    if (value === null) out[name] = null;
    else if (typeof value === 'string' && TOKEN_PATTERN.test(value)) out[name] = value;
  }
  return out;
}

function write(dataDir: string, tokens: ClientTokens): void {
  const file = clientsPath(dataDir);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  // Write beside the file and rename, so a crash never leaves a half-written credential.
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function loadOrCreateClientTokens(dataDir: string): ClientTokens {
  const stored = readStored(dataDir);
  const tokens = {} as ClientTokens;
  let changed = false;
  for (const name of CLIENT_NAMES) {
    const value = stored[name];
    if (value === undefined) {
      tokens[name] = newToken();
      changed = true;
    } else {
      tokens[name] = value;
    }
  }
  if (changed) write(dataDir, tokens);
  return tokens;
}

export function rotateClientToken(dataDir: string, name: ClientName): string {
  const tokens = loadOrCreateClientTokens(dataDir);
  const token = newToken();
  tokens[name] = token;
  write(dataDir, tokens);
  return token;
}

export function revokeClient(dataDir: string, name: ClientName): void {
  const tokens = loadOrCreateClientTokens(dataDir);
  tokens[name] = null;
  write(dataDir, tokens);
}

/** Constant-time match against every non-revoked token; re-reads the file each call. */
export function identifyClient(dataDir: string, presented: string): ClientName | null {
  if (!TOKEN_PATTERN.test(presented)) return null;
  const stored = readStored(dataDir);
  const given = Buffer.from(presented);
  let found: ClientName | null = null;
  for (const name of CLIENT_NAMES) {
    const value = stored[name];
    if (typeof value !== 'string') continue;
    if (crypto.timingSafeEqual(Buffer.from(value), given)) found = name;
  }
  return found;
}
