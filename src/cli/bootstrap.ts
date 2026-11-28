import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliIo } from './io.js';
import { findPackageRoot } from './service.js';

interface Step {
  /** What to print while it runs. */
  doing: string;
  /** What to print when it is skipped; undefined means the step always runs. */
  skipped?: string;
  /** Skip the step when this path under the plugin root exists. */
  unlessExists?: string;
  cmd: string;
  args: string[];
}

const STEPS: Step[] = [
  { doing: 'installing dependencies…', skipped: 'dependencies skipped (already present)', unlessExists: 'node_modules', cmd: 'npm', args: ['ci'] },
  { doing: 'building…', skipped: 'build skipped (already present)', unlessExists: path.join('dist', 'serve.js'), cmd: 'npm', args: ['run', 'build'] },
  // Idempotent: playwright does nothing when the browser is already installed.
  { doing: 'installing the Chromium browser…', cmd: 'npx', args: ['playwright', 'install', 'chromium'] },
];

function tail(text: string, lines = 20): string {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}

/** Chrome's user-level native messaging host manifest for the jobhunt bridge. */
export function nativeHostManifestPath(platform: string, home: string): string {
  if (platform === 'darwin') return `${home}/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.jobhunt.bridge.json`;
  return `${home}/.config/google-chrome/NativeMessagingHosts/com.jobhunt.bridge.json`;
}

/** Installs dependencies, builds and fetches the browser, each in `pluginRoot`. Returns the exit code. */
export async function runBootstrap(io: CliIo, pluginRoot: string): Promise<number> {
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
      io.err(`bootstrap: could not run \`${shown}\`: ${err instanceof Error ? err.message : String(err)}`);
      return 1;
    }
    if (result.code !== 0) {
      io.err(`bootstrap: \`${shown}\` failed (exit ${result.code})`);
      const why = tail(result.stderr.trim() !== '' ? result.stderr : result.stdout);
      if (why !== '') for (const line of why.split('\n')) io.err(line);
      return 1;
    }
  }
  const token = io.env.JOBHUNT_BRIDGE_TOKEN;
  if (!token) {
    io.err('bootstrap: set JOBHUNT_BRIDGE_TOKEN to the registered MCP client token before installing the bridge');
    return 1;
  }
  const manifestPath = nativeHostManifestPath(io.platform, io.home);
  const bridgeScript = path.join(pluginRoot, 'bin', 'jobhunt-bridge.mjs');
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify({
    name: 'com.jobhunt.bridge',
    description: 'jobhunt CDP bridge',
    path: bridgeScript,
    type: 'stdio',
    allowed_origins: ['chrome-extension://*/*'],
    arguments: [token],
  }, null, 2));
  io.out(`bootstrap: native host installed at ${manifestPath}`);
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

export function createBootstrapCommand(deps: BootstrapCommandDeps = {}): (args: string[], io: CliIo) => Promise<number> {
  return (_args, io) => runBootstrap(io, rootOf(deps));
}

export const bootstrapCommand = createBootstrapCommand();

/**
 * `jobhunt login`: the headed LinkedIn sign-in. From a source checkout (src/login.ts present, no build) it
 * runs `tsx` (what `npm run login` does); otherwise the compiled dist/login.js. The terminal is inherited so the
 * script's prompts and the browser it opens behave as they do under `npm run login`.
 */
export function createLoginCommand(deps: BootstrapCommandDeps = {}): (args: string[], io: CliIo) => Promise<number> {
  return async (_args, io) => {
    const root = rootOf(deps);
    const built = fs.existsSync(path.join(root, 'dist', 'login.js'));
    const source = fs.existsSync(path.join(root, 'src', 'login.ts'));
    if (!built && !source) {
      io.err('Could not find dist/login.js or src/login.ts. Run `jobhunt bootstrap` first.');
      return 1;
    }
    const [cmd, args] = built ? ['node', ['dist/login.js']] as const : ['npx', ['tsx', 'src/login.ts']] as const;
    const result = await io.run(cmd, [...args], { cwd: root, inherit: true });
    return result.code;
  };
}

export const loginCommand = createLoginCommand();
