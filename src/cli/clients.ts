import { loadConfig } from '../config.js';
import { runClientsCli } from '../http/clients-cli.js';
import type { CliIo } from './io.js';

/** `jobhunt clients list|rotate <name>|revoke <name>`: the same token management as `npm run clients`, from the installed bin. */
export async function clientsCommand(args: string[], io: CliIo): Promise<number> {
  const result = runClientsCli(loadConfig(io.env).dataDir, args);
  for (const line of result.lines) (result.code === 0 ? io.out : io.err)(line);
  return result.code;
}
