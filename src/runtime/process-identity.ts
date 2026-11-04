import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

/**
 * An opaque value that is the same for the whole life of a process and differs for the next process
 * that gets the same pid. `kill(pid, 0)` only says *some* process has that pid; this says whether it is
 * still the one that wrote the lock. Null when it cannot be read (the caller then trusts the pid).
 */
export function processStartTime(pid: number): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (process.platform === 'linux') {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      // The command name is in parentheses and may contain spaces or ")"; the fields after it are plain.
      const afterName = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      const startTicks = afterName[19]; // field 22 overall (starttime), 0-based 19 after "pid (comm) "
      return startTicks === undefined || startTicks === '' ? null : `linux:${startTicks}`;
    }
    const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 2_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out === '' ? null : `ps:${out}`;
  } catch {
    return null;
  }
}
