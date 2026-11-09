import type { CliIo, RunOptions } from '../../src/cli/io.js';

export interface FakeIo extends CliIo {
  outLines: string[];
  errLines: string[];
  calls: { cmd: string; args: string[]; opts?: RunOptions }[];
}

type RunResult = { code: number; stdout: string; stderr: string };
type RunHandler = (cmd: string, args: string[], opts?: RunOptions) => RunResult | Promise<RunResult>;

export function fakeIo(overrides: Partial<Omit<CliIo, 'run'>> & { run?: RunHandler; stdin?: string } = {}): FakeIo {
  const outLines: string[] = [];
  const errLines: string[] = [];
  const calls: { cmd: string; args: string[]; opts?: RunOptions }[] = [];
  const { run: handlerOverride, stdin = '', ...rest } = overrides;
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
    readStdin: async () => stdin,
    ...rest,
    run: async (cmd, args, opts) => {
      calls.push(opts === undefined ? { cmd, args } : { cmd, args, opts });
      return handler(cmd, args, opts);
    },
  };
}
