import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';

let dir: string;
let statePath: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  statePath = path.join(dir, 'state.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('store backup', () => {
  it('keeps the pre-mutation file as .bak-1, even when the mutation upgrades it', () => {
    const original = JSON.stringify({ version: 3, campaigns: [], settings: {} });
    fs.writeFileSync(statePath, original, { mode: 0o600 });
    new StateFile(statePath).update((doc) => { doc.profile = null; });
    expect(fs.readFileSync(`${statePath}.bak-1`, 'utf8')).toBe(original);
  });

  it('copies a version 3 file to .v3.bak once before upgrading it to version 4', () => {
    const original = JSON.stringify({ version: 3, campaigns: [], jobs: [], settings: {} });
    fs.writeFileSync(statePath, original, { mode: 0o600 });
    const file = new StateFile(statePath);
    expect(file.doc().version).toBe(4);
    expect(fs.readFileSync(`${statePath}.v3.bak`, 'utf8')).toBe(original);
    expect(fs.statSync(`${statePath}.v3.bak`).mode & 0o777).toBe(0o600);
    // The upgraded document is only written by the next mutation; the backup keeps the version 3 bytes.
    file.update((doc) => { doc.profile = null; });
    expect(JSON.parse(fs.readFileSync(statePath, 'utf8')).version).toBe(4);
    expect(fs.readFileSync(`${statePath}.v3.bak`, 'utf8')).toBe(original);
    expect(fs.readdirSync(dir).filter((name) => name.endsWith('.v3.bak'))).toHaveLength(1);
  });

  it('does not write an upgrade backup for a current-version file', () => {
    fs.writeFileSync(statePath, JSON.stringify({ version: 4, campaigns: [], settings: {} }), { mode: 0o600 });
    new StateFile(statePath).doc();
    expect(fs.readdirSync(dir).filter((name) => name.endsWith('.bak'))).toEqual([]);
  });
});
