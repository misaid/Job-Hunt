import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { resolveDashboardPort } from '../dashboard/port.js';
import type { CliIo } from './io.js';
import {
  parseLaunchdEnv,
  parseSystemdEnv,
  renderLaunchdPlist,
  renderSystemdUnit,
  servicePaths,
  type ServiceSpec,
} from './service-units.js';

type ServicePlatform = 'linux' | 'darwin';

const UNSUPPORTED =
  'the always-on service supports Linux (systemd) and macOS (launchd); on Windows use WSL.';
const REINSTALL_HINT = 'run `jobhunt service install` again';
const LOG_TAIL_BYTES = 1024 * 1024;
const DRIFT_DETAIL = `the installed unit's program path or environment differs from the current settings; ${REINSTALL_HINT}`;

/**
 * The environment variables copied from the shell that runs `jobhunt service install` into the unit.
 * LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN is deliberately absent: forwarded, it would rotate the token on every restart.
 */
export const SERVICE_ENV_ALLOWLIST = [
  'PATH',
  'LINKEDIN_MCP_DATA_DIR',
  'LINKEDIN_MCP_DASHBOARD_PORT',
  'LINKEDIN_MCP_HTTP_PORT',
  'LINKEDIN_MCP_BROWSER_WAIT_MS',
  'LINKEDIN_MCP_ALLOWED_HOSTS',
  'LINKEDIN_MCP_TAILSCALE_LOGINS',
  'JOBHUNT_DIR',
  'JOBHUNT_REQUIRE_HUMANIZER',
] as const;

export interface ServiceStatus {
  installed: boolean;
  running: boolean;
  pathMatches: boolean;
  detail: string;
}

export interface ServiceManagerOptions {
  platform: ServicePlatform;
  home: string;
  io: CliIo;
  spec: ServiceSpec;
  /** Whether the service entry file exists. Injectable so tests do not depend on the repo build state. */
  entryExists?: (entry: string) => boolean;
}

type RunResult = { code: number; stdout: string; stderr: string };

export class ServiceManager {
  private readonly platform: ServicePlatform;
  private readonly io: CliIo;
  private readonly spec: ServiceSpec;
  private readonly unitPath: string;
  private readonly label: string;
  private readonly entryExists: (entry: string) => boolean;

  constructor(opts: ServiceManagerOptions) {
    if (opts.platform !== 'linux' && opts.platform !== 'darwin') throw new Error(UNSUPPORTED);
    this.platform = opts.platform;
    this.io = opts.io;
    this.spec = opts.spec;
    this.entryExists = opts.entryExists ?? ((entry) => fs.existsSync(entry));
    ({ unitPath: this.unitPath, label: this.label } = servicePaths(opts.platform, opts.home));
  }

  async install(opts: { resetEnv?: boolean } = {}): Promise<void> {
    // Refuse before touching anything: a unit that points at a missing file crash-loops while install reports success.
    if (!this.entryExists(this.spec.entry)) throw new Error('dist/serve.js not found; run `npm run build` first');
    const previous = this.readUnit();
    // Settings the unit already carries (for example a Tailscale host) survive a reinstall from a shell that does not
    // set them; a value set in this shell wins. `--reset-env` forgets them on purpose.
    const kept = opts.resetEnv || previous === null ? {} : this.keptEnv(previous);
    const env = { ...kept, ...this.spec.env };
    // The spec was validated against this shell only. Check the merged result too, so a kept value that has
    // since become invalid fails here and not as a crash loop after install.
    let dataDir: string;
    try {
      dataDir = loadConfig({ ...this.io.env, ...env }).dataDir;
      resolveDashboardPort({ ...this.io.env, ...env });
    } catch (err) {
      if (Object.keys(kept).length === 0) throw err;
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(
        `A setting kept from the existing unit is no longer valid (${reason}). Fix the unit, or run \`jobhunt service install --reset-env\` to forget the kept settings.`,
      );
    }
    // A kept data folder moves the log with it, so the log the unit writes is the one `service logs` reads.
    const logPath = 'LINKEDIN_MCP_DATA_DIR' in kept ? path.join(dataDir, 'logs', 'service.log') : this.spec.logPath;
    const spec: ServiceSpec = { ...this.spec, env, logPath };
    const next = this.render(spec);
    fs.mkdirSync(path.dirname(this.unitPath), { recursive: true });
    fs.mkdirSync(path.dirname(spec.logPath), { recursive: true });
    fs.writeFileSync(this.unitPath, next);

    if (this.platform === 'linux') {
      await this.must('systemctl', ['--user', 'daemon-reload']);
      await this.must('systemctl', ['--user', 'enable', '--now', 'jobhunt']);
      // `enable --now` leaves an already-running service on its old code; pick up a changed unit.
      if (previous !== null && previous !== next) await this.must('systemctl', ['--user', 'restart', 'jobhunt']);
      await this.noteLinger();
    } else {
      const uid = await this.uid();
      await this.attempt('launchctl', ['bootout', `gui/${uid}/${this.label}`]);
      await this.must('launchctl', ['bootstrap', `gui/${uid}`, this.unitPath]);
    }
    this.io.out(`Installed ${this.unitPath}`);
    const names = Object.keys(kept);
    if (names.length > 0) {
      this.io.out(
        `Kept from the existing unit (not set in this shell): ${names.sort().join(', ')}. Run \`jobhunt service install --reset-env\` to forget them.`,
      );
    }
  }

  async start(): Promise<void> {
    this.requireInstalled();
    if (this.platform === 'linux') {
      await this.must('systemctl', ['--user', 'start', 'jobhunt']);
      return;
    }
    const uid = await this.uid();
    const loaded = await this.attempt('launchctl', ['bootstrap', `gui/${uid}`, this.unitPath]);
    // bootstrap fails when the job is already loaded; kickstart then starts it if it is not running.
    if (!loaded) await this.must('launchctl', ['kickstart', `gui/${uid}/${this.label}`]);
  }

  async stop(): Promise<void> {
    this.requireInstalled();
    if (this.platform === 'linux') {
      await this.must('systemctl', ['--user', 'stop', 'jobhunt']);
      return;
    }
    // KeepAlive restarts a killed job, so unloading it is the way to stop it.
    await this.attempt('launchctl', ['bootout', `gui/${await this.uid()}/${this.label}`]);
  }

  async restart(): Promise<void> {
    this.requireInstalled();
    if (this.platform === 'linux') {
      await this.must('systemctl', ['--user', 'restart', 'jobhunt']);
      return;
    }
    const uid = await this.uid();
    await this.attempt('launchctl', ['bootout', `gui/${uid}/${this.label}`]);
    await this.must('launchctl', ['bootstrap', `gui/${uid}`, this.unitPath]);
  }

  /** Removes the unit only. The data directory and its logs are the user's and stay. */
  async uninstall(): Promise<void> {
    if (!fs.existsSync(this.unitPath)) {
      this.io.out('The jobhunt service is not installed.');
      return;
    }
    if (this.platform === 'linux') {
      await this.attempt('systemctl', ['--user', 'disable', '--now', 'jobhunt']);
      fs.rmSync(this.unitPath, { force: true });
      await this.attempt('systemctl', ['--user', 'daemon-reload']);
    } else {
      await this.attempt('launchctl', ['bootout', `gui/${await this.uid()}/${this.label}`]);
      fs.rmSync(this.unitPath, { force: true });
    }
    this.io.out(`Removed ${this.unitPath}. Your data and logs were left in place.`);
  }

  async status(): Promise<ServiceStatus> {
    const installedUnit = this.readUnit();
    if (installedUnit === null) {
      return { installed: false, running: false, pathMatches: false, detail: 'not installed; run `jobhunt service install`' };
    }
    const running = await this.isRunning();
    const fresh = this.render(this.spec);
    // The field keeps its name; it is false when the program path differs, or when this shell sets one of the
    // forwarded variables to something the unit does not have. A setting only the unit carries is not drift,
    // and PATH is never compared: it depends on the shell `status` runs from.
    const pathMatches = this.entrySection(installedUnit) === this.entrySection(fresh) && this.envAgrees(installedUnit);
    const parts = [running ? 'running' : 'not running'];
    if (!pathMatches) parts.push(DRIFT_DETAIL);
    return { installed: true, running, pathMatches, detail: parts.join('; ') };
  }

  /** The last `lines` lines of the service log, or '' when no log exists yet. */
  async logs(lines: number): Promise<string> {
    let text: string;
    try {
      text = readTail(this.effectiveLogPath(), LOG_TAIL_BYTES);
    } catch {
      return '';
    }
    const all = text.split('\n');
    if (all[all.length - 1] === '') all.pop();
    return all.slice(Math.max(0, all.length - lines)).join('\n');
  }

  get unitFile(): string {
    return this.unitPath;
  }

  /** The log the installed service writes: it follows the unit's own data folder when this shell does not set one. */
  private effectiveLogPath(): string {
    const unit = this.readUnit();
    const dataDir = unit === null || 'LINKEDIN_MCP_DATA_DIR' in this.spec.env ? undefined : this.installedEnv(unit).LINKEDIN_MCP_DATA_DIR;
    return dataDir === undefined ? this.spec.logPath : path.join(dataDir, 'logs', 'service.log');
  }

  private render(spec: ServiceSpec): string {
    return this.platform === 'linux' ? renderSystemdUnit(spec) : renderLaunchdPlist(spec);
  }

  private installedEnv(unit: string): Record<string, string> {
    return this.platform === 'linux' ? parseSystemdEnv(unit) : parseLaunchdEnv(unit);
  }

  /** Allowlisted values the installed unit has that this shell does not set. PATH is always taken from the shell. */
  private keptEnv(unit: string): Record<string, string> {
    const kept: Record<string, string> = {};
    for (const [key, value] of Object.entries(this.installedEnv(unit))) {
      if (key === 'PATH' || key in this.spec.env) continue;
      if ((SERVICE_ENV_ALLOWLIST as readonly string[]).includes(key)) kept[key] = value;
    }
    return kept;
  }

  /** True when every forwarded variable this shell sets (other than PATH) has the same value in the installed unit. */
  private envAgrees(unit: string): boolean {
    const installed = this.installedEnv(unit);
    return Object.entries(this.spec.env).every(([key, value]) => key === 'PATH' || installed[key] === value);
  }

  /** The part of a unit that names the program to run: ExecStart (systemd) or ProgramArguments (launchd). */
  private entrySection(unit: string): string {
    if (this.platform === 'linux') return unit.split('\n').find((l) => l.startsWith('ExecStart=')) ?? '';
    const start = unit.indexOf('<key>ProgramArguments</key>');
    if (start < 0) return '';
    const end = unit.indexOf('</array>', start);
    return end < 0 ? '' : unit.slice(start, end);
  }

  private readUnit(): string | null {
    try {
      return fs.readFileSync(this.unitPath, 'utf8');
    } catch {
      return null;
    }
  }

  private requireInstalled(): void {
    if (!fs.existsSync(this.unitPath)) throw new Error('the jobhunt service is not installed; run `jobhunt service install`.');
  }

  private async isRunning(): Promise<boolean> {
    if (this.platform === 'linux') {
      return (await this.exec('systemctl', ['--user', 'is-active', 'jobhunt']))?.code === 0;
    }
    const listed = await this.exec('launchctl', ['list', this.label]);
    return listed !== null && listed.code === 0 && /"PID"\s*=\s*\d+/.test(listed.stdout);
  }

  private async noteLinger(): Promise<void> {
    const user = this.io.env.USER?.trim() || this.io.env.LOGNAME?.trim();
    let lingering = false;
    if (user) {
      const result = await this.exec('loginctl', ['show-user', user, '--property=Linger']);
      lingering = result !== null && result.code === 0 && /^Linger=yes\s*$/m.test(result.stdout);
    }
    if (!lingering) {
      this.io.out(`Note: without lingering, the service stops when you log out. Run \`loginctl enable-linger ${user ?? '$USER'}\` to keep it running.`);
    }
  }

  private async uid(): Promise<string> {
    const result = await this.must('id', ['-u']);
    return result.stdout.trim();
  }

  /** Runs a command; null when it could not be started at all. */
  private async exec(cmd: string, args: string[]): Promise<RunResult | null> {
    try {
      return await this.io.run(cmd, args);
    } catch {
      return null;
    }
  }

  /** Runs a command and reports whether it exited 0, ignoring failure. */
  private async attempt(cmd: string, args: string[]): Promise<boolean> {
    return (await this.exec(cmd, args))?.code === 0;
  }

  /** Runs a command and throws a readable error when it cannot start or exits non-zero. */
  private async must(cmd: string, args: string[]): Promise<RunResult> {
    let result: RunResult;
    try {
      result = await this.io.run(cmd, args);
    } catch (err) {
      throw new Error(`could not run ${cmd}: ${err instanceof Error ? err.message : String(err)}. Is it installed and on PATH?`);
    }
    if (result.code !== 0) {
      const why = (result.stderr || result.stdout).trim();
      throw new Error(`\`${cmd} ${args.join(' ')}\` failed (exit ${result.code})${why ? `: ${why}` : ''}`);
    }
    return result;
  }
}

function readTail(file: string, maxBytes: number): string {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    const length = Math.min(size, maxBytes);
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, size - length);
    let text = buf.toString('utf8');
    // A tail that starts mid-file begins with a partial line; drop it.
    if (size > length) text = text.slice(text.indexOf('\n') + 1);
    return text;
  } finally {
    fs.closeSync(fd);
  }
}

/** The nearest directory at or above `fromFile` that holds a package.json. Works from both src/cli and dist/cli. */
export function findPackageRoot(fromFile: string): string {
  let dir = path.dirname(fromFile);
  for (;;) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`could not find the jobhunt package root above ${fromFile}`);
    dir = parent;
  }
}

/**
 * The spec for the real service. The entry is always <packageRoot>/dist/serve.js (the compiled service),
 * even when the CLI itself runs from src/ under tsx; `install` refuses when that file has not been built.
 */
export function buildServiceSpec(
  io: CliIo,
  nodePath: string = process.execPath,
  moduleFile: string = fileURLToPath(import.meta.url),
): ServiceSpec {
  const root = findPackageRoot(moduleFile);
  const env: Record<string, string> = {};
  for (const key of SERVICE_ENV_ALLOWLIST) {
    const value = io.env[key];
    if (value !== undefined && value !== '') env[key] = value;
  }
  // Validate what the service will read, so a bad value fails here and not as a crash loop after install.
  const config = loadConfig(io.env);
  resolveDashboardPort(io.env);
  return {
    nodePath,
    entry: path.join(root, 'dist', 'serve.js'),
    workingDir: root,
    env,
    logPath: path.join(config.dataDir, 'logs', 'service.log'),
  };
}

const SERVICE_USAGE = 'Usage: jobhunt service install [--reset-env]|start|stop|restart|status|uninstall|logs [-n lines]';

function parseLines(args: string[]): number {
  const flag = args.findIndex((a) => a === '-n' || a === '--lines');
  if (flag < 0) return 100;
  const raw = args[flag + 1] ?? '';
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`-n needs a positive number of lines, got "${raw}".`);
  return n;
}

export interface ServiceCommandDeps {
  entryExists?: (entry: string) => boolean;
}

export function createServiceCommand(deps: ServiceCommandDeps = {}): (args: string[], io: CliIo) => Promise<number> {
  return (args, io) => runServiceCommand(args, io, deps);
}

export const serviceCommand = createServiceCommand();

async function runServiceCommand(args: string[], io: CliIo, deps: ServiceCommandDeps): Promise<number> {
  const [sub, ...rest] = args;
  const known = ['install', 'start', 'stop', 'restart', 'status', 'uninstall', 'logs'];
  if (sub === undefined || !known.includes(sub)) {
    io.err(SERVICE_USAGE);
    return 2;
  }
  if (io.platform !== 'linux' && io.platform !== 'darwin') throw new Error(UNSUPPORTED);
  const manager = new ServiceManager({ platform: io.platform, home: io.home, io, spec: buildServiceSpec(io), ...(deps.entryExists ? { entryExists: deps.entryExists } : {}) });
  switch (sub) {
    case 'install': {
      const unknown = rest.filter((a) => a !== '--reset-env');
      if (unknown.length > 0) {
        io.err(`Unknown option for install: ${unknown.join(' ')}\n${SERVICE_USAGE}`);
        return 2;
      }
      await manager.install({ resetEnv: rest.includes('--reset-env') });
      return 0;
    }
    case 'start': await manager.start(); io.out('Started.'); return 0;
    case 'stop': await manager.stop(); io.out('Stopped.'); return 0;
    case 'restart': await manager.restart(); io.out('Restarted.'); return 0;
    case 'uninstall': await manager.uninstall(); return 0;
    case 'logs': {
      const text = await manager.logs(parseLines(rest));
      if (text === '') io.out('No log output yet.');
      else for (const line of text.split('\n')) io.out(line);
      return 0;
    }
    default: {
      const status = await manager.status();
      io.out(`installed: ${status.installed ? 'yes' : 'no'}`);
      io.out(`running: ${status.running ? 'yes' : 'no'}`);
      io.out(`unit: ${manager.unitFile}`);
      io.out(`path matches: ${status.pathMatches ? 'yes' : 'no'}`);
      io.out(status.detail);
      return status.installed && status.running ? 0 : 1;
    }
  }
}
