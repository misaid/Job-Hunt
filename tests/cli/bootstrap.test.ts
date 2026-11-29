import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLoginCommand, runBootstrap } from '../../src/cli/bootstrap.js';
import { fakeIo } from './helpers.js';

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-boot-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

const ok = { code: 0, stdout: '', stderr: '' };
const mkNodeModules = () => fs.mkdirSync(path.join(root, 'node_modules'));
const mkServe = () => {
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(root, 'dist', 'serve.js'), '');
};

describe('runBootstrap', () => {
  const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
  const bootstrapArgs = ['--extension-id', extensionId];
  const tokenIo = () => fakeIo({ env: { JOBHUNT_BRIDGE_TOKEN: 'a'.repeat(48) }, home: root, platform: 'linux' });
  const manifestLine = () => `bootstrap: native host installed at ${path.join(root, '.config/google-chrome/NativeMessagingHosts/com.jobhunt.bridge.json')}`;
  const extensionLine = () => `bootstrap: load the unpacked extension at ${path.join(root, 'extension')}`;

  it('runs the standard install without an extension id or bridge token', async () => {
    const io = fakeIo({ home: root, platform: 'linux' });
    expect(await runBootstrap(io, root)).toBe(0);
    expect(io.calls).toEqual([
      { cmd: 'npm', args: ['ci'], opts: { cwd: root } },
      { cmd: 'npm', args: ['run', 'build'], opts: { cwd: root } },
      { cmd: 'npx', args: ['playwright', 'install', 'chromium'], opts: { cwd: root } },
    ]);
    expect(io.outLines).toEqual([
      'bootstrap: installing dependencies…',
      'bootstrap: building…',
      'bootstrap: installing the Chromium browser…',
      'bootstrap: done',
    ]);
    expect(io.errLines).toEqual([]);
  });

  it('runs all three steps in order with the plugin root as cwd when nothing exists', async () => {
    const io = tokenIo();
    expect(await runBootstrap(io, root, bootstrapArgs)).toBe(0);
    expect(io.calls).toEqual([
      { cmd: 'npm', args: ['ci'], opts: { cwd: root } },
      { cmd: 'npm', args: ['run', 'build'], opts: { cwd: root } },
      { cmd: 'npx', args: ['playwright', 'install', 'chromium'], opts: { cwd: root } },
    ]);
    expect(io.outLines).toEqual([
      'bootstrap: installing dependencies…',
      'bootstrap: building…',
      'bootstrap: installing the Chromium browser…',
      manifestLine(),
      extensionLine(),
      'bootstrap: done',
    ]);
  });

  it('skips npm ci and the build when their outputs exist, but still installs the browser', async () => {
    mkNodeModules();
    mkServe();
    const io = tokenIo();
    expect(await runBootstrap(io, root, bootstrapArgs)).toBe(0);
    expect(io.calls).toEqual([{ cmd: 'npx', args: ['playwright', 'install', 'chromium'], opts: { cwd: root } }]);
    expect(io.outLines).toEqual([
      'bootstrap: dependencies skipped (already present)',
      'bootstrap: build skipped (already present)',
      'bootstrap: installing the Chromium browser…',
      manifestLine(),
      extensionLine(),
      'bootstrap: done',
    ]);
  });

  it('skips only the step whose output exists', async () => {
    mkNodeModules();
    const io = tokenIo();
    await runBootstrap(io, root, bootstrapArgs);
    expect(io.calls.map((c) => c.args.join(' '))).toEqual(['run build', 'playwright install chromium']);
  });

  it('stops at the first failing step, prints the stderr tail on err and returns 1', async () => {
    const stderr = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\n');
    const io = fakeIo({ env: { JOBHUNT_BRIDGE_TOKEN: 'a'.repeat(48) }, run: (_cmd, args) => (args[0] === 'ci' ? { code: 1, stdout: '', stderr } : ok) });
    expect(await runBootstrap(io, root, bootstrapArgs)).toBe(1);
    expect(io.calls).toHaveLength(1);
    expect(io.errLines).toContain('line 40');
    expect(io.errLines).not.toContain('line 1');
    expect(io.errLines.join('\n')).toContain('npm ci');
    expect(io.outLines.join('\n')).not.toContain('done');
  });

  it('falls back to stdout when a failing step wrote nothing to stderr', async () => {
    mkNodeModules();
    const io = fakeIo({ env: { JOBHUNT_BRIDGE_TOKEN: 'a'.repeat(48) }, run: () => ({ code: 3, stdout: 'build exploded', stderr: '' }) });
    expect(await runBootstrap(io, root, bootstrapArgs)).toBe(1);
    expect(io.errLines.join('\n')).toContain('build exploded');
  });

  it('reports a program that cannot be started and returns 1', async () => {
    const io = fakeIo({ env: { JOBHUNT_BRIDGE_TOKEN: 'a'.repeat(48) }, run: () => { throw new Error('spawn npm ENOENT'); } });
    expect(await runBootstrap(io, root, bootstrapArgs)).toBe(1);
    expect(io.errLines.join('\n')).toContain('spawn npm ENOENT');
    expect(io.calls).toHaveLength(1);
  });
});

describe('jobhunt login', () => {
  function sourceTree() {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'login.ts'), '');
  }
  function builtTree() {
    fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dist', 'login.js'), '');
  }

  it('runs tsx src/login.ts from source, with the terminal inherited', async () => {
    sourceTree();
    const io = fakeIo();
    expect(await createLoginCommand({ packageRoot: root })([], io)).toBe(0);
    expect(io.calls).toEqual([{ cmd: 'npx', args: ['tsx', 'src/login.ts'], opts: { cwd: root, inherit: true } }]);
  });

  it('runs node dist/login.js when the build exists, even if src is also present', async () => {
    sourceTree();
    builtTree();
    const io = fakeIo();
    expect(await createLoginCommand({ packageRoot: root })([], io)).toBe(0);
    expect(io.calls).toEqual([{ cmd: 'node', args: ['dist/login.js'], opts: { cwd: root, inherit: true } }]);
  });

  it('returns the exit code of the login script', async () => {
    builtTree();
    const io = fakeIo({ run: () => ({ code: 1, stdout: '', stderr: '' }) });
    expect(await createLoginCommand({ packageRoot: root })([], io)).toBe(1);
  });

  it('says what to do when neither src/login.ts nor dist/login.js exists', async () => {
    const io = fakeIo();
    expect(await createLoginCommand({ packageRoot: root })([], io)).toBe(1);
    expect(io.errLines.join('\n')).toContain('jobhunt bootstrap');
    expect(io.calls).toEqual([]);
  });
});
