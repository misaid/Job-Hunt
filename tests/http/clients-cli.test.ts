import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadOrCreateClientTokens, clientsPath } from '../../src/http/clients.js';
import { runClientsCli } from '../../src/http/clients-cli.js';

const dirs: string[] = [];
const temp = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'clients-cli-'));
  dirs.push(d);
  return d;
};
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('clients CLI', () => {
  it('list prints the path and active/revoked per client, never a token', () => {
    const dir = temp();
    const tokens = loadOrCreateClientTokens(dir);
    expect(runClientsCli(dir, ['revoke', 'codex']).code).toBe(0);
    const out = runClientsCli(dir, ['list']);
    expect(out.code).toBe(0);
    const text = out.lines.join('\n');
    expect(text).toContain(clientsPath(dir));
    expect(text).toMatch(/claude\s+active/);
    expect(text).toMatch(/codex\s+revoked/);
    expect(text).toMatch(/muse\s+active/);
    for (const t of Object.values(tokens)) if (t) expect(text).not.toContain(t);
  });

  it('rotate prints the new token once and replaces the old one, file stays 0600', () => {
    const dir = temp();
    const before = loadOrCreateClientTokens(dir);
    const out = runClientsCli(dir, ['rotate', 'muse']);
    expect(out.code).toBe(0);
    const text = out.lines.join('\n');
    const after = loadOrCreateClientTokens(dir);
    expect(after.muse).not.toBe(before.muse);
    expect(text.split(after.muse as string)).toHaveLength(2);
    expect(text).not.toContain(before.claude as string);
    expect(fs.statSync(clientsPath(dir)).mode & 0o777).toBe(0o600);
    const list = runClientsCli(dir, ['list']).lines.join('\n');
    expect(list).not.toContain(after.muse as string);
  });

  it('revoke makes the client revoked; unknown names and commands are usage errors', () => {
    const dir = temp();
    expect(runClientsCli(dir, ['revoke', 'muse']).code).toBe(0);
    expect(loadOrCreateClientTokens(dir).muse).toBeNull();
    expect(runClientsCli(dir, ['rotate', 'bob']).code).toBe(2);
    expect(runClientsCli(dir, ['rotate']).code).toBe(2);
    expect(runClientsCli(dir, ['nope']).code).toBe(2);
  });
});
