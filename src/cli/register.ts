import { DEFAULT_SERVE_PORT, loadConfig } from '../config.js';
import { clientsPath, loadOrCreateClientTokens } from '../http/clients.js';
import type { CliIo } from './io.js';

const SERVER_NAME = 'jobhunt';
/** Names this server has been registered under, newest first. */
const KNOWN_NAMES = ['jobhunt', 'linkedin-outreach'];
const PROBE_TIMEOUT_MS = 1500;

export interface RegisterOptions {
  dataDir: string;
  /** MCP HTTP port. Defaults to the serve port (8788). */
  port?: number;
}

export interface RegisterResult {
  /** True when this call ran `claude mcp add` successfully. */
  added: boolean;
  /**
   * True when something already serves the MCP port or Claude Code already has an entry for it.
   * Setup must not install a second service in that case.
   */
  reusedExisting: boolean;
  /** True when Claude Code ends up with a working entry (added now, or already there). */
  registered: boolean;
}

export interface RegisterDeps {
  /** Whether our MCP server answers on the port. Injectable so tests never touch the network. */
  probe?: (port: number) => Promise<boolean>;
}

/**
 * Probes the MCP endpoint without credentials. Our server answers an unauthenticated POST to /mcp with
 * 401 and a `www-authenticate: Bearer realm="..."` challenge; anything else (or no answer) is not ours.
 */
export async function probeMcpPort(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return res.status === 401 && /realm="(linkedin-outreach|jobhunt)"/.test(res.headers.get('www-authenticate') ?? '');
  } catch {
    return false;
  }
}

/**
 * Whether `claude mcp list` output has a jobhunt or linkedin-outreach entry that points at the local port.
 * The format differs between Claude Code versions ("name: url (HTTP) - status", "name - url"), so this only
 * needs the server name at the start of a line and a loopback URL with that exact port somewhere on it.
 */
export function parseMcpList(text: string, port: number): boolean {
  const name = new RegExp(`^\\W*(${KNOWN_NAMES.map((n) => n.replace(/[-.]/g, '\\$&')).join('|')})\\s*[:\\-–—]`);
  const local = new RegExp(`(?:127\\.0\\.0\\.1|localhost|\\[::1\\]|0\\.0\\.0\\.0):${port}(?!\\d)`);
  return text.split('\n').some((line) => name.test(line) && local.test(line));
}

function mask(text: string, token: string): string {
  return text.split(token).join('****');
}

function tail(text: string, lines = 20): string {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}

export async function registerWithClaudeCode(
  io: CliIo,
  opts: RegisterOptions,
  deps: RegisterDeps = {},
): Promise<RegisterResult> {
  const port = opts.port ?? DEFAULT_SERVE_PORT;
  const url = `http://127.0.0.1:${port}/mcp`;
  const portAnswers = await (deps.probe ?? probeMcpPort)(port);

  // `claude mcp list` doubles as the "is claude installed" check: run rejects when it is not on PATH.
  let claudeMissing = false;
  let listing = '';
  try {
    const listed = await io.run('claude', ['mcp', 'list']);
    if (listed.code === 0) listing = listed.stdout;
  } catch {
    claudeMissing = true;
  }

  if (!claudeMissing && parseMcpList(listing, port)) {
    io.out(`Claude Code already has a jobhunt entry for ${url}; nothing to add.`);
    return { added: false, reusedExisting: true, registered: true };
  }

  const token = loadOrCreateClientTokens(opts.dataDir).claude;
  if (token === null) {
    throw new Error(`the claude client token is revoked. Run \`npm run clients -- rotate claude\`, then \`jobhunt register\` again.`);
  }
  if (portAnswers) io.out(`A jobhunt server is already answering on port ${port}; not installing another.`);

  const shown = `claude mcp add --transport http --scope user ${SERVER_NAME} ${url} --header "Authorization: Bearer ****"`;
  if (claudeMissing) {
    io.err('The `claude` command was not found on PATH, so jobhunt could not be added to Claude Code.');
    io.err('Install Claude Code, then run:');
    io.err(`  ${shown}`);
    io.err(`Replace **** with the "claude" token in ${clientsPath(opts.dataDir)}, or run \`jobhunt register\` again.`);
    return { added: false, reusedExisting: portAnswers, registered: false };
  }

  const result = await io.run('claude', [
    'mcp', 'add', '--transport', 'http', '--scope', 'user', SERVER_NAME, url,
    '--header', `Authorization: Bearer ${token}`,
  ]);
  if (result.code !== 0) {
    io.err(`\`claude mcp add\` failed (exit ${result.code}):`);
    io.err(mask(tail(result.stderr || result.stdout), token));
    io.err(`To add it by hand: ${shown} (token is in ${clientsPath(opts.dataDir)})`);
    return { added: false, reusedExisting: portAnswers, registered: false };
  }
  io.out(`Added ${SERVER_NAME} to Claude Code (user scope) at ${url} with Authorization: Bearer ****. The token is stored in ${clientsPath(opts.dataDir)}.`);
  return { added: true, reusedExisting: portAnswers, registered: true };
}

export function createRegisterCommand(deps: RegisterDeps = {}): (args: string[], io: CliIo) => Promise<number> {
  return async (_args, io) => {
    const config = loadConfig(io.env);
    const result = await registerWithClaudeCode(io, { dataDir: config.dataDir, port: config.serve.port }, deps);
    return result.registered ? 0 : 1;
  };
}

export const registerCommand = createRegisterCommand();
