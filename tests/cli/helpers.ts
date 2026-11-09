import type { CliIo } from '../../src/cli/io.js';

export interface FakeIo extends CliIo {
  outLines: string[];
  errLines: string[];
  calls: { cmd: string; args: string[] }[];
}

type RunResult = { code: number; stdout: string; stderr: string };
type RunHandler = (cmd: string, args: string[]) => RunResult | Promise<RunResult>;

export function fakeIo(overrides: Partial<Omit<CliIo, 'run'>> & { run?: RunHandler } = {}): FakeIo {
  const outLines: string[] = [];
  const errLines: string[] = [];
  const calls: { cmd: string; args: string[] }[] = [];
  const { run: handlerOverride, ...rest } = overrides;
  const handler: RunHandler = handlerOverride ?? (() => ({ code: 0, stdout: '', stderr: '' }));
  return {
    outLines,
    errLines,
    calls,
    out: (line) => { outLines.push(line); },
    err: (line) => { errLines.push(line); },
    env: {},
    home: '/home/test',
    platform: 'linux',
    nodeVersion: '22.14.0',
    ...rest,
    run: async (cmd, args) => {
      calls.push({ cmd, args });
      return handler(cmd, args);
    },
  };
}
