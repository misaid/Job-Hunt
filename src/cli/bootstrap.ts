import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliIo } from './io.js';
import { findPackageRoot } from './service.js';
import { TOKEN_PATTERN, errorText, tail, writeFileAtomic } from '../util.js';

interface Step {
  doing: string;
  /** What to print when it is skipped; undefined means the step always runs. */
  skipped?: string;
  unlessExists?: string;
  cmd: string;
  args: string[];
}

const STEPS: Step[] = [
  { doing: 'installing dependencies…', skipped: 'dependencies skipped (already present)', unlessExists: 'node_modules', cmd: 'npm', args: ['ci'] },
  { doing: 'building…', skipped: 'build skipped (already present)', unlessExists: path.join('dist', 'serve.js'), cmd: 'npm', args: ['run', 'build'] },
];

const EXTENSION_ID_PATTERN = /^[a-p]{32}$/;

function parseExtensionId(args: string[]): string | undefined {
  let found: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg.startsWith('--extension-id=')) found = arg.slice('--extension-id='.length);
    else if (arg === '--extension-id') { found = args[i + 1]; i += 1; }
  }
  return found;
}

function writePrivateFile(file: string, contents: string): void {
  writeFileAtomic(file, contents, 0o600);
  fs.chmodSync(file, 0o600);
}

export function nativeHostManifestPath(platform: string, home: string): string {
  if (platform === 'darwin') return `${home}/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.jobhunt.bridge.json`;
  return `${home}/.config/google-chrome/NativeMessagingHosts/com.jobhunt.bridge.json`;
}

/** Installs dependencies and builds, each in `pluginRoot`. Returns the exit code. */
export async function runBootstrap(io: CliIo, pluginRoot: string, args: string[] = []): Promise<number> {
  // Native-host registration is an explicit opt-in; bare bootstrap only installs and builds.
  const extensionFlag = args.some((arg, index) => arg === '--extension-id' || arg.startsWith('--extension-id=') || args[index - 1] === '--extension-id');
  const extensionId = parseExtensionId(args);
  const installExtension = extensionFlag || extensionId !== undefined;
  if (installExtension && (extensionId === undefined || !EXTENSION_ID_PATTERN.test(extensionId))) {
    io.err('bootstrap: pass --extension-id <id> with the 32-character a-p ID from chrome://extensions');
    return 1;
  }
  let token: string | undefined;
  if (installExtension) {
    token = io.env.JOBHUNT_BRIDGE_TOKEN;
    if (token === undefined || !TOKEN_PATTERN.test(token)) {
      io.err('bootstrap: set JOBHUNT_BRIDGE_TOKEN to a registered 48-hex MCP client token (see `jobhunt clients list`) before installing the bridge');
      return 1;
    }
  }
  for (const step of STEPS) {
    if (step.unlessExists !== undefined && fs.existsSync(path.join(pluginRoot, step.unlessExists))) {
      io.out(`bootstrap: ${step.skipped}`);
      continue;
    }
    io.out(`bootstrap: ${step.doing}`);
    const shown = `${step.cmd} ${step.args.join(' ')}`;
    let result: { code: number; stdout: string; stderr: string };
    try {
      result = await io.run(step.cmd, step.args, { cwd: pluginRoot });
    } catch (err) {
      io.err(`bootstrap: could not run \`${shown}\`: ${errorText(err)}`);
      return 1;
    }
    if (result.code !== 0) {
      io.err(`bootstrap: \`${shown}\` failed (exit ${result.code})`);
      const why = tail(result.stderr.trim() !== '' ? result.stderr : result.stdout);
      if (why !== '') for (const line of why.split('\n')) io.err(line);
      return 1;
    }
  }
  if (installExtension && extensionId !== undefined && token !== undefined) {
    const manifestPath = nativeHostManifestPath(io.platform, io.home);
    const tokenPath = manifestPath.replace(/\.json$/, '.token');
    const bridgeScript = path.join(pluginRoot, 'bin', 'jobhunt-bridge.mjs');
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    writePrivateFile(tokenPath, token);
    writePrivateFile(manifestPath, JSON.stringify({
      name: 'com.jobhunt.bridge',
      description: 'jobhunt CDP bridge',
      path: bridgeScript,
      type: 'stdio',
      allowed_origins: [`chrome-extension://${extensionId}/`],
    }, null, 2));
    io.out(`bootstrap: native host installed at ${manifestPath}`);
    io.out(`bootstrap: load the unpacked extension at ${path.join(pluginRoot, 'extension')}`);
  }
  io.out('bootstrap: done');
  return 0;
}

export interface BootstrapCommandDeps {
  /** The package (plugin) root. Defaults to the nearest package.json above this module. */
  packageRoot?: string;
}

function rootOf(deps: BootstrapCommandDeps): string {
  return deps.packageRoot ?? findPackageRoot(fileURLToPath(import.meta.url));
}

function createBootstrapCommand(deps: BootstrapCommandDeps = {}): (args: string[], io: CliIo) => Promise<number> {
  return (args, io) => runBootstrap(io, rootOf(deps), args);
}

export const bootstrapCommand = createBootstrapCommand();
