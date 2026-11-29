import { clientsCommand } from './clients.js';
import { openCommand } from './dashboard-url.js';
import { doctorCommand } from './doctor.js';
import { bootstrapCommand, loginCommand } from './bootstrap.js';
import { hookCommand } from './hook.js';
import { humanizeCommand } from './humanize.js';
import { importProficientlyCommand } from './import-proficiently.js';
import { registerCommand } from './register.js';
import { serviceCommand } from './service.js';
import type { CliIo } from './io.js';

export type CommandHandler = (args: string[], io: CliIo) => Promise<number>;

/**
 * Subcommand table. Later tasks register their handlers here (service, open, bootstrap, login,
 * register, humanize, hook, import-proficiently). Names without a handler print usage and exit 2.
 */
export const commands: Record<string, CommandHandler> = {
  doctor: doctorCommand,
  clients: clientsCommand,
  service: serviceCommand,
  open: openCommand,
  bootstrap: bootstrapCommand,
  login: loginCommand,
  register: registerCommand,
  humanize: humanizeCommand,
  hook: hookCommand,
  'import-proficiently': importProficientlyCommand,
};

const USAGE = [
  'Usage: jobhunt <command> [args]',
  '',
  'Commands:',
  '  service              install, start, stop, restart, uninstall, status or logs for the background service',
  '  open                 open the dashboard in a browser',
  '  doctor               check Node, pdflatex, the background service, the MCP endpoint, session, Chromium and registration',
  '  clients              list, rotate or revoke the per-client MCP tokens (claude, codex, muse) and show the token path',
  '  bootstrap            install dependencies, build, fetch the browser; add --extension-id <id> and JOBHUNT_BRIDGE_TOKEN to install the Chrome native host',
  '  login                sign in to LinkedIn in a visible browser',
  '  register             add jobhunt to Claude Code as an MCP server',
  '  humanize             record or check the humanizer pass on a message',
  '  hook                 Claude Code hook entry point',
  '  import-proficiently  import data from ~/.proficiently',
];

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const [name, ...args] = argv;
  if (name === '--help' || name === '-h' || name === 'help') {
    for (const line of USAGE) io.out(line);
    return 0;
  }
  const handler = name !== undefined && Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (!handler) {
    if (name !== undefined) io.err(`Unknown or unavailable command: ${name}`);
    for (const line of USAGE) io.err(line);
    return 2;
  }
  try {
    return await handler(args, io);
  } catch (err) {
    io.err(`jobhunt: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}
