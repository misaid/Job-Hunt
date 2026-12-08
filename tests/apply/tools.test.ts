import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { AppError } from '../../src/errors.js';
import { recordHumanized } from '../../src/humanize/ledger.js';
import {
  applyProfileSchema, enqueueApplyDraftRequest, failApplyDraft, getApplyProfile, listApplyApplications,
  listApplyDraftRequests, resolveApplyDraft, saveApplyApplication, saveApplicationSchema, upsertApplyProfile,
} from '../../src/tools/apply.js';

let dir: string;
let deps: Deps;

const codeOf = async (fn: () => Promise<unknown>): Promise<string | undefined> => {
  try { await fn(); } catch (e) { return e instanceof AppError ? e.code : 'other'; }
  return undefined;
};

const enqueueInput = (over: Record<string, unknown> = {}) => ({
  field: { id: 'q1', label: 'Why us?', type: 'textarea', required: true, maxLength: 200 },
  job: { title: 'PM', company: 'Acme', url: 'https://acme.test/job', jd: 'Build things.' },
  profileFacts: ['Shipped X'], resumeBullets: ['Led Y'],
  ...over,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-tools-'));
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-12-08T12:00:00Z') });
  deps = {
    store,
    config: { dataDir: dir, jobhuntDir: dir, requireHumanizer: true } as never,
    now: () => new Date('2026-12-08T12:00:00Z'),
    sleep: async () => undefined,
    random: () => 0.5,
  } as unknown as Deps;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('apply profile tools', () => {
  it('returns null, then merges patches', async () => {
    expect(await getApplyProfile(deps)).toBeNull();
    await upsertApplyProfile(deps, { fullName: 'Ada Lovelace', email: 'ada@x.test' });
    const merged = await upsertApplyProfile(deps, { city: 'Denver' });
    expect(merged).toMatchObject({ id: 'default', fullName: 'Ada Lovelace', email: 'ada@x.test', city: 'Denver' });
    expect(await getApplyProfile(deps)).toMatchObject({ city: 'Denver' });
  });

  it('rejects unknown keys at the schema and in the handler', async () => {
    for (const key of ['ssn', 'eeoGender']) {
      expect(applyProfileSchema.safeParse({ [key]: 'x' }).success).toBe(false);
      expect(await codeOf(() => upsertApplyProfile(deps, { [key]: 'x' } as never))).toBe('INVALID_INPUT');
    }
    expect(await getApplyProfile(deps)).toBeNull();
  });
});

describe('resolve_apply_draft', () => {
  const text = 'I like building reliable systems.';
  const queue = async (over: Record<string, unknown> = {}) => enqueueApplyDraftRequest(deps, enqueueInput(over) as never);

  it('refuses unhumanized text and leaves the request queued', async () => {
    const req = await queue();
    expect(await codeOf(() => resolveApplyDraft(deps, { requestId: req.id, text }))).toBe('HUMANIZER_REQUIRED');
    expect(deps.store.getApplyDraftRequest(req.id).status).toBe('queued');
  });

  it('moves humanized text to needs_review, never accepted', async () => {
    const req = await queue();
    recordHumanized(dir, [text]);
    const out = await resolveApplyDraft(deps, { requestId: req.id, text: `  ${text} ` });
    expect(out).toMatchObject({ status: 'needs_review', draft: text, humanized: true, needsReview: true });
    expect(out.error).toBeUndefined();
  });

  it('rejects text over maxLength', async () => {
    const req = await queue();
    const long = 'x'.repeat(201);
    recordHumanized(dir, [long]);
    expect(await codeOf(() => resolveApplyDraft(deps, { requestId: req.id, text: long }))).toBe('INVALID_INPUT');
    expect(deps.store.getApplyDraftRequest(req.id).status).toBe('queued');
  });

  it('rejects accepted and cancelled requests', async () => {
    recordHumanized(dir, [text]);
    for (const status of ['accepted', 'cancelled'] as const) {
      const req = await queue({ field: { id: `f_${status}`, label: 'L', type: 'textarea', required: false } });
      deps.store.resolveApplyDraftRequest(req.id, { status });
      expect(await codeOf(() => resolveApplyDraft(deps, { requestId: req.id, text }))).toBe('INVALID_INPUT');
      expect(await codeOf(() => failApplyDraft(deps, { requestId: req.id, error: 'late' }))).toBe('INVALID_INPUT');
      expect(deps.store.getApplyDraftRequest(req.id).status).toBe(status);
    }
  });

  it('reports NOT_FOUND for an unknown request', async () => {
    expect(await codeOf(() => resolveApplyDraft(deps, { requestId: 'drf_nope', text }))).toBe('NOT_FOUND');
    expect(await codeOf(() => failApplyDraft(deps, { requestId: 'drf_nope', error: 'x' }))).toBe('NOT_FOUND');
  });
});

describe('fail_apply_draft and listing', () => {
  it('marks failed with the error capped at 300 chars', async () => {
    const req = await enqueueApplyDraftRequest(deps, enqueueInput() as never);
    const failed = await failApplyDraft(deps, { requestId: req.id, error: 'e'.repeat(500) });
    expect(failed.status).toBe('failed');
    expect(failed.error).toHaveLength(300);
    expect(await listApplyDraftRequests(deps, { status: 'failed' })).toHaveLength(1);
    expect(await listApplyDraftRequests(deps, { status: 'queued' })).toHaveLength(0);
  });
});

describe('enqueue_apply_draft_request', () => {
  it('dedupes a live request for the same field and posting', async () => {
    const a = await enqueueApplyDraftRequest(deps, enqueueInput() as never);
    const b = await enqueueApplyDraftRequest(deps, enqueueInput() as never);
    expect(b.id).toBe(a.id);
    expect(await listApplyDraftRequests(deps, {})).toHaveLength(1);
    expect(a.constraints).toEqual({ factualOnly: true, noInvention: true, humanizeRequired: true, tone: 'concise_human' });
  });
});

describe('save_apply_application', () => {
  it('creates without an id, then updates with one', async () => {
    const created = await saveApplyApplication(deps, { company: 'Acme', roleTitle: 'PM', url: 'https://acme.test/job' });
    expect(created.status).toBe('drafting');
    const updated = await saveApplyApplication(deps, { id: created.id, company: 'Acme', roleTitle: 'PM', url: 'https://acme.test/job', status: 'ready_to_review', knockoutWarnings: ['needs visa'] });
    expect(updated).toMatchObject({ id: created.id, status: 'ready_to_review', knockoutWarnings: ['needs visa'] });
    expect(await listApplyApplications(deps, {})).toHaveLength(1);
    expect(await listApplyApplications(deps, { status: 'skipped' })).toHaveLength(0);
  });

  it('refuses a status outside the enum', async () => {
    expect(saveApplicationSchema.safeParse({ company: 'A', roleTitle: 'B', url: 'u', status: 'submitted' }).success).toBe(false);
    expect(await codeOf(() => saveApplyApplication(deps, { company: 'A', roleTitle: 'B', url: 'u', status: 'submitted' } as never))).toBe('INVALID_INPUT');
  });
});
