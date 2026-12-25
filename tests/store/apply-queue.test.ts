import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { Store } from '../../src/store/repository.js';
import type { RawJob } from '../../src/types.js';

let dir: string;
let store: Store;
let tick = 0;

const raw = (postingId: string, overrides: Partial<RawJob> = {}): RawJob => ({
  postingId, title: `Job ${postingId}`, company: 'Acme', location: 'Denver, CO',
  workplaceType: 'hybrid', url: `https://www.linkedin.com/jobs/view/${postingId}/`,
  postedText: '2 days ago', postedAt: '2026-10-17T12:00:00.000Z', ...overrides,
});
const job = (id: string, overrides: Partial<RawJob> = {}) => store.upsertJob(raw(id, overrides)).job;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-queue-'));
  tick = 0;
  store = new Store({ stateFile: new SqliteStateStore(path.join(dir, 'state.db')), now: () => new Date(Date.UTC(2026, 9, 19, 12, 0, tick++)) });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('Apply Queue', () => {
  it('queues a batch in the order it was pushed, even inside one clock tick', () => {
    const [a, b, c] = [job('1'), job('2'), job('3')];
    const result = store.queueForApply([{ jobId: c!.id }, { jobId: a!.id }, { jobId: b!.id }]);
    expect(result.queued.map((j) => j.id)).toEqual([c!.id, a!.id, b!.id]);
    expect(store.listApplyQueue().map((j) => j.id)).toEqual([c!.id, a!.id, b!.id]);
  });

  it('keeps a queued job in its place when it is pushed again', () => {
    const [a, b] = [job('1'), job('2')];
    store.queueForApply([{ jobId: a!.id }, { jobId: b!.id }]);
    const again = store.queueForApply([{ jobId: b!.id }, { jobId: a!.id }]);
    expect(again.queued).toEqual([]);
    expect(again.alreadyQueued.map((j) => j.id)).toEqual([b!.id, a!.id]);
    expect(store.listApplyQueue().map((j) => j.id)).toEqual([a!.id, b!.id]);
  });

  it('stores an application url and refuses unknown, moved-on and non-http jobs without dropping the rest', () => {
    const [a, b, c] = [job('1'), job('2'), job('3')];
    store.setJobStatus(b!.id, 'applied');
    const result = store.queueForApply([
      { jobId: a!.id, applyUrl: 'https://jobs.lever.co/acme/1' },
      { jobId: b!.id },
      { jobId: 'job_nope' },
      { jobId: c!.id, applyUrl: 'javascript:alert(1)' },
    ]);
    expect(result.queued.map((j) => j.id)).toEqual([a!.id]);
    expect(result.queued[0]!.applyUrl).toBe('https://jobs.lever.co/acme/1');
    expect(result.refused).toEqual([
      { jobId: b!.id, reason: 'already applied' },
      { jobId: 'job_nope', reason: 'no such job' },
      { jobId: c!.id, reason: 'no http(s) application url' },
    ]);
  });

  it('drops the queue flag and application url when a job moves past the queue', () => {
    const a = job('1');
    store.queueForApply([{ jobId: a.id, applyUrl: 'https://jobs.lever.co/acme/1' }]);
    store.setJobStatus(a.id, 'campaign_started');
    expect(store.listApplyQueue()).toHaveLength(1);
    const moved = store.setJobStatus(a.id, 'applied');
    expect(moved.applyQueuedAt).toBeUndefined();
    expect(moved.applyUrl).toBeUndefined();
    expect(store.listApplyQueue()).toEqual([]);
  });

  it('dequeues a job, is quiet for one that is not queued, and rejects an unknown id', () => {
    const a = job('1');
    store.queueForApply([{ jobId: a.id }]);
    expect(store.dequeueApply(a.id).removed).toBe(true);
    expect(store.dequeueApply(a.id).removed).toBe(false);
    expect(store.listApplyQueue()).toEqual([]);
    expect(() => store.dequeueApply('job_nope')).toThrow(/No job/);
  });

  it('survives an export and import round trip', () => {
    const a = job('1');
    store.queueForApply([{ jobId: a.id, applyUrl: 'https://jobs.lever.co/acme/1' }]);
    const reloaded = new Store({ stateFile: new SqliteStateStore(path.join(dir, 'state.db')), now: () => new Date() });
    expect(reloaded.listApplyQueue()[0]).toMatchObject({ id: a.id, applyUrl: 'https://jobs.lever.co/acme/1' });
  });
});
