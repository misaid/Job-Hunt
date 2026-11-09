import { spawn } from 'node:child_process';
import { homedir } from 'node:os';

export interface CliIo {
  out(line: string): void;
  err(line: string): void;
  env: Record<string, string | undefined>;
  home: string;
  platform: NodeJS.Platform;
  /** Node version string (no leading "v"), injected so version checks are testable. */
  nodeVersion: string;
  /**
   * Runs a program without a shell. Rejects when the program cannot be started (for example, not on PATH).
   * `cwd` sets the working directory. `inherit` hands the child the user's terminal (stdout and stderr
   * come back empty), for programs that are interactive or show a window, such as `jobhunt login`.
   */
  run(cmd: string, args: string[], opts?: RunOptions): Promise<{ code: number; stdout: string; stderr: string }>;
  /** Reads all of stdin as UTF-8 (the Claude Code hook JSON for `jobhunt hook`). */
  readStdin(): Promise<string>;
}

export interface RunOptions {
  cwd?: string;
  inherit?: boolean;
}

export function realIo(): CliIo {
  return {
    out: (line) => { process.stdout.write(`${line}\n`); },
    err: (line) => { process.stderr.write(`${line}\n`); },
    env: process.env,
    home: homedir(),
    platform: process.platform,
    nodeVersion: process.versions.node,
    readStdin: async () => {
      process.stdin.setEncoding('utf8');
      let text = '';
      for await (const chunk of process.stdin) text += chunk as string;
      return text;
    },
    run: (cmd, args, opts) =>
      new Promise((resolve, reject) => {
        const child = spawn(cmd, args, {
          stdio: opts?.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
          ...(opts?.cwd !== undefined ? { cwd: opts.cwd } : {}),
        });
        let stdout = '';
        let stderr = '';
        child.stdout?.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
        child.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
        child.on('error', reject);
        // A signal-terminated child has no exit code; report it as a failure.
        child.on('close', (code) => { resolve({ code: code ?? 1, stdout, stderr }); });
      }),
  };
}
