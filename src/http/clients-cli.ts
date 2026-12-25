import { pathToFileURL } from 'node:url';
import { loadConfig } from '../config.js';
import { CLIENT_NAMES, clientsPath, loadOrCreateClientTokens, revokeClient, rotateClientToken, type ClientName } from './clients.js';
import { errorText } from '../util.js';

export interface CliResult { code: number; lines: string[] }

const USAGE = 'Usage: jobhunt clients list | rotate <claude|codex|muse> | revoke <claude|codex|muse>  (or: npm run clients -- ...)';

/**
 * Manage per-client bearer tokens. `list` never prints a token value. `rotate` prints
 * the new token once; the running server re-reads clients.json, so no restart is needed.
 */
export function runClientsCli(dataDir: string, args: string[]): CliResult {
  const [cmd, name] = args;
  const file = clientsPath(dataDir);
  if (cmd === 'list' && args.length === 1) {
    const tokens = loadOrCreateClientTokens(dataDir);
    return {
      code: 0,
      lines: [`Client tokens file: ${file}`, ...CLIENT_NAMES.map((n) => `${n.padEnd(8)}${tokens[n] === null ? 'revoked' : 'active'}`)],
    };
  }
  if ((cmd === 'rotate' || cmd === 'revoke') && args.length === 2 && (CLIENT_NAMES as readonly string[]).includes(name ?? '')) {
    const client = name as ClientName;
    if (cmd === 'rotate') {
      const token = rotateClientToken(dataDir, client);
      return {
        code: 0,
        lines: [`Client tokens file: ${file}`, `New token for ${client} (shown once, store it now):`, token, `The old ${client} token stops working immediately.`],
      };
    }
    revokeClient(dataDir, client);
    return { code: 0, lines: [`Client tokens file: ${file}`, `${client} is revoked. Run "jobhunt clients rotate ${client}" to issue a new token.`] };
  }
  return { code: 2, lines: [USAGE] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = runClientsCli(loadConfig().dataDir, process.argv.slice(2));
    for (const line of result.lines) (result.code === 0 ? console.log : console.error)(line);
    process.exit(result.code);
  } catch (err) {
    console.error(errorText(err));
    process.exit(1);
  }
}
