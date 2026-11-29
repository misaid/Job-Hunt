import { describe, expect, it } from 'vitest';
import { commands, runCli } from '../../src/cli/main.js';
import { fakeIo } from './helpers.js';

const NAMES = ['service', 'open', 'doctor', 'clients', 'bootstrap', 'login', 'register', 'humanize', 'hook', 'import-proficiently'];

describe('runCli', () => {
  it('prints usage to err and returns 2 for an unknown subcommand', async () => {
    const io = fakeIo();
    expect(await runCli(['nope'], io)).toBe(2);
    const text = io.errLines.join('\n');
    for (const name of NAMES) expect(text).toContain(name);
    expect(text).toContain('nope');
    expect(io.outLines).toEqual([]);
  });

  it('prints usage and returns 2 with no arguments', async () => {
    const io = fakeIo();
    expect(await runCli([], io)).toBe(2);
    expect(io.errLines.join('\n')).toContain('Usage');
  });

  it('prints usage to out and returns 0 for --help', async () => {
    const io = fakeIo();
    expect(await runCli(['--help'], io)).toBe(0);
    expect(io.outLines.join('\n')).toContain('import-proficiently');
    expect(io.errLines).toEqual([]);
  });

  it('documents the extension bootstrap inputs in --help', async () => {
    const io = fakeIo();
    expect(await runCli(['--help'], io)).toBe(0);
    const text = io.outLines.join('\n');
    expect(text).toContain('--extension-id');
    expect(text).toContain('JOBHUNT_BRIDGE_TOKEN');
    expect(text).toContain('clients');
  });

  it('treats a listed but unimplemented subcommand as a usage error', async () => {
    // Remove a name from the table for the test and restore it, so this keeps passing as handlers land.
    const saved = commands['humanize'];
    delete commands['humanize'];
    try {
      const io = fakeIo();
      expect(await runCli(['humanize'], io)).toBe(2);
      expect(io.errLines.join('\n')).toContain('Usage');
    } finally {
      if (saved) commands['humanize'] = saved;
    }
  });

  it('registers bootstrap, login and register', () => {
    for (const name of ['bootstrap', 'login', 'register']) expect(commands[name]).toBeTypeOf('function');
  });

  it('dispatches to the registered handler with the remaining args', async () => {
    const seen: string[][] = [];
    commands['__test'] = async (args) => { seen.push(args); return 7; };
    try {
      expect(await runCli(['__test', 'a', '--b'], fakeIo())).toBe(7);
      expect(seen).toEqual([['a', '--b']]);
    } finally {
      delete commands['__test'];
    }
  });

  it('reports a throwing handler on err and returns 1', async () => {
    commands['__boom'] = async () => { throw new Error('kaboom'); };
    try {
      const io = fakeIo();
      expect(await runCli(['__boom'], io)).toBe(1);
      expect(io.errLines).toEqual(['jobhunt: kaboom']);
    } finally {
      delete commands['__boom'];
    }
  });

  it('does not dispatch inherited object keys', async () => {
    const io = fakeIo();
    expect(await runCli(['constructor'], io)).toBe(2);
    expect(await runCli(['toString'], io)).toBe(2);
  });

  it('runs doctor and returns 0 when required checks pass', async () => {
    const io = fakeIo();
    expect(await runCli(['doctor'], io)).toBe(0);
    expect(io.outLines.length).toBeGreaterThan(0);
  });
});
