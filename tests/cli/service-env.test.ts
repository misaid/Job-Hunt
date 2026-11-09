import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/main.js';
import { ServiceManager } from '../../src/cli/service.js';
import {
  parseLaunchdEnv,
  parseSystemdEnv,
  renderLaunchdPlist,
  renderSystemdUnit,
  servicePaths,
  type ServiceSpec,
} from '../../src/cli/service-units.js';
import { fakeIo, type FakeIo } from './helpers.js';

let home: string;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-svcenv-')); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

function makeSpec(env: Record<string, string>): ServiceSpec {
  return {
    nodePath: '/usr/bin/node',
    entry: '/opt/jobhunt/dist/serve.js',
    workingDir: '/opt/jobhunt',
    env,
    logPath: path.join(home, 'data', 'logs', 'service.log'),
  };
}

const TRICKY: Record<string, string> = {
  A_SPACE: 'two words',
  B_QUOTES: 'say "hi" and \'bye\'',
  C_SLASHES: 'C:\\temp\\dir',
  D_PERCENT: '100%done %h',
  E_EQUALS: 'a=b=c',
  F_MARKUP: '<a href="x">&amp;</a>',
  G_EMPTYISH: ' ',
  H_ENTITIES: '&amp;lt;&amp;gt;&amp;amp;lt;',
  I_TRAILING_BACKSLASH: 'ends\\',
  J_BACKSLASH_N: 'C:\\new\\\\n',
  K_PERCENTS: '%%%',
};

describe('unit environment parsers', () => {
  it('systemd: parse is the inverse of render, including awkward characters', () => {
    expect(parseSystemdEnv(renderSystemdUnit(makeSpec(TRICKY)))).toEqual(TRICKY);
  });

  it('launchd: parse is the inverse of render, including awkward characters', () => {
    expect(parseLaunchdEnv(renderLaunchdPlist(makeSpec(TRICKY)))).toEqual(TRICKY);
  });

  it('both return an empty object when there is no environment', () => {
    expect(parseSystemdEnv(renderSystemdUnit(makeSpec({})))).toEqual({});
    expect(parseLaunchdEnv(renderLaunchdPlist(makeSpec({})))).toEqual({});
  });

  it('systemd: newlines in a value survive the round trip', () => {
    const env = { MULTI: 'line one\nline two' };
    expect(parseSystemdEnv(renderSystemdUnit(makeSpec(env)))).toEqual(env);
  });

  it('ignore text that is not a unit', () => {
    expect(parseSystemdEnv('garbage')).toEqual({});
    expect(parseLaunchdEnv('garbage')).toEqual({});
  });
});

const ok = { code: 0, stdout: '', stderr: '' };
function linuxIo(): FakeIo {
  return fakeIo({ home, env: { USER: 'ada' }, run: () => ok });
}
function macIo(): FakeIo {
  return fakeIo({ home, platform: 'darwin', run: (cmd) => (cmd === 'id' ? { code: 0, stdout: '501\n', stderr: '' } : ok) });
}
const linux = (io: FakeIo, env: Record<string, string>) => new ServiceManager({ platform: 'linux', home, io, spec: makeSpec(env), entryExists: () => true });
const mac = (io: FakeIo, env: Record<string, string>) => new ServiceManager({ platform: 'darwin', home, io, spec: makeSpec(env), entryExists: () => true });

const unitText = (platform: 'linux' | 'darwin') => fs.readFileSync(servicePaths(platform, home).unitPath, 'utf8');
const unitEnv = (platform: 'linux' | 'darwin') => (platform === 'linux' ? parseSystemdEnv(unitText('linux')) : parseLaunchdEnv(unitText('darwin')));

describe.each([
  ['linux', linux, linuxIo],
  ['darwin', mac, macIo],
] as const)('service environment on %s', (platform, make, makeIo) => {
  const FIRST = { PATH: '/usr/bin', LINKEDIN_MCP_ALLOWED_HOSTS: 'box.example.ts.net', JOBHUNT_DIR: '/data/jh' };

  it('install keeps allowlisted values the unit already has when this shell does not set them', async () => {
    const io = makeIo();
    await make(io, FIRST).install();
    // A later install from a plain shell: only PATH is set.
    await make(io, { PATH: '/usr/local/bin:/usr/bin' }).install();
    expect(unitEnv(platform)).toEqual({
      PATH: '/usr/local/bin:/usr/bin',
      LINKEDIN_MCP_ALLOWED_HOSTS: 'box.example.ts.net',
      JOBHUNT_DIR: '/data/jh',
    });
  });

  it('install lets a value set in this shell win over the one in the unit', async () => {
    const io = makeIo();
    await make(io, FIRST).install();
    await make(io, { PATH: '/usr/bin', JOBHUNT_DIR: '/elsewhere' }).install();
    expect(unitEnv(platform)).toMatchObject({ JOBHUNT_DIR: '/elsewhere', LINKEDIN_MCP_ALLOWED_HOSTS: 'box.example.ts.net' });
  });

  it('install drops keys that are not on the allowlist, even if a hand-edited unit has them', async () => {
    const io = makeIo();
    await make(io, FIRST).install();
    const file = servicePaths(platform, home).unitPath;
    const text = fs.readFileSync(file, 'utf8');
    const edited =
      platform === 'linux'
        ? text.replace('Restart=on-failure', 'Environment="LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN=1"\nRestart=on-failure')
        : text.replace('<key>JOBHUNT_DIR</key>', '<key>LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN</key>\n    <string>1</string>\n    <key>JOBHUNT_DIR</key>');
    fs.writeFileSync(file, edited);
    expect(unitEnv(platform)).toHaveProperty('LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN');
    await make(io, { PATH: '/usr/bin' }).install();
    expect(unitEnv(platform)).not.toHaveProperty('LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN');
    expect(unitEnv(platform)).toHaveProperty('LINKEDIN_MCP_ALLOWED_HOSTS');
  });

  it('install with resetEnv forgets values the unit had', async () => {
    const io = makeIo();
    await make(io, FIRST).install();
    await make(io, { PATH: '/usr/bin' }).install({ resetEnv: true });
    expect(unitEnv(platform)).toEqual({ PATH: '/usr/bin' });
  });

  it('install tells the user which kept values it carried over', async () => {
    const io = makeIo();
    await make(io, FIRST).install();
    const second = makeIo();
    await make(second, { PATH: '/usr/bin' }).install();
    const out = second.outLines.join('\n');
    expect(out).toContain('LINKEDIN_MCP_ALLOWED_HOSTS');
    expect(out).toContain('JOBHUNT_DIR');
    expect(out).toContain('--reset-env');
    // Values are echoed by name only.
    expect(out).not.toContain('box.example.ts.net');
  });

  it('status: a setting that only the unit has is not drift', async () => {
    const io = makeIo();
    await make(io, FIRST).install();
    const status = await make(io, { PATH: '/some/other/path' }).status();
    expect(status.pathMatches).toBe(true);
  });

  it('status: a setting this shell sets differently from the unit is drift', async () => {
    const io = makeIo();
    await make(io, FIRST).install();
    const status = await make(io, { PATH: '/usr/bin', JOBHUNT_DIR: '/changed' }).status();
    expect(status.pathMatches).toBe(false);
    expect(status.detail).toContain('run `jobhunt service install` again');
  });

  it('status: a setting this shell sets that the unit lacks is drift', async () => {
    const io = makeIo();
    await make(io, { PATH: '/usr/bin' }).install();
    const status = await make(io, { PATH: '/usr/bin', LINKEDIN_MCP_HTTP_PORT: '9000' }).status();
    expect(status.pathMatches).toBe(false);
  });

  it('install follows a kept LINKEDIN_MCP_DATA_DIR for the log path, so logs and service agree', async () => {
    const io = makeIo();
    const keptDir = path.join(home, 'kept-data');
    await make(io, { PATH: '/usr/bin', LINKEDIN_MCP_DATA_DIR: keptDir }).install();
    // Reinstall from a plain shell whose own spec points at a different log folder.
    await make(io, { PATH: '/usr/bin' }).install();
    const expected = path.join(keptDir, 'logs', 'service.log');
    expect(unitText(platform)).toContain(expected);
    expect(fs.existsSync(path.dirname(expected))).toBe(true);
  });

  it('logs reads the log the installed service writes, even from a shell without the data folder', async () => {
    const io = makeIo();
    const keptDir = path.join(home, 'kept-data');
    await make(io, { PATH: '/usr/bin', LINKEDIN_MCP_DATA_DIR: keptDir }).install();
    fs.mkdirSync(path.join(keptDir, 'logs'), { recursive: true });
    fs.writeFileSync(path.join(keptDir, 'logs', 'service.log'), 'one\ntwo\n');
    expect(await make(io, { PATH: '/usr/bin' }).logs(10)).toBe('one\ntwo');
  });

  it('install refuses, before writing, when a kept value is no longer valid', async () => {
    const io = makeIo();
    await make(io, { PATH: '/usr/bin', LINKEDIN_MCP_HTTP_PORT: '9000' }).install();
    const file = servicePaths(platform, home).unitPath;
    const before = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, before.replace('9000', 'abc'));
    const broken = fs.readFileSync(file, 'utf8');
    await expect(make(makeIo(), { PATH: '/usr/bin' }).install()).rejects.toThrow(/--reset-env/);
    expect(fs.readFileSync(file, 'utf8')).toBe(broken);
    // The escape hatch works.
    await make(makeIo(), { PATH: '/usr/bin' }).install({ resetEnv: true });
    expect(unitEnv(platform)).toEqual({ PATH: '/usr/bin' });
  });

  it('status: a different program path is still drift', async () => {
    const io = makeIo();
    await make(io, FIRST).install();
    const moved = new ServiceManager({ platform, home, io, spec: { ...makeSpec(FIRST), entry: '/opt/other/dist/serve.js' }, entryExists: () => true });
    expect((await moved.status()).pathMatches).toBe(false);
  });
});

describe('jobhunt service install flags', () => {
  it('rejects an unknown install option with usage and exit 2', async () => {
    const io = fakeIo({ home, env: { USER: 'ada' } });
    expect(await runCli(['service', 'install', '--bogus'], io)).toBe(2);
    expect(io.errLines.join('\n')).toContain('Unknown option for install: --bogus');
    expect(io.errLines.join('\n')).toContain('install [--reset-env]');
  });
});
