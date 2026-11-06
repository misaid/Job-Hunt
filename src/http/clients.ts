import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../errors.js';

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

function corrupt(dataDir: string, why: string): AppError {
  const file = clientsPath(dataDir);
  return new AppError(
    'INVALID_INPUT',
    `Client token file ${file} is unreadable or corrupt (${why}).`,
    `Inspect or move ${file} aside, then retry. Nothing was changed.`,
  );
}

/**
 * Read the stored entries. Only a missing file means "fresh install". Any other
 * failure throws and the file is left alone: re-issuing here would rotate every
 * token and undo revocations. Absent keys are `undefined`; revoked are `null`.
 */
function readStored(dataDir: string): Partial<Record<ClientName, string | null>> {
  let raw: string;
  try {
    raw = fs.readFileSync(clientsPath(dataDir), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw corrupt(dataDir, (err as Error).message);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw corrupt(dataDir, (err as Error).message);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw corrupt(dataDir, 'not a JSON object');
  }
  const out: Partial<Record<ClientName, string | null>> = {};
  for (const name of CLIENT_NAMES) {
    const value = (parsed as Record<string, unknown>)[name];
    if (value === undefined) continue;
    if (value === null) out[name] = null;
    else if (typeof value === 'string' && TOKEN_PATTERN.test(value)) out[name] = value;
    else throw corrupt(dataDir, `malformed entry for "${name}"`);
  }
  return out;
}

function write(dataDir: string, tokens: ClientTokens): void {
  const file = clientsPath(dataDir);
  // chmod only a directory we created; never loosen or tighten an existing one.
  const created = fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (created) fs.chmodSync(dataDir, 0o700);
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
  let stored: Partial<Record<ClientName, string | null>>;
  try {
    stored = readStored(dataDir);
  } catch {
    return null; // fail closed on a corrupt file
  }
  const given = Buffer.from(presented);
  let found: ClientName | null = null;
  for (const name of CLIENT_NAMES) {
    const value = stored[name];
    if (typeof value !== 'string') continue;
    // No early exit: compare every name so timing does not reveal which one matched.
    if (crypto.timingSafeEqual(Buffer.from(value), given)) found = name;
  }
  return found;
}
