import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError } from '../../src/errors.js';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLIENT_NAMES,
  clientsPath,
  identifyClient,
  loadOrCreateClientTokens,
  revokeClient,
  rotateClientToken,
} from '../../src/http/clients.js';

const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'client-tokens-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('client tokens', () => {
  it('issues three distinct 48-hex tokens', () => {
    const tokens = loadOrCreateClientTokens(tempDir());
    const values = CLIENT_NAMES.map((n) => tokens[n]);
    for (const v of values) expect(v).toMatch(/^[a-f0-9]{48}$/);
    expect(new Set(values).size).toBe(3);
  });

  it('reuses tokens across calls', () => {
    const dir = tempDir();
    expect(loadOrCreateClientTokens(dir)).toEqual(loadOrCreateClientTokens(dir));
  });

  it('rotate invalidates the old token', () => {
    const dir = tempDir();
    const old = loadOrCreateClientTokens(dir).codex!;
    const fresh = rotateClientToken(dir, 'codex');
    expect(fresh).toMatch(/^[a-f0-9]{48}$/);
    expect(fresh).not.toBe(old);
    expect(identifyClient(dir, old)).toBeNull();
    expect(identifyClient(dir, fresh)).toBe('codex');
    expect(loadOrCreateClientTokens(dir).codex).toBe(fresh);
  });

  it('revoked client is never identified', () => {
    const dir = tempDir();
    const tokens = loadOrCreateClientTokens(dir);
    revokeClient(dir, 'muse');
    expect(identifyClient(dir, tokens.muse!)).toBeNull();
    const again = loadOrCreateClientTokens(dir);
    expect(again.muse).toBeNull();
    expect(identifyClient(dir, tokens.claude!)).toBe('claude');
    const back = rotateClientToken(dir, 'muse');
    expect(identifyClient(dir, back)).toBe('muse');
  });

  it('identifyClient returns null for empty, short or unknown tokens', () => {
    const dir = tempDir();
    const tokens = loadOrCreateClientTokens(dir);
    expect(identifyClient(dir, '')).toBeNull();
    expect(identifyClient(dir, tokens.claude!.slice(0, 10))).toBeNull();
    expect(identifyClient(dir, 'a'.repeat(48))).toBeNull();
    expect(identifyClient(dir, 'null')).toBeNull();
  });

  it('file mode is 0600', () => {
    const dir = tempDir();
    loadOrCreateClientTokens(dir);
    expect(fs.statSync(clientsPath(dir)).mode & 0o777).toBe(0o600);
    rotateClientToken(dir, 'claude');
    expect(fs.statSync(clientsPath(dir)).mode & 0o777).toBe(0o600);
  });
});

describe('corrupt clients.json', () => {
  const cases: Array<[string, string]> = [
    ['corrupt JSON', '{"claude": "abc'],
    ['non-object JSON', '[1,2]'],
    ['malformed entry', JSON.stringify({ claude: 'short', codex: null, muse: null })],
  ];

  for (const [label, content] of cases) {
    it(`${label}: load, rotate and revoke throw and leave the file untouched`, () => {
      const dir = tempDir();
      fs.writeFileSync(clientsPath(dir), content);
      expect(() => loadOrCreateClientTokens(dir)).toThrow(AppError);
      expect(() => rotateClientToken(dir, 'claude')).toThrow(AppError);
      expect(() => revokeClient(dir, 'claude')).toThrow(AppError);
      expect(fs.readFileSync(clientsPath(dir), 'utf8')).toBe(content);
      expect(identifyClient(dir, 'a'.repeat(48))).toBeNull();
    });
  }

  it('identifyClient returns null (no throw) on a corrupt file', () => {
    const dir = tempDir();
    const tokens = loadOrCreateClientTokens(dir);
    fs.writeFileSync(clientsPath(dir), 'garbage');
    expect(identifyClient(dir, tokens.claude!)).toBeNull();
  });

  it('revoked name stays revoked across load calls', () => {
    const dir = tempDir();
    loadOrCreateClientTokens(dir);
    revokeClient(dir, 'codex');
    expect(loadOrCreateClientTokens(dir).codex).toBeNull();
    expect(loadOrCreateClientTokens(dir).codex).toBeNull();
  });

  it('creates the data dir with mode 0700', () => {
    const dir = path.join(tempDir(), 'nested', 'data');
    loadOrCreateClientTokens(dir);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
  });
});
