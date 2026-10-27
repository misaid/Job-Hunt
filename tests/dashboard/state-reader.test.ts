import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStateReader } from '../../src/dashboard/state-reader.js';

let dir: string;
let statePath: string;

const write = (body: unknown) => fs.writeFileSync(statePath, JSON.stringify(body), { mode: 0o600 });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  statePath = path.join(dir, 'state.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('createStateReader', () => {
  it('returns an empty document when no state file exists yet', () => {
    const doc = createStateReader(statePath).read();
    expect(doc.version).toBe(2);
    expect(doc.campaigns).toEqual([]);
    expect(doc.media).toEqual([]);
  });

  it('picks up a rewrite between two reads', () => {
    write({ version: 1, campaigns: [{ id: 'cmp_1', company: 'Acme' }] });
    const reader = createStateReader(statePath);
    expect(reader.read().campaigns).toHaveLength(1);

    write({ version: 1, campaigns: [{ id: 'cmp_1', company: 'Acme' }, { id: 'cmp_2', company: 'Globex' }] });
    expect(reader.read().campaigns).toHaveLength(2);
  });

  it('serves the last good parse when the file is mid-write garbage', () => {
    write({ version: 1, campaigns: [{ id: 'cmp_1', company: 'Acme' }] });
    const reader = createStateReader(statePath);
    expect(reader.read().campaigns).toHaveLength(1);

    fs.writeFileSync(statePath, '{"version":1,"campaigns"[', { mode: 0o600 });
    expect(reader.read().campaigns).toHaveLength(1);
  });

  it('falls back to an empty document when the file appears after a missing read', () => {
    const reader = createStateReader(statePath);
    expect(reader.read().campaigns).toEqual([]);
    write({ version: 1, campaigns: [{ id: 'cmp_1', company: 'Acme' }] });
    expect(reader.read().campaigns).toHaveLength(1);
  });
});
