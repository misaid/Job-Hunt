import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';

let dir: string;
let statePath: string;
let clock: Date;
let store: Store;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  statePath = path.join(dir, 'state.json');
  clock = new Date('2026-10-26T12:00:00Z');
  store = new Store({ stateFile: new StateFile(statePath), now: () => clock });
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('durable writes', () => {
  it('flushes the new file to disk before the rename makes it the state', () => {
    const order: string[] = [];
    const realFsync = fs.fsyncSync.bind(fs);
    const realRename = fs.renameSync.bind(fs);
    const fsync = vi.spyOn(fs, 'fsyncSync').mockImplementation((fd) => { order.push('fsync'); realFsync(fd); });
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => { order.push(`rename:${path.basename(String(to))}`); realRename(from, to); });
    store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'x' });
    expect(fsync).toHaveBeenCalled();
    expect(order.indexOf('fsync')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('fsync')).toBeLessThan(order.indexOf('rename:state.json'));
  });
});

describe('hourly snapshots', () => {
  it('keeps a restore point per hour and prunes the oldest beyond the limit', () => {
    store.createCampaign({ company: 'A', roleTitle: 'x', jobDescription: 'x' });
    store.createCampaign({ company: 'B', roleTitle: 'x', jobDescription: 'x' });
    const snaps = () => fs.readdirSync(dir).filter((n) => n.startsWith('state.json.snap-'));
    expect(snaps()).toHaveLength(1);
    // The snapshot is the state before that hour's first write that had something to save.
    const first = JSON.parse(fs.readFileSync(path.join(dir, snaps()[0] as string), 'utf8')) as { campaigns: unknown[] };
    expect(first.campaigns.length).toBeLessThan(2);
    expect(fs.statSync(path.join(dir, snaps()[0] as string)).mode & 0o777).toBe(0o600);

    for (let i = 0; i < 60; i += 1) fs.writeFileSync(path.join(dir, `state.json.snap-2020010${String(i % 10)}${String(i).padStart(2, '0')}`), '{}');
    store.createCampaign({ company: 'C', roleTitle: 'x', jobDescription: 'x' });
    expect(snaps().length).toBeLessThanOrEqual(48);
    // The newest (today's) survives; the oldest synthetic ones went.
    expect(snaps().some((n) => n.includes(new Date().toISOString().slice(0, 4)))).toBe(true);
  });
});

describe('approval pruning', () => {
  const base = { kind: 'message' as const, payload: { personId: 'per_1', profileSlug: 'dana', text: 'hi there' }, preview: 'p' };

  it('drops long-dead unused approvals when a new one is made, and keeps used and recent ones', () => {
    const old = store.createApproval({ ...base, ttlMs: 1000 });
    const oldCanceled = store.createApproval(base);
    store.cancelApproval(oldCanceled.id);
    const used = store.createApproval({ ...base, ttlMs: 1000 });
    store.update(() => { store.getApproval(used.id).usedAt = clock.toISOString(); });

    clock = new Date('2026-11-10T12:00:00Z'); // two weeks later
    const recentExpired = store.createApproval({ ...base, ttlMs: 1000 });
    clock = new Date('2026-11-10T13:00:00Z');
    const fresh = store.createApproval(base);

    const ids = store.listApprovals().map((a) => a.id);
    expect(ids).not.toContain(old.id);
    expect(ids).not.toContain(oldCanceled.id);
    expect(ids).toContain(used.id);
    expect(ids).toContain(recentExpired.id);
    expect(ids).toContain(fresh.id);
  });
});
