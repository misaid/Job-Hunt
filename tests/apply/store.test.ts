import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultState, migrateState } from '../../src/store/migrate.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import { AppError } from '../../src/errors.js';
import type { ApplyApplication, ApplyDraftRequest, ApplyProfile } from '../../src/apply/types.js';

const profile: ApplyProfile = {
  id: 'default',
  fullName: 'Ada Lovelace',
  email: 'ada@example.com',
  updatedAt: '2026-12-08T00:00:00.000Z',
};

const application: ApplyApplication = {
  id: 'app_1',
  company: 'Acme',
  roleTitle: 'Staff Engineer',
  url: 'https://example.com/jobs/1',
  status: 'drafting',
  answers: [],
  knockoutWarnings: [],
  createdAt: '2026-12-08T00:00:00.000Z',
  updatedAt: '2026-12-08T00:00:00.000Z',
};

const draftRequest: ApplyDraftRequest = {
  id: 'drf_1',
  fieldId: 'fld_1',
  fieldLabel: 'Why do you want to work here?',
  fieldType: 'textarea',
  required: true,
  job: { title: 'Staff Engineer', company: 'Acme', url: 'https://example.com/jobs/1', jdSnippet: 'Build things.' },
  context: { profileFacts: [], resumeBullets: [] },
  constraints: { factualOnly: true, noInvention: true, humanizeRequired: true, tone: 'concise_human' },
  status: 'queued',
  createdAt: '2026-12-08T00:00:00.000Z',
  updatedAt: '2026-12-08T00:00:00.000Z',
};

describe('apply state', () => {
  it('default state includes apply collections', () => {
    const s = defaultState();
    expect(s.applyProfiles).toEqual([]);
    expect(s.applyApplications).toEqual([]);
    expect(s.applyDraftRequests).toEqual([]);
  });

  it('migrates an older document without apply collections to empty ones', () => {
    const doc = migrateState({ version: 1, campaigns: [] });
    expect(doc.applyProfiles).toEqual([]);
    expect(doc.applyApplications).toEqual([]);
    expect(doc.applyDraftRequests).toEqual([]);
  });
});

describe('SqliteStateStore apply collections', () => {
  let dir: string;
  let dbPath: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-apply-'));
    dbPath = path.join(dir, 'state.db');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('round-trips the apply profile, applications and draft requests', () => {
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => {
      doc.applyProfiles.push(profile);
      doc.applyApplications.push(application);
      doc.applyDraftRequests.push(draftRequest);
    });

    const reloaded = new SqliteStateStore(dbPath).doc();
    expect(reloaded.applyProfiles).toEqual([profile]);
    expect(reloaded.applyApplications).toEqual([application]);
    expect(reloaded.applyDraftRequests).toEqual([draftRequest]);
  });

  it('keeps the single apply profile addressable by its id', () => {
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => { doc.applyProfiles.push(profile); });
    store.update((doc) => { doc.applyProfiles[0]!.phone = '555-0100'; });

    const reloaded = new SqliteStateStore(dbPath).doc();
    expect(reloaded.applyProfiles).toHaveLength(1);
    expect(reloaded.applyProfiles[0]!.phone).toBe('555-0100');
  });
});

describe('Store apply methods', () => {
  let dir: string;
  let store: Store;
  let clock: Date;

  const draftInput = (overrides: Partial<Omit<ApplyDraftRequest, 'id' | 'status' | 'createdAt' | 'updatedAt'>> = {}) => ({
    fieldId: 'q1',
    fieldLabel: 'Why us?',
    fieldType: 'textarea',
    required: true,
    job: { title: 'PM', company: 'Acme', url: 'https://example.com/jobs/1', jdSnippet: 'jd' },
    context: { profileFacts: ['fact'], resumeBullets: ['bullet'] },
    constraints: { factualOnly: true, noInvention: true, humanizeRequired: true, tone: 'concise_human' } as const,
    ...overrides,
  });

  const appInput = (overrides: Partial<Pick<ApplyApplication, 'company' | 'roleTitle' | 'url' | 'jobId'>> = {}) => ({
    company: 'Acme', roleTitle: 'Staff Engineer', url: 'https://example.com/jobs/1', ...overrides,
  });

  const expectNotFound = (fn: () => unknown) => {
    try {
      fn();
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe('NOT_FOUND');
      return;
    }
    throw new Error('expected NOT_FOUND AppError');
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-apply-store-'));
    clock = new Date('2026-12-08T00:00:00.000Z');
    store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  describe('profile', () => {
    it('is null until first upsert', () => {
      expect(store.getApplyProfile()).toBeNull();
    });

    it('creates the default profile, then merges later patches over it', () => {
      const first = store.upsertApplyProfile({ fullName: 'A B', email: 'a@b.com' });
      expect(first).toMatchObject({ id: 'default', fullName: 'A B', email: 'a@b.com', updatedAt: clock.toISOString() });

      clock = new Date('2026-12-09T00:00:00.000Z');
      store.upsertApplyProfile({ email: 'new@b.com', phone: '555-0100' });

      const got = store.getApplyProfile();
      expect(got).toMatchObject({ id: 'default', fullName: 'A B', email: 'new@b.com', phone: '555-0100' });
      expect(got?.updatedAt).toBe('2026-12-09T00:00:00.000Z');
      expect(store.raw().applyProfiles).toHaveLength(1);
    });

    it('ignores an id or updatedAt supplied in the patch', () => {
      const p = store.upsertApplyProfile({ fullName: 'A', id: 'other', updatedAt: 'bogus' } as never);
      expect(p.id).toBe('default');
      expect(p.updatedAt).toBe(clock.toISOString());
    });
  });

  describe('applications', () => {
    it('creates a drafting application with an app_ id and empty answers', () => {
      const created = store.createApplyApplication(appInput());
      expect(created.id.startsWith('app_')).toBe(true);
      expect(created).toMatchObject({
        company: 'Acme', roleTitle: 'Staff Engineer', status: 'drafting',
        answers: [], knockoutWarnings: [],
        createdAt: clock.toISOString(), updatedAt: clock.toISOString(),
      });
      expect(store.getApplyApplication(created.id)).toEqual(created);
    });

    it('keeps supplied answers and warnings on create', () => {
      const answers = [{ fieldId: 'f', label: 'Name', value: 'Ada', source: 'deterministic' as const, needsReview: false }];
      const created = store.createApplyApplication({ ...appInput(), jobId: 'job_1', answers, knockoutWarnings: ['needs visa'] });
      expect(created).toMatchObject({ jobId: 'job_1', answers, knockoutWarnings: ['needs visa'] });
    });

    it('updates fields, bumps updatedAt and keeps id and createdAt', () => {
      const created = store.createApplyApplication(appInput());
      clock = new Date('2026-12-09T00:00:00.000Z');
      const updated = store.updateApplyApplication(created.id, { status: 'ready_to_review', resumePath: '/tmp/r.pdf', id: 'hijack', createdAt: 'x' } as never);
      expect(updated).toMatchObject({
        id: created.id, status: 'ready_to_review', resumePath: '/tmp/r.pdf',
        createdAt: created.createdAt, updatedAt: '2026-12-09T00:00:00.000Z',
      });
      expect(store.getApplyApplication(created.id).status).toBe('ready_to_review');
    });

    it('lists newest first and filters by status and jobId', () => {
      const a = store.createApplyApplication(appInput({ jobId: 'job_a' }));
      clock = new Date('2026-12-09T00:00:00.000Z');
      const b = store.createApplyApplication(appInput({ jobId: 'job_b' }));
      store.updateApplyApplication(a.id, { status: 'skipped' });

      expect(store.listApplyApplications().map((x) => x.id)).toEqual([b.id, a.id]);
      expect(store.listApplyApplications({ status: 'skipped' }).map((x) => x.id)).toEqual([a.id]);
      expect(store.listApplyApplications({ jobId: 'job_b' }).map((x) => x.id)).toEqual([b.id]);
      expect(store.listApplyApplications({ limit: 1 })).toHaveLength(1);
    });

    it('throws NOT_FOUND for a missing application on get and update', () => {
      expectNotFound(() => store.getApplyApplication('app_missing'));
      expectNotFound(() => store.updateApplyApplication('app_missing', { status: 'skipped' }));
    });
  });

  describe('draft requests', () => {
    it('enqueues a queued request with a drf_ id and timestamps', () => {
      const req = store.enqueueApplyDraftRequest(draftInput());
      expect(req.id.startsWith('drf_')).toBe(true);
      expect(req).toMatchObject({ status: 'queued', fieldId: 'q1', createdAt: clock.toISOString(), updatedAt: clock.toISOString() });
      expect(store.listApplyDraftRequests({ status: 'queued' })[0]?.id).toBe(req.id);
      expect(store.getApplyDraftRequest(req.id)).toEqual(req);
    });

    it('does not duplicate a queued request for the same application and field', () => {
      const first = store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_1' }));
      const again = store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_1' }));
      expect(again.id).toBe(first.id);
      expect(store.listApplyDraftRequests()).toHaveLength(1);
    });

    it('queues separately for another application or another field', () => {
      store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_1' }));
      store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_2' }));
      store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_1', fieldId: 'q2' }));
      expect(store.listApplyDraftRequests()).toHaveLength(3);
    });

    it('does not duplicate while a request is drafting or waiting for review', () => {
      const req = store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_1' }));
      for (const status of ['drafting', 'needs_review'] as const) {
        store.resolveApplyDraftRequest(req.id, { status });
        expect(store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_1' })).id).toBe(req.id);
      }
      expect(store.listApplyDraftRequests()).toHaveLength(1);
    });

    it('without an applicationId, dedupes per posting url rather than across postings', () => {
      const a = store.enqueueApplyDraftRequest(draftInput());
      expect(store.enqueueApplyDraftRequest(draftInput()).id).toBe(a.id);
      const other = store.enqueueApplyDraftRequest(draftInput({ job: { title: 'PM', company: 'Beta', url: 'https://example.com/jobs/2', jdSnippet: 'jd' } }));
      expect(other.id).not.toBe(a.id);
    });

    it('queues a fresh request after the old one is accepted, cancelled or failed', () => {
      const req = store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_1' }));
      store.resolveApplyDraftRequest(req.id, { status: 'cancelled' });
      const second = store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_1' }));
      expect(second.id).not.toBe(req.id);
      expect(second.status).toBe('queued');

      store.resolveApplyDraftRequest(second.id, { status: 'failed', error: 'boom' });
      const third = store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_1' }));
      expect(third.id).not.toBe(second.id);
      store.resolveApplyDraftRequest(third.id, { status: 'accepted' });
      const fourth = store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_1' }));
      expect(fourth.id).not.toBe(third.id);
      expect(store.listApplyDraftRequests({ applicationId: 'app_1' })).toHaveLength(4);
    });

    it('filters by status, applicationId and limit, oldest first', () => {
      const a = store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_1', fieldId: 'a' }));
      clock = new Date('2026-12-09T00:00:00.000Z');
      const b = store.enqueueApplyDraftRequest(draftInput({ applicationId: 'app_2', fieldId: 'b' }));
      store.resolveApplyDraftRequest(a.id, { status: 'needs_review', draft: 'x' });

      expect(store.listApplyDraftRequests().map((r) => r.id)).toEqual([a.id, b.id]);
      expect(store.listApplyDraftRequests({ status: 'queued' }).map((r) => r.id)).toEqual([b.id]);
      expect(store.listApplyDraftRequests({ applicationId: 'app_1' }).map((r) => r.id)).toEqual([a.id]);
      expect(store.listApplyDraftRequests({ limit: 1 }).map((r) => r.id)).toEqual([a.id]);
    });

    it('resolves to needs_review with a humanized draft body', () => {
      const req = store.enqueueApplyDraftRequest(draftInput());
      clock = new Date('2026-12-09T00:00:00.000Z');
      const resolved = store.resolveApplyDraftRequest(req.id, {
        status: 'needs_review', draft: 'I like building things.', humanized: true, needsReview: true, id: 'hijack', createdAt: 'x',
      } as never);
      expect(resolved).toMatchObject({
        id: req.id, status: 'needs_review', draft: 'I like building things.', humanized: true, needsReview: true,
        createdAt: req.createdAt, updatedAt: '2026-12-09T00:00:00.000Z',
      });
      expect(store.getApplyDraftRequest(req.id)).toEqual(resolved);
    });

    it('throws NOT_FOUND for a missing draft request on get and resolve', () => {
      expectNotFound(() => store.getApplyDraftRequest('drf_missing'));
      expectNotFound(() => store.resolveApplyDraftRequest('drf_missing', { status: 'cancelled' }));
      expectNotFound(() => store.resolveApplyDraftRequestIf('drf_missing', ['queued'], { status: 'cancelled' }));
    });

    it('resolveApplyDraftRequestIf checks the status inside the write and refuses without changing anything', () => {
      const req = store.enqueueApplyDraftRequest(draftInput());
      store.resolveApplyDraftRequest(req.id, { status: 'cancelled' });
      const before = store.getApplyDraftRequest(req.id);
      let err: unknown;
      try {
        store.resolveApplyDraftRequestIf(req.id, ['queued', 'drafting', 'needs_review'], { status: 'needs_review', draft: 'late' });
      } catch (e) { err = e; }
      expect(err).toMatchObject({ code: 'INVALID_INPUT', details: { status: 'cancelled', conflict: true } });
      expect(store.getApplyDraftRequest(req.id)).toEqual(before);

      const live = store.enqueueApplyDraftRequest(draftInput({ fieldId: 'q9' }));
      const out = store.resolveApplyDraftRequestIf(live.id, ['queued'], (row) => ({ status: 'needs_review', draft: `for ${row.fieldId}` }));
      expect(out).toMatchObject({ status: 'needs_review', draft: 'for q9' });
      // A patch function that throws leaves the row as it was.
      expect(() => store.resolveApplyDraftRequestIf(live.id, ['needs_review'], () => { throw new Error('nope'); })).toThrow('nope');
      expect(store.getApplyDraftRequest(live.id)).toMatchObject({ status: 'needs_review', draft: 'for q9' });
    });
  });

  it('replaceAll replaces the apply collections', () => {
    store.upsertApplyProfile({ fullName: 'Old' });
    store.createApplyApplication(appInput());
    store.enqueueApplyDraftRequest(draftInput());

    const next = defaultState();
    next.applyProfiles.push({ id: 'default', fullName: 'New', updatedAt: clock.toISOString() });
    store.replaceAll(next);

    expect(store.getApplyProfile()?.fullName).toBe('New');
    expect(store.listApplyApplications()).toEqual([]);
    expect(store.listApplyDraftRequests()).toEqual([]);
  });
});
