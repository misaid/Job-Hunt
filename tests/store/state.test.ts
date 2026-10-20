import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile, defaultState } from '../../src/store/state.js';

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  file = path.join(dir, 'state.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('StateFile', () => {
  it('starts from defaults when no file exists', () => {
    const doc = new StateFile(file).doc();
    expect(doc).toEqual(defaultState());
  });

  it('round-trips through disk with mode 0600 and no temp file left behind', () => {
    const sf = new StateFile(file);
    sf.doc().campaigns.push({
      id: 'cmp_1', company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'x',
      status: 'active', createdAt: '2026-10-19T00:00:00.000Z',
    });
    sf.persist();
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    const reloaded = new StateFile(file).doc();
    expect(reloaded.campaigns).toHaveLength(1);
  });

  it('refuses a corrupted file, leaving it untouched', () => {
    fs.writeFileSync(file, '{"version":1,"campaigns":[{"id":"cmp_1"');
    expect(() => new StateFile(file).doc()).toThrowError(/not valid JSON/);
    expect(fs.readFileSync(file, 'utf8')).toContain('cmp_1');
  });

  it('backfills missing settings from defaults', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, campaigns: [] }));
    const doc = new StateFile(file).doc();
    expect(doc.settings.invitesPerDay).toBe(10);
    expect(doc.variants).toEqual([]);
  });

  it('loads a state file written before job records existed', () => {
    fs.writeFileSync(file, JSON.stringify({
      version: 1, campaigns: [], people: [], targets: [], interactions: [], approvals: [], variants: [],
      settings: { invitesPerDay: 10, invitesPerWeek: 40, messagesPerDay: 25, minDelayMs: 3000, maxDelayMs: 9000, noteMaxChars: 300, messageMaxChars: 1900 },
    }));
    const doc = new StateFile(file).doc();
    expect(doc.jobs).toEqual([]);
  });
});
