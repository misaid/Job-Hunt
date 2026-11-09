import { MIN_NODE, assertSupportedNode } from '../runtime/node-version.js';
import type { CliIo } from './io.js';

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

export async function runDoctor(io: CliIo): Promise<{ checks: DoctorCheck[] }> {
  return { checks: [checkNode(io), await checkPdflatex(io), await checkService(io)] };
}

/** `jobhunt doctor`: one line per check, exit 0 unless a required check fails. */
export async function doctorCommand(_args: string[], io: CliIo): Promise<number> {
  const { checks } = await runDoctor(io);
  for (const check of checks) {
    const prefix = check.ok ? 'ok  ' : check.required ? 'FAIL' : 'warn';
    io.out(`${prefix} ${check.name}: ${check.detail}`);
  }
  return checks.some((c) => c.required && !c.ok) ? 1 : 0;
}
