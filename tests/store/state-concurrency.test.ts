import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';

let dir: string;
let file: string;
const NOW = new Date('2026-10-21T20:13:00.000Z');

const makeStore = (): Store => new Store({ stateFile: new StateFile(file), now: () => NOW });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  file = path.join(dir, 'state.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('state writes across processes', () => {
  // The bug behind a lost "2 new connections": a process that cached the state
  // before check_accepted_connections wrote accept_detected persisted its whole
  // stale document afterwards and erased the acceptance.
  it('keeps writes made by another store after this one cached the state', () => {
    const writer = makeStore();
    const stale = makeStore();

    writer.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    stale.listCampaigns(); // populates stale's cache

    writer.appendInteraction({ type: 'accept_detected', personId: 'per_1' });
    stale.appendInteraction({ type: 'invite_sent', personId: 'per_1' });

    const types = new StateFile(file).doc().interactions.map((interaction) => interaction.type);
    expect(types).toContain('accept_detected');
    expect(types).toContain('invite_sent');
  });

  it('leaves no lock file behind after a write', () => {
    makeStore().appendInteraction({ type: 'invite_sent', personId: 'per_1' });
    expect(fs.readdirSync(dir).filter((name) => name.endsWith('.lock'))).toEqual([]);
  });

  it('clears a lock left by a process that died', () => {
    makeStore().appendInteraction({ type: 'invite_sent', personId: 'per_1' });
    const lock = `${file}.lock`;
    fs.writeFileSync(lock, `999999 ${'0'.repeat(36)}`);
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lock, old, old);

    expect(() => makeStore().appendInteraction({ type: 'accept_detected', personId: 'per_1' })).not.toThrow();
    expect(fs.existsSync(lock)).toBe(false);
  });

  it('does not persist a mutation that threw', () => {
    const store = makeStore();
    store.updateSettings({ invitesPerDay: 5 });

    expect(() => store.updateSettings({ minDelayMs: 10_000, maxDelayMs: 100 })).toThrowError(/minDelayMs/);
    expect(new StateFile(file).doc().settings.invitesPerDay).toBe(5);
    expect(new StateFile(file).doc().settings.minDelayMs).toBe(3000);
  });
});
