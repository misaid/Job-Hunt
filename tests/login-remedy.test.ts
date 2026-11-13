import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOGIN_STEPS } from '../src/errors.js';

const srcDir = path.resolve(import.meta.dirname, '..', 'src');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(full) : full.endsWith('.ts') ? [full] : [];
  });
}

describe('login remedies', () => {
  it('spell out the stop, login, start sequence', () => {
    const stop = LOGIN_STEPS.indexOf('jobhunt service stop');
    const login = LOGIN_STEPS.indexOf('jobhunt login');
    const start = LOGIN_STEPS.indexOf('jobhunt service start');
    expect(stop).toBeGreaterThanOrEqual(0);
    expect(login).toBeGreaterThan(stop);
    expect(start).toBeGreaterThan(login);
  });

  it('no user-facing text in src tells the user to run `npm run login` (only the bootstrap comment names the script)', () => {
    const offenders = sourceFiles(srcDir)
      .filter((file) => !file.endsWith(path.join('cli', 'bootstrap.ts')))
      .filter((file) => fs.readFileSync(file, 'utf8').includes('npm run login'));
    expect(offenders).toEqual([]);
  });
});
