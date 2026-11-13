import { describe, expect, it } from 'vitest';
import { createDoctorCommand, runDoctor, type DoctorDeps } from '../../src/cli/doctor.js';
import { fakeIo } from './helpers.js';

const OK = { code: 0, stdout: '', stderr: '' };
const MISSING = { code: 1, stdout: '', stderr: '' };

function check(result: Awaited<ReturnType<typeof runDoctor>>, name: RegExp) {
  const found = result.checks.find((c) => name.test(c.name));
  if (!found) throw new Error(`no check matching ${name}`);
  return found;
}

describe('runDoctor', () => {
  it('passes the node check on 22.13 and above', async () => {
    for (const v of ['22.13.0', '22.14.1', '24.0.0']) {
      const r = await runDoctor(fakeIo({ nodeVersion: v, run: () => OK }));
      expect(check(r, /node/i).ok).toBe(true);
    }
  });

  it('fails the node check below 22.13 and reports the version', async () => {
    for (const v of ['22.12.9', '20.11.0', 'garbage']) {
      const r = await runDoctor(fakeIo({ nodeVersion: v, run: () => OK }));
      const c = check(r, /node/i);
      expect(c.ok).toBe(false);
      expect(c.detail).toContain(v);
    }
  });

  it('checks pdflatex through which', async () => {
    const io = fakeIo({ run: () => OK });
    const r = await runDoctor(io);
    expect(io.calls).toContainEqual({ cmd: 'which', args: ['pdflatex'] });
    expect(check(r, /pdflatex/i).ok).toBe(true);
  });

  it('reports pdflatex missing when which exits non-zero', async () => {
    const r = await runDoctor(fakeIo({ run: (cmd) => (cmd === 'which' ? MISSING : OK) }));
    expect(check(r, /pdflatex/i).ok).toBe(false);
  });

  it('checks the systemd user unit on linux', async () => {
    const io = fakeIo({ platform: 'linux', run: () => OK });
    const r = await runDoctor(io);
    expect(io.calls).toContainEqual({ cmd: 'systemctl', args: ['--user', 'is-enabled', 'jobhunt.service'] });
    expect(check(r, /service/i).ok).toBe(true);
  });

  it('reports the service as not installed when systemctl fails', async () => {
    const r = await runDoctor(fakeIo({ platform: 'linux', run: (cmd) => (cmd === 'systemctl' ? MISSING : OK) }));
    expect(check(r, /service/i).ok).toBe(false);
  });

  it('looks for jobhunt in launchctl list on darwin', async () => {
    const found = await runDoctor(fakeIo({
      platform: 'darwin',
      run: (cmd) => (cmd === 'launchctl' ? { code: 0, stdout: '-\t0\tdev.jobhunt.service\n', stderr: '' } : OK),
    }));
    expect(check(found, /service/i).ok).toBe(true);
    const absent = await runDoctor(fakeIo({
      platform: 'darwin',
      run: (cmd) => (cmd === 'launchctl' ? { code: 0, stdout: '-\t0\tcom.other.thing\n', stderr: '' } : OK),
    }));
    expect(check(absent, /service/i).ok).toBe(false);
  });

  it('reports the service as not installed on an unsupported platform without running anything', async () => {
    const io = fakeIo({ platform: 'win32', run: () => OK });
    const r = await runDoctor(io);
    expect(check(r, /service/i).ok).toBe(false);
    expect(io.calls.some((c) => c.cmd === 'systemctl' || c.cmd === 'launchctl')).toBe(false);
  });

  it('never throws when commands reject', async () => {
    const io = fakeIo({ run: async () => { throw new Error('spawn ENOENT'); } });
    const r = await runDoctor(io);
    expect(check(r, /node/i).ok).toBe(true);
    expect(check(r, /pdflatex/i).ok).toBe(false);
    expect(check(r, /service/i).ok).toBe(false);
  });

  it('marks only the node check as required', async () => {
    const r = await runDoctor(fakeIo({ run: () => MISSING }));
    expect(r.checks.filter((c) => c.required).map((c) => c.name)).toEqual([check(r, /node/i).name]);
  });
});

const NONE: DoctorDeps = { probe: async () => false, fileAgeMs: () => null, chromiumPath: async () => null };
const ALL: DoctorDeps = { probe: async () => true, fileAgeMs: () => 3 * 86_400_000, chromiumPath: async () => '/fake/chrome' };
const LISTING = 'jobhunt: http://127.0.0.1:8788/mcp (HTTP) - Connected\n';

describe('runDoctor, no-browser health checks', () => {
  it('passes every check when the service runs, answers, has a profile, Chromium and a registration', async () => {
    const r = await runDoctor(fakeIo({ run: (cmd) => (cmd === 'claude' ? { code: 0, stdout: LISTING, stderr: '' } : OK) }), ALL);
    for (const name of [/service running/i, /mcp endpoint/i, /session/i, /chromium/i, /registration/i]) expect(check(r, name).ok, String(name)).toBe(true);
    expect(check(r, /session/i).detail).toContain('3 days ago');
  });

  it('warns with a next step for each missing piece, and none of them is required', async () => {
    const io = fakeIo({ run: (cmd) => (cmd === 'claude' ? { code: 0, stdout: 'other: http://127.0.0.1:9999/mcp\n', stderr: '' } : MISSING) });
    const r = await runDoctor(io, NONE);
    expect(check(r, /service running/i)).toMatchObject({ ok: false, required: false });
    expect(check(r, /mcp endpoint/i)).toMatchObject({ ok: false, required: false });
    expect(check(r, /session/i).detail).toContain('jobhunt login');
    expect(check(r, /chromium/i).detail).toContain('bootstrap');
    expect(check(r, /registration/i).detail).toContain('jobhunt register');
    expect(r.checks.filter((c) => c.required)).toHaveLength(1);
  });

  it('reports a missing claude command as a warning, not a crash', async () => {
    const r = await runDoctor(fakeIo({ run: async (cmd) => { if (cmd === 'claude') throw new Error('spawn ENOENT'); return OK; } }), ALL);
    expect(check(r, /registration/i).ok).toBe(false);
  });

  it('checks the running state through systemctl is-active and never starts a browser', async () => {
    const io = fakeIo({ platform: 'linux', run: () => OK });
    await runDoctor(io, ALL);
    expect(io.calls).toContainEqual({ cmd: 'systemctl', args: ['--user', 'is-active', 'jobhunt.service'] });
    expect(io.calls.some((c) => /chrom|playwright/i.test(c.cmd))).toBe(false);
  });
});

describe('jobhunt doctor output', () => {
  it('prints one line per check and exits 0 with only warnings', async () => {
    const io = fakeIo({ run: () => MISSING });
    expect(await createDoctorCommand(NONE)([], io)).toBe(0);
    expect(io.outLines).toHaveLength(8);
    expect(io.outLines[0]).toMatch(/^ok\s+Node/);
    expect(io.outLines[1]).toMatch(/^warn\s+pdflatex/);
    expect(io.outLines[2]).toMatch(/^warn\s+/);
  });

  it('exits 1 and prints FAIL when node is too old', async () => {
    const io = fakeIo({ nodeVersion: '20.0.0', run: () => OK });
    expect(await createDoctorCommand(NONE)([], io)).toBe(1);
    expect(io.outLines[0]).toMatch(/^FAIL\s+Node/);
  });
});
