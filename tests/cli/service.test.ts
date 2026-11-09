import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commands, runCli } from '../../src/cli/main.js';
import { ServiceManager, buildServiceSpec, createServiceCommand, findPackageRoot, serviceCommand } from '../../src/cli/service.js';
import { renderLaunchdPlist, renderSystemdUnit, servicePaths, type ServiceSpec } from '../../src/cli/service-units.js';
import { fakeIo, type FakeIo } from './helpers.js';

let home: string;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-svc-')); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

function makeSpec(over: Partial<ServiceSpec> = {}): ServiceSpec {
  return {
    nodePath: '/usr/bin/node',
    entry: '/opt/jobhunt/dist/serve.js',
    workingDir: '/opt/jobhunt',
    env: { PATH: '/usr/bin' },
    logPath: path.join(home, 'data', 'logs', 'service.log'),
    ...over,
  };
}

const ok = { code: 0, stdout: '', stderr: '' };
const cmdLines = (io: FakeIo) => io.calls.map((c) => `${c.cmd} ${c.args.join(' ')}`);

function linux(io: FakeIo, spec = makeSpec()) {
  return new ServiceManager({ platform: 'linux', home, io, spec, entryExists: () => true });
}
function mac(io: FakeIo, spec = makeSpec()) {
  return new ServiceManager({ platform: 'darwin', home, io, spec, entryExists: () => true });
}

describe('ServiceManager on linux', () => {
  it('install writes the unit, reloads, enables, and checks linger in order', async () => {
    const io = fakeIo({ home, env: { USER: 'ada' }, run: (cmd) => (cmd === 'loginctl' ? { code: 0, stdout: 'Linger=yes\n', stderr: '' } : ok) });
    await linux(io).install();
    const { unitPath } = servicePaths('linux', home);
    expect(fs.readFileSync(unitPath, 'utf8')).toContain('ExecStart=/usr/bin/node /opt/jobhunt/dist/serve.js');
    expect(cmdLines(io)).toEqual([
      'systemctl --user daemon-reload',
      'systemctl --user enable --now jobhunt',
      'loginctl show-user ada --property=Linger',
    ]);
    expect(io.outLines.join('\n')).not.toContain('enable-linger');
  });

  it('creates the log directory so the unit can append to it', async () => {
    await linux(fakeIo({ home, env: { USER: 'ada' } })).install();
    expect(fs.statSync(path.join(home, 'data', 'logs')).isDirectory()).toBe(true);
  });

  it('prints the enable-linger note only when linger is off', async () => {
    const io = fakeIo({ home, env: { USER: 'ada' }, run: (cmd) => (cmd === 'loginctl' ? { code: 0, stdout: 'Linger=no\n', stderr: '' } : ok) });
    await linux(io).install();
    expect(io.outLines.join('\n')).toContain('loginctl enable-linger ada');
  });

  it('is idempotent: installing twice leaves one identical unit and does not fail', async () => {
    const io = fakeIo({ home, env: { USER: 'ada' } });
    const svc = linux(io);
    await svc.install();
    const { unitPath } = servicePaths('linux', home);
    const first = fs.readFileSync(unitPath, 'utf8');
    await svc.install();
    expect(fs.readFileSync(unitPath, 'utf8')).toBe(first);
    expect(fs.readdirSync(path.dirname(unitPath))).toEqual(['jobhunt.service']);
    expect(cmdLines(io).filter((l) => l.includes('restart'))).toEqual([]);
  });

  it('restarts the service when a reinstall changed the unit', async () => {
    const io = fakeIo({ home, env: { USER: 'ada' } });
    await linux(io).install();
    io.calls.length = 0;
    await linux(io, makeSpec({ entry: '/opt/jobhunt2/dist/serve.js' })).install();
    expect(cmdLines(io)).toContain('systemctl --user restart jobhunt');
  });

  it('install reports a failing systemctl', async () => {
    const io = fakeIo({ home, env: { USER: 'ada' }, run: (_c, args) => (args.includes('enable') ? { code: 1, stdout: '', stderr: 'boom' } : ok) });
    await expect(linux(io).install()).rejects.toThrow(/boom/);
  });

  it('install explains when systemctl is missing', async () => {
    const io = fakeIo({ home, run: () => { throw new Error('spawn systemctl ENOENT'); } });
    await expect(linux(io).install()).rejects.toThrow(/systemctl/);
  });

  it('start, stop and restart map to systemctl', async () => {
    const io = fakeIo({ home, env: { USER: 'ada' } });
    const svc = linux(io);
    await svc.install();
    io.calls.length = 0;
    await svc.start();
    await svc.stop();
    await svc.restart();
    expect(cmdLines(io)).toEqual([
      'systemctl --user start jobhunt',
      'systemctl --user stop jobhunt',
      'systemctl --user restart jobhunt',
    ]);
  });

  it('start refuses when not installed', async () => {
    await expect(linux(fakeIo({ home })).start()).rejects.toThrow(/jobhunt service install/);
  });

  it('uninstall disables, removes the unit and leaves user data alone', async () => {
    const io = fakeIo({ home, env: { USER: 'ada' } });
    const svc = linux(io);
    await svc.install();
    const dataFile = path.join(home, 'data', 'state.db');
    fs.writeFileSync(dataFile, 'keep');
    io.calls.length = 0;
    await svc.uninstall();
    expect(fs.existsSync(servicePaths('linux', home).unitPath)).toBe(false);
    expect(cmdLines(io)).toEqual(['systemctl --user disable --now jobhunt', 'systemctl --user daemon-reload']);
    expect(fs.readFileSync(dataFile, 'utf8')).toBe('keep');
  });

  it('uninstall is a no-op when nothing is installed', async () => {
    const io = fakeIo({ home });
    await linux(io).uninstall();
    expect(io.calls).toEqual([]);
  });

  it('status reports installed, running and a matching path', async () => {
    const io = fakeIo({ home, env: { USER: 'ada' }, run: (_c, args) => (args.includes('is-active') ? { code: 0, stdout: 'active\n', stderr: '' } : ok) });
    const svc = linux(io);
    await svc.install();
    const status = await svc.status();
    expect(status).toMatchObject({ installed: true, running: true, pathMatches: true });
  });

  it('status reports pathMatches false after the spec entry changes', async () => {
    const io = fakeIo({ home, env: { USER: 'ada' } });
    await linux(io).install();
    const status = await linux(io, makeSpec({ entry: '/opt/jobhunt-new/dist/serve.js' })).status();
    expect(status.installed).toBe(true);
    expect(status.pathMatches).toBe(false);
    expect(status.detail).toContain('run `jobhunt service install` again');
  });

  it('status reports a mismatch when only the environment changed', async () => {
    const io = fakeIo({ home, env: { USER: 'ada' } });
    await linux(io, makeSpec({ env: { PATH: '/usr/bin', JOBHUNT_DIR: '/a' } })).install();
    expect(await linux(io, makeSpec({ env: { PATH: '/usr/bin', JOBHUNT_DIR: '/a' } })).status()).toMatchObject({ pathMatches: true });
    for (const env of [{ PATH: '/usr/bin', JOBHUNT_DIR: '/b' }, { PATH: '/usr/bin' }, { PATH: '/usr/bin', JOBHUNT_DIR: '/a', LINKEDIN_MCP_HTTP_PORT: '1' }]) {
      const status = await linux(io, makeSpec({ env })).status();
      expect(status.pathMatches).toBe(false);
      expect(status.detail).toContain("the installed unit's program path or environment differs from the current settings");
      expect(status.detail).toContain('run `jobhunt service install` again');
    }
  });

  it('status ignores a PATH-only difference (a different shell must not look like drift)', async () => {
    const io = fakeIo({ home, env: { USER: 'ada' } });
    await linux(io, makeSpec({ env: { PATH: '/usr/bin', JOBHUNT_DIR: '/a' } })).install();
    const status = await linux(io, makeSpec({ env: { PATH: '/opt/other/bin:/usr/bin', JOBHUNT_DIR: '/a' } })).status();
    expect(status.pathMatches).toBe(true);
    const noPath = await linux(io, makeSpec({ env: { JOBHUNT_DIR: '/a' } })).status();
    expect(noPath.pathMatches).toBe(true);
    // Any other variable still counts.
    expect((await linux(io, makeSpec({ env: { PATH: '/usr/bin', JOBHUNT_DIR: '/b' } })).status()).pathMatches).toBe(false);
  });

  it('status when not installed', async () => {
    const status = await linux(fakeIo({ home })).status();
    expect(status).toMatchObject({ installed: false, running: false, pathMatches: false });
    expect(status.detail).toContain('jobhunt service install');
  });

  it('logs returns the last N lines of the log file without spawning anything', async () => {
    const io = fakeIo({ home });
    const spec = makeSpec();
    fs.mkdirSync(path.dirname(spec.logPath), { recursive: true });
    fs.writeFileSync(spec.logPath, Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
    expect(await linux(io, spec).logs(3)).toBe('line 8\nline 9\nline 10');
    expect(await linux(io, spec).logs(100)).toContain('line 1\n');
    expect(io.calls).toEqual([]);
  });

  it('logs returns an empty string when there is no log file', async () => {
    expect(await linux(fakeIo({ home })).logs(5)).toBe('');
  });
});

describe('ServiceManager on macOS', () => {
  const idRun = (cmd: string) => (cmd === 'id' ? { code: 0, stdout: '501\n', stderr: '' } : ok);

  it('install writes the plist, boots out any old copy, then bootstraps', async () => {
    const io = fakeIo({ home, platform: 'darwin', run: idRun });
    await mac(io).install();
    const { unitPath } = servicePaths('darwin', home);
    expect(fs.readFileSync(unitPath, 'utf8')).toContain('<string>/opt/jobhunt/dist/serve.js</string>');
    expect(cmdLines(io)).toEqual([
      'id -u',
      'launchctl bootout gui/501/com.jobhunt.service',
      `launchctl bootstrap gui/501 ${unitPath}`,
    ]);
  });

  it('install ignores a failing bootout and is idempotent', async () => {
    const io = fakeIo({ home, platform: 'darwin', run: (cmd, args) => (args[0] === 'bootout' ? { code: 3, stdout: '', stderr: 'not loaded' } : idRun(cmd)) });
    const svc = mac(io);
    await svc.install();
    const { unitPath } = servicePaths('darwin', home);
    const first = fs.readFileSync(unitPath, 'utf8');
    await svc.install();
    expect(fs.readFileSync(unitPath, 'utf8')).toBe(first);
  });

  it('uninstall boots out and removes the plist', async () => {
    const io = fakeIo({ home, platform: 'darwin', run: idRun });
    const svc = mac(io);
    await svc.install();
    io.calls.length = 0;
    await svc.uninstall();
    expect(fs.existsSync(servicePaths('darwin', home).unitPath)).toBe(false);
    expect(cmdLines(io)).toEqual(['id -u', 'launchctl bootout gui/501/com.jobhunt.service']);
  });

  it('stop boots out; start bootstraps', async () => {
    const io = fakeIo({ home, platform: 'darwin', run: idRun });
    const svc = mac(io);
    await svc.install();
    const { unitPath } = servicePaths('darwin', home);
    io.calls.length = 0;
    await svc.stop();
    await svc.start();
    expect(cmdLines(io)).toEqual([
      'id -u',
      'launchctl bootout gui/501/com.jobhunt.service',
      'id -u',
      `launchctl bootstrap gui/501 ${unitPath}`,
    ]);
  });

  it('status reads running from launchctl list and detects a stale path', async () => {
    const io = fakeIo({
      home, platform: 'darwin',
      run: (cmd, args) => (cmd === 'launchctl' && args[0] === 'list' ? { code: 0, stdout: '{\n\t"PID" = 812;\n}', stderr: '' } : idRun(cmd)),
    });
    await mac(io).install();
    expect(await mac(io).status()).toMatchObject({ installed: true, running: true, pathMatches: true });
    const stale = await mac(io, makeSpec({ entry: '/elsewhere/dist/serve.js' })).status();
    expect(stale.pathMatches).toBe(false);
    expect(stale.detail).toContain('run `jobhunt service install` again');
  });
});

describe('ServiceManager on macOS: environment drift', () => {
  it('status ignores a PATH-only difference', async () => {
    const io = fakeIo({ home, platform: 'darwin', run: (cmd) => (cmd === 'id' ? { code: 0, stdout: '501\n', stderr: '' } : ok) });
    await mac(io, makeSpec({ env: { PATH: '/usr/bin', JOBHUNT_DIR: '/a' } })).install();
    expect((await mac(io, makeSpec({ env: { PATH: '/opt/other/bin:/usr/bin', JOBHUNT_DIR: '/a' } })).status()).pathMatches).toBe(true);
    expect((await mac(io, makeSpec({ env: { JOBHUNT_DIR: '/a' } })).status()).pathMatches).toBe(true);
    expect((await mac(io, makeSpec({ env: { PATH: '/usr/bin', JOBHUNT_DIR: '/b' } })).status()).pathMatches).toBe(false);
  });

  it('status reports a mismatch when only the environment changed', async () => {
    const io = fakeIo({ home, platform: 'darwin', run: (cmd) => (cmd === 'id' ? { code: 0, stdout: '501\n', stderr: '' } : ok) });
    const base = { PATH: '/usr/bin', JOBHUNT_DIR: '/a' };
    await mac(io, makeSpec({ env: base })).install();
    expect(await mac(io, makeSpec({ env: base })).status()).toMatchObject({ pathMatches: true });
    for (const env of [{ PATH: '/usr/bin', JOBHUNT_DIR: '/b' }, { PATH: '/usr/bin' }, { ...base, LINKEDIN_MCP_HTTP_PORT: '1' }]) {
      const status = await mac(io, makeSpec({ env })).status();
      expect(status.pathMatches).toBe(false);
      expect(status.detail).toContain("the installed unit's program path or environment differs from the current settings");
      expect(status.detail).toContain('run `jobhunt service install` again');
    }
  });
});

describe('unsupported platforms', () => {
  it('throws a clear error for win32', () => {
    const io = fakeIo({ home, platform: 'win32' });
    expect(() => new ServiceManager({ platform: 'win32' as never, home, io, spec: makeSpec() })).toThrow(/Linux \(systemd\) and macOS \(launchd\).*WSL/);
  });

  it('jobhunt service reports it through runCli', async () => {
    const io = fakeIo({ home, platform: 'win32' });
    expect(await runCli(['service', 'status'], io)).toBe(1);
    expect(io.errLines.join('\n')).toMatch(/WSL/);
    expect(io.calls).toEqual([]);
  });
});

describe('install without a build', () => {
  it.each(['linux', 'darwin'] as const)('refuses on %s before writing or running anything', async (platform) => {
    const io = fakeIo({ home, platform, env: { USER: 'ada' } });
    const svc = new ServiceManager({ platform, home, io, spec: makeSpec(), entryExists: () => false });
    await expect(svc.install()).rejects.toThrow('dist/serve.js not found; run `npm run build` first');
    expect(io.calls).toEqual([]);
    expect(fs.existsSync(servicePaths(platform, home).unitPath)).toBe(false);
    expect(fs.existsSync(path.join(home, 'data'))).toBe(false);
  });

  it('checks the real filesystem by default', async () => {
    const io = fakeIo({ home });
    const svc = new ServiceManager({ platform: 'linux', home, io, spec: makeSpec({ entry: path.join(home, 'missing', 'dist', 'serve.js') }) });
    await expect(svc.install()).rejects.toThrow(/npm run build/);
    expect(io.calls).toEqual([]);
  });

  it('jobhunt service install surfaces it as an error and runs nothing', async () => {
    const io = fakeIo({ home, env: { USER: 'ada', LINKEDIN_MCP_DATA_DIR: path.join(home, 'data') } });
    await expect(createServiceCommand({ entryExists: () => false })(['install'], io)).rejects.toThrow(/npm run build/);
    expect(io.calls).toEqual([]);
  });
});

describe('findPackageRoot', () => {
  it('finds the nearest package.json from src/cli and from dist/cli layouts', () => {
    const root = path.join(home, 'pkg');
    fs.mkdirSync(path.join(root, 'src', 'cli'), { recursive: true });
    fs.mkdirSync(path.join(root, 'dist', 'cli'), { recursive: true });
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    expect(findPackageRoot(path.join(root, 'src', 'cli', 'service.ts'))).toBe(root);
    expect(findPackageRoot(path.join(root, 'dist', 'cli', 'service.js'))).toBe(root);
  });

  it('picks the nearest package.json when nested', () => {
    const inner = path.join(home, 'outer', 'inner');
    fs.mkdirSync(path.join(inner, 'dist', 'cli'), { recursive: true });
    fs.writeFileSync(path.join(home, 'outer', 'package.json'), '{}');
    fs.writeFileSync(path.join(inner, 'package.json'), '{}');
    expect(findPackageRoot(path.join(inner, 'dist', 'cli', 'service.js'))).toBe(inner);
  });
});

describe('buildServiceSpec', () => {
  it.each([['src', 'service.ts'], ['dist', 'service.js']])('entry is <root>/dist/serve.js when loaded from %s', (dir, file) => {
    const root = path.join(home, 'pkg');
    fs.mkdirSync(path.join(root, dir, 'cli'), { recursive: true });
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    const spec = buildServiceSpec(fakeIo({ home, env: { LINKEDIN_MCP_DATA_DIR: '/d' } }), '/usr/bin/node', path.join(root, dir, 'cli', file));
    expect(spec.workingDir).toBe(root);
    expect(spec.entry).toBe(path.join(root, 'dist', 'serve.js'));
  });

  it('resolves dist/serve.js beside the CLI and keeps only the env the service needs', () => {
    const io = fakeIo({ home, env: { LINKEDIN_MCP_DATA_DIR: '/data/x', PATH: '/bin', SECRET: 'no', LINKEDIN_MCP_DASHBOARD_PORT: '9000' } });
    const spec = buildServiceSpec(io);
    expect(spec.nodePath).toBe(process.execPath);
    expect(spec.entry).toBe(path.join(spec.workingDir, 'dist', 'serve.js'));
    expect(fs.existsSync(path.join(spec.workingDir, 'package.json'))).toBe(true);
    expect(spec.env).toEqual({ LINKEDIN_MCP_DATA_DIR: '/data/x', LINKEDIN_MCP_DASHBOARD_PORT: '9000', PATH: '/bin' });
    expect(spec.logPath).toBe(path.join('/data/x', 'logs', 'service.log'));
  });

  const FORWARDED = {
    PATH: '/bin',
    LINKEDIN_MCP_DATA_DIR: '/data/x',
    LINKEDIN_MCP_DASHBOARD_PORT: '9000',
    LINKEDIN_MCP_HTTP_PORT: '9001',
    LINKEDIN_MCP_BROWSER_WAIT_MS: '5000',
    LINKEDIN_MCP_ALLOWED_HOSTS: 'box.tail1234.ts.net',
    LINKEDIN_MCP_TAILSCALE_LOGINS: 'ada@example.com',
    JOBHUNT_DIR: '/jh',
    JOBHUNT_REQUIRE_HUMANIZER: '0',
  };

  it('forwards every allowlisted variable that is set', () => {
    expect(buildServiceSpec(fakeIo({ home, env: { ...FORWARDED } })).env).toEqual(FORWARDED);
  });

  it('never forwards the token rotation switch or an unrelated variable', () => {
    const env = { ...FORWARDED, LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN: '1', AWS_SECRET_ACCESS_KEY: 'x', LINKEDIN_MCP_OTHER: 'y' };
    const spec = buildServiceSpec(fakeIo({ home, env }));
    expect(spec.env).toEqual(FORWARDED);
    for (const unit of [renderSystemdUnit(spec), renderLaunchdPlist(spec)]) {
      expect(unit).not.toContain('ROTATE_DASHBOARD_TOKEN');
      expect(unit).not.toContain('AWS_SECRET_ACCESS_KEY');
    }
  });

  it.each(Object.entries(FORWARDED))('renders %s into both the systemd unit and the launchd plist', (key, value) => {
    const spec = buildServiceSpec(fakeIo({ home, env: { ...FORWARDED } }));
    expect(renderSystemdUnit(spec)).toContain(`Environment="${key}=${value}"`);
    expect(renderLaunchdPlist(spec)).toContain(`<key>${key}</key>\n    <string>${value}</string>`);
  });

  it('skips allowlisted variables that are empty', () => {
    const spec = buildServiceSpec(fakeIo({ home, env: { LINKEDIN_MCP_DATA_DIR: '/d', JOBHUNT_DIR: '', LINKEDIN_MCP_HTTP_PORT: '' } }));
    expect(spec.env).toEqual({ LINKEDIN_MCP_DATA_DIR: '/d' });
  });

  it.each([
    ['JOBHUNT_REQUIRE_HUMANIZER', 'maybe', /JOBHUNT_REQUIRE_HUMANIZER/],
    ['LINKEDIN_MCP_HTTP_PORT', 'abc', /LINKEDIN_MCP_HTTP_PORT/],
    ['LINKEDIN_MCP_BROWSER_WAIT_MS', '-3', /LINKEDIN_MCP_BROWSER_WAIT_MS/],
    ['LINKEDIN_MCP_DASHBOARD_PORT', '99999', /LINKEDIN_MCP_DASHBOARD_PORT/],
  ])('install throws on a bad %s before writing a file or running a command', async (key, bad, message) => {
    const io = fakeIo({ home, env: { USER: 'ada', LINKEDIN_MCP_DATA_DIR: path.join(home, 'data'), [key]: bad } });
    await expect(createServiceCommand({ entryExists: () => true })(['install'], io)).rejects.toThrow(message);
    expect(io.calls).toEqual([]);
    expect(fs.existsSync(servicePaths('linux', home).unitPath)).toBe(false);
    expect(fs.existsSync(path.join(home, 'data'))).toBe(false);
  });

  it('omits unset variables', () => {
    const spec = buildServiceSpec(fakeIo({ home, env: { LINKEDIN_MCP_DATA_DIR: '/d' } }));
    expect(spec.env).toEqual({ LINKEDIN_MCP_DATA_DIR: '/d' });
  });
});

describe('jobhunt service command', () => {
  it('is registered', () => {
    expect(commands.service).toBe(serviceCommand);
  });

  it('prints usage and returns 2 for a missing or unknown subcommand', async () => {
    const io = fakeIo({ home });
    expect(await runCli(['service'], io)).toBe(2);
    expect(await runCli(['service', 'bogus'], io)).toBe(2);
    expect(io.errLines.join('\n')).toContain('install|start|stop|restart|status|uninstall|logs');
  });

  it('install runs through the manager', async () => {
    const io = fakeIo({ home, env: { USER: 'ada', LINKEDIN_MCP_DATA_DIR: path.join(home, 'data') } });
    expect(await createServiceCommand({ entryExists: () => true })(['install'], io)).toBe(0);
    expect(fs.existsSync(servicePaths('linux', home).unitPath)).toBe(true);
    expect(cmdLines(io)[0]).toBe('systemctl --user daemon-reload');
  });

  it('logs -n prints the last lines', async () => {
    const data = path.join(home, 'data');
    fs.mkdirSync(path.join(data, 'logs'), { recursive: true });
    fs.writeFileSync(path.join(data, 'logs', 'service.log'), 'a\nb\nc\nd\n');
    const io = fakeIo({ home, env: { LINKEDIN_MCP_DATA_DIR: data } });
    expect(await runCli(['service', 'logs', '-n', '2'], io)).toBe(0);
    expect(io.outLines).toEqual(['c', 'd']);
  });

  it('logs rejects a bad -n', async () => {
    const io = fakeIo({ home });
    expect(await runCli(['service', 'logs', '-n', 'x'], io)).toBe(1);
  });

  it('status prints installed, running and the unit path', async () => {
    const io = fakeIo({ home, env: { USER: 'ada', LINKEDIN_MCP_DATA_DIR: path.join(home, 'data') }, run: (_c, args) => (args.includes('is-active') ? { code: 0, stdout: 'active\n', stderr: '' } : ok) });
    await createServiceCommand({ entryExists: () => true })(['install'], io);
    io.outLines.length = 0;
    expect(await runCli(['service', 'status'], io)).toBe(0);
    const text = io.outLines.join('\n');
    expect(text).toContain('installed: yes');
    expect(text).toContain('running: yes');
    expect(text).toContain(servicePaths('linux', home).unitPath);
  });
});
