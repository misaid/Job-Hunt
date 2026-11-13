import { MIN_NODE, assertSupportedNode } from '../runtime/node-version.js';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.js';
import type { CliIo } from './io.js';
import { parseMcpList, probeMcpPort } from './register.js';

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
  /** A failing required check makes `jobhunt doctor` exit 1; a failing optional check is a warning. */
  required: boolean;
}

/** Runs a command and reports whether it exited 0. A missing command or a rejected run counts as a failure. */
async function succeeds(io: CliIo, cmd: string, args: string[]): Promise<{ ok: boolean; stdout: string }> {
  try {
    const result = await io.run(cmd, args);
    return { ok: result.code === 0, stdout: result.stdout };
  } catch {
    return { ok: false, stdout: '' };
  }
}

function checkNode(io: CliIo): DoctorCheck {
  const need = `>=${MIN_NODE.major}.${MIN_NODE.minor}`;
  try {
    assertSupportedNode(io.nodeVersion);
    return { name: 'Node', ok: true, required: true, detail: `${io.nodeVersion} (needs ${need})` };
  } catch {
    return { name: 'Node', ok: false, required: true, detail: `${io.nodeVersion} found, needs ${need}` };
  }
}

async function checkPdflatex(io: CliIo): Promise<DoctorCheck> {
  const found = await succeeds(io, 'which', ['pdflatex']);
  return {
    name: 'pdflatex',
    ok: found.ok,
    required: false,
    detail: found.ok ? 'found' : 'not found; install TeX Live or MacTeX to compile resume PDFs',
  };
}

async function checkService(io: CliIo): Promise<DoctorCheck> {
  const name = 'Service';
  let installed = false;
  if (io.platform === 'linux') {
    installed = (await succeeds(io, 'systemctl', ['--user', 'is-enabled', 'jobhunt.service'])).ok;
  } else if (io.platform === 'darwin') {
    const listed = await succeeds(io, 'launchctl', ['list']);
    installed = listed.ok && listed.stdout.includes('jobhunt');
  } else {
    return { name, ok: false, required: false, detail: `not supported on ${io.platform}` };
  }
  return {
    name,
    ok: installed,
    required: false,
    detail: installed ? 'jobhunt service installed' : 'not installed; run `jobhunt service install`',
  };
}

/** Seams for the checks that touch the network or the disk, so tests never do. */
export interface DoctorDeps {
  /** Whether our MCP server answers on the port (an unauthenticated probe; no browser is involved). */
  probe?: (port: number) => Promise<boolean>;
  /** The age in ms of a file, or null when it does not exist. */
  fileAgeMs?: (file: string) => number | null;
  /** The Chromium binary Playwright would launch, or null when none is installed. */
  chromiumPath?: () => Promise<string | null>;
}

function defaultFileAgeMs(file: string): number | null {
  try {
    return Date.now() - fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

async function defaultChromiumPath(): Promise<string | null> {
  try {
    const { chromium } = await import('playwright');
    const exe = chromium.executablePath();
    return fs.existsSync(exe) ? exe : null;
  } catch {
    return null;
  }
}

async function checkRunning(io: CliIo): Promise<DoctorCheck> {
  const name = 'Service running';
  if (io.platform === 'linux') {
    const active = await succeeds(io, 'systemctl', ['--user', 'is-active', 'jobhunt.service']);
    return { name, ok: active.ok, required: false, detail: active.ok ? 'running' : 'not running; run `jobhunt service start`' };
  }
  if (io.platform === 'darwin') {
    const listed = await succeeds(io, 'launchctl', ['list']);
    const line = listed.stdout.split('\n').find((l) => l.includes('jobhunt'));
    const running = line !== undefined && !/^\s*-\s/.test(line);
    return { name, ok: running, required: false, detail: running ? 'running' : 'not running; run `jobhunt service start`' };
  }
  return { name, ok: false, required: false, detail: `not supported on ${io.platform}` };
}

function days(ms: number): string {
  const d = Math.floor(ms / 86_400_000);
  return d <= 0 ? 'today' : `${d} day${d === 1 ? '' : 's'} ago`;
}

export async function runDoctor(io: CliIo, deps: DoctorDeps = {}): Promise<{ checks: DoctorCheck[] }> {
  const checks = [checkNode(io), await checkPdflatex(io), await checkService(io)];
  // The remaining checks never launch a browser. A bad LINKEDIN_MCP_* value must not hide the checks above.
  let config: ReturnType<typeof loadConfig> | null = null;
  try { config = loadConfig(io.env); } catch (err) {
    checks.push({ name: 'Config', ok: false, required: false, detail: err instanceof Error ? err.message : String(err) });
  }
  checks.push(await checkRunning(io));
  if (config === null) return { checks };

  const port = config.serve.port;
  const reachable = await (deps.probe ?? probeMcpPort)(port);
  checks.push({
    name: 'MCP endpoint', ok: reachable, required: false,
    detail: reachable ? `answering on 127.0.0.1:${port}/mcp` : `nothing answering on 127.0.0.1:${port}/mcp; start the service with \`jobhunt service start\``,
  });

  const cookiesAge = (deps.fileAgeMs ?? defaultFileAgeMs)(path.join(config.profileDir, 'Default', 'Cookies'));
  checks.push(cookiesAge === null
    ? { name: 'Session', ok: false, required: false, detail: 'no saved browser profile; run `jobhunt service stop`, `jobhunt login`, `jobhunt service start`' }
    : { name: 'Session', ok: true, required: false, detail: `browser profile found, cookies last written ${days(cookiesAge)}; call auth_status to confirm LinkedIn still accepts it` });

  const chromium = await (deps.chromiumPath ?? defaultChromiumPath)();
  checks.push({
    name: 'Chromium', ok: chromium !== null, required: false,
    detail: chromium !== null ? 'installed' : 'not installed; run `jobhunt bootstrap` (or `npx playwright install chromium`)',
  });

  let listing: string | null = null;
  try {
    const listed = await io.run('claude', ['mcp', 'list']);
    if (listed.code === 0) listing = listed.stdout;
  } catch { /* claude is not on PATH */ }
  checks.push(listing === null
    ? { name: 'MCP registration', ok: false, required: false, detail: 'could not run `claude mcp list` (is Claude Code on PATH?); run `jobhunt register` once it is' }
    : parseMcpList(listing, port)
      ? { name: 'MCP registration', ok: true, required: false, detail: `Claude Code has jobhunt on 127.0.0.1:${port}` }
      : { name: 'MCP registration', ok: false, required: false, detail: 'jobhunt is not registered with Claude Code; run `jobhunt register`' });
  return { checks };
}

/** `jobhunt doctor`: one line per check, exit 0 unless a required check fails. */
export function createDoctorCommand(deps: DoctorDeps = {}): (args: string[], io: CliIo) => Promise<number> {
  return async (_args, io) => {
    const { checks } = await runDoctor(io, deps);
    return report(checks, io);
  };
}

export const doctorCommand = createDoctorCommand();

function report(checks: DoctorCheck[], io: CliIo): number {
  for (const check of checks) {
    const prefix = check.ok ? 'ok  ' : check.required ? 'FAIL' : 'warn';
    io.out(`${prefix} ${check.name}: ${check.detail}`);
  }
  return checks.some((c) => c.required && !c.ok) ? 1 : 0;
}
