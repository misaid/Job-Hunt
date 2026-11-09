import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

  it('status: a different program path is still drift', async () => {
    const io = makeIo();
    await make(io, FIRST).install();
    const moved = new ServiceManager({ platform, home, io, spec: { ...makeSpec(FIRST), entry: '/opt/other/dist/serve.js' }, entryExists: () => true });
    expect((await moved.status()).pathMatches).toBe(false);
  });
});
