import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  appendChange,
  MAX_LOGGED_VALUE_BYTES,
  diffState,
  readChanges,
  summarize,
  type ChangeEntry,
} from '../../../src/agent/chat/change-log.js';
import { defaultState } from '../../../src/store/state.js';
import { SqliteStateStore } from '../../../src/store/sqlite-state.js';
import { Store } from '../../../src/store/repository.js';
import type { Job } from '../../../src/types.js';

const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-changes-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) {
    const dir = dirs.pop()!;
    try { fs.chmodSync(dir, 0o700); } catch { /* already gone */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function job(over: Partial<Job> = {}): Job {
  return {
    id: 'job_1', postingId: 'p1', title: 'Robotics Engineer', company: 'Acme Robotics', location: 'Remote',
    workplaceType: 'remote', url: 'https://example.com/1', postedText: '1d', postedAt: null, status: 'applied',
    firstSeenAt: '2026-01-01T00:00:00Z', lastSeenAt: '2026-01-01T00:00:00Z', ...over,
  } as Job;
}

function entry(over: Partial<ChangeEntry> = {}): ChangeEntry {
  return {
    callId: 'c1', phase: 'start', at: '2026-11-24T10:00:00.000Z', chatId: 'chat1', runId: 'run1',
    model: 'm/x', tool: 'set_job_status', kind: 'write', args: { jobId: 'job_1', status: 'phone_screen' },
    ...over,
  };
}

const KEY = 'sk-or-v1-supersecretkey';

describe('appendChange', () => {
  it('writes one JSON line per call to chat-changes.log with mode 0600', () => {
    const dir = tempDir();
    appendChange(dir, entry());
    appendChange(dir, entry({ phase: 'end', outcome: 'ok' }));
    const file = path.join(dir, 'chat-changes.log');
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!).phase).toBe('start');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('hides identity and status answers in args and in profile changes', () => {
    const dir = tempDir();
    appendChange(dir, entry({
      tool: 'upsert_apply_profile', phase: 'end', args: { fullName: 'Ada', disability: 'No', race: 'Black' },
      changes: [
        { path: 'applyProfiles.default.disability', before: undefined, after: 'No' },
        { path: 'applyProfiles.default.fullName', before: undefined, after: 'Ada' },
      ],
    }));
    const text = fs.readFileSync(path.join(dir, 'chat-changes.log'), 'utf8');
    expect(text).not.toContain('Black');
    expect(text).toContain('Ada');
    const [saved] = readChanges(dir);
    expect(saved!.args).toEqual({ fullName: 'Ada', disability: '[private]', race: '[private]' });
    expect(saved!.changes).toEqual([
      { path: 'applyProfiles.default.disability', after: '[private]' },
      { path: 'applyProfiles.default.fullName', after: 'Ada' },
    ]);
  });

  it('hides private answers inside a whole profile record that was created or deleted', () => {
    const dir = tempDir();
    appendChange(dir, entry({
      phase: 'end', changes: [{ path: 'applyProfiles.default', before: undefined, after: { id: 'default', fullName: 'Ada', gender: 'Male', race: 'Black' } }],
    }));
    const text = fs.readFileSync(path.join(dir, 'chat-changes.log'), 'utf8');
    expect(text).not.toContain('Male');
    expect(text).not.toContain('Black');
    expect(text).toContain('Ada');
  });

  it('hides private answers at the list path and under a profile id that contains a dot', () => {
    const dir = tempDir();
    appendChange(dir, entry({
      phase: 'end',
      changes: [
        { path: 'applyProfiles', before: [], after: [{ id: 'a', fullName: 'Ada', race: 'Black' }] },
        { path: 'applyProfiles.my.id.race', before: 'Black', after: 'Asian' },
        { path: 'applyProfiles.my.id.fullName', before: 'Ada', after: 'Ada L' },
      ],
    }));
    const text = fs.readFileSync(path.join(dir, 'chat-changes.log'), 'utf8');
    expect(text).not.toContain('Black');
    expect(text).not.toContain('Asian');
    expect(text).toContain('Ada L');
  });

  it('hides private answers nested in args', () => {
    const dir = tempDir();
    appendChange(dir, entry({ tool: 'import_data', args: { data: { state: { applyProfiles: [{ id: 'default', gender: 'female', fullName: 'Ada' }] } } } }));
    const text = fs.readFileSync(path.join(dir, 'chat-changes.log'), 'utf8');
    expect(text).not.toContain('female');
    expect(text).toContain('Ada');
  });

  it('creates a missing data dir with mode 0700', () => {
    const dir = path.join(tempDir(), 'nested');
    appendChange(dir, entry());
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
  });

  it('appends and never rewrites earlier lines', () => {
    const dir = tempDir();
    appendChange(dir, entry({ callId: 'a' }));
    const first = fs.readFileSync(path.join(dir, 'chat-changes.log'), 'utf8');
    appendChange(dir, entry({ callId: 'b' }));
    expect(fs.readFileSync(path.join(dir, 'chat-changes.log'), 'utf8').startsWith(first)).toBe(true);
  });

  it.skipIf(process.getuid?.() === 0)('throws when the directory is read-only', () => {
    const dir = tempDir();
    fs.chmodSync(dir, 0o500);
    expect(() => appendChange(dir, entry())).toThrow();
  });

  it('throws when the log path cannot be written', () => {
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, 'chat-changes.log'));
    expect(() => appendChange(dir, entry())).toThrow();
  });

  it('stores the key as [key] in args, reason and summary', () => {
    const dir = tempDir();
    appendChange(
      dir,
      entry({
        args: { note: `use ${KEY} here`, nested: [{ k: KEY }] },
        reason: `leaked ${KEY}`,
        summary: `did ${KEY}`,
        changes: [{ path: 'jobs.job_1.notes', before: null, after: KEY }],
      }),
      [KEY],
    );
    const raw = fs.readFileSync(path.join(dir, 'chat-changes.log'), 'utf8');
    expect(raw).not.toContain(KEY);
    const stored = JSON.parse(raw.trim());
    expect(stored.args.note).toBe('use [key] here');
    expect(stored.args.nested[0].k).toBe('[key]');
    expect(stored.reason).toBe('leaked [key]');
    expect(stored.summary).toBe('did [key]');
    expect(stored.changes[0].after).toBe('[key]');
  });

  it('scrubs a key that only appears once JSON-escaped', () => {
    const dir = tempDir();
    const tricky = 'ab"cd\\ef';
    appendChange(dir, entry({ args: { text: `x ${tricky} y` } }), [tricky]);
    const raw = fs.readFileSync(path.join(dir, 'chat-changes.log'), 'utf8');
    expect(raw).not.toContain('ab\\"cd');
    expect(JSON.parse(raw.trim()).args.text).toBe('x [key] y');
  });

  it('ignores empty secrets', () => {
    const dir = tempDir();
    appendChange(dir, entry({ args: { a: 'keep' } }), ['']);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'chat-changes.log'), 'utf8').trim()).args.a).toBe('keep');
  });

  it('throws on args that cannot be serialized, instead of logging nothing', () => {
    const dir = tempDir();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => appendChange(dir, entry({ args: circular }))).toThrow();
  });
});

describe('readChanges', () => {
  it('merges the start and end of a call, newest first', () => {
    const dir = tempDir();
    appendChange(dir, entry({ callId: 'a', at: '2026-11-24T10:00:00.000Z' }));
    appendChange(dir, entry({ callId: 'a', phase: 'end', at: '2026-11-24T10:00:01.000Z', outcome: 'ok', summary: 'Moved', changes: [{ path: 'jobs.job_1.status', before: 'applied', after: 'phone_screen' }] }));
    appendChange(dir, entry({ callId: 'b', at: '2026-11-24T11:00:00.000Z' }));
    const out = readChanges(dir);
    expect(out.map((e) => e.callId)).toEqual(['b', 'a']);
    const a = out[1]!;
    expect(a.outcome).toBe('ok');
    expect(a.summary).toBe('Moved');
    expect(a.args).toEqual({ jobId: 'job_1', status: 'phone_screen' });
    expect(a.changes).toHaveLength(1);
    // a call with a start and no end is still visible: the tool may have run
    expect(out[0]!.outcome).toBeUndefined();
  });

  it('keeps a refused call that has only an end line', () => {
    const dir = tempDir();
    appendChange(dir, entry({ callId: 'r', phase: 'end', outcome: 'refused', reason: 'denied tool' }));
    const out = readChanges(dir);
    expect(out).toHaveLength(1);
    expect(out[0]!.outcome).toBe('refused');
  });

  it('filters by chatId and applies limit', () => {
    const dir = tempDir();
    appendChange(dir, entry({ callId: 'a', chatId: 'one', at: '2026-11-24T10:00:00.000Z' }));
    appendChange(dir, entry({ callId: 'b', chatId: 'two', at: '2026-11-24T10:01:00.000Z' }));
    appendChange(dir, entry({ callId: 'c', chatId: 'one', at: '2026-11-24T10:02:00.000Z' }));
    expect(readChanges(dir, { chatId: 'one' }).map((e) => e.callId)).toEqual(['c', 'a']);
    expect(readChanges(dir, { limit: 1 }).map((e) => e.callId)).toEqual(['c']);
  });

  it('returns an empty list when there is no log', () => {
    expect(readChanges(tempDir())).toEqual([]);
  });

  it('skips a torn or garbage line and still reads the rest', () => {
    const dir = tempDir();
    appendChange(dir, entry({ callId: 'a' }));
    fs.appendFileSync(path.join(dir, 'chat-changes.log'), '{"callId":"torn","pha');
    expect(readChanges(dir).map((e) => e.callId)).toEqual(['a']);
  });

  it('a later append after a torn line is still readable', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'chat-changes.log'), '{"callId":"torn","pha');
    appendChange(dir, entry({ callId: 'after' }));
    expect(readChanges(dir).map((e) => e.callId)).toEqual(['after']);
  });
});

describe('diffState', () => {
  it('reports a job status change and ignores untouched fields', () => {
    const before = defaultState();
    before.jobs = [job()];
    const after = structuredClone(before);
    after.jobs[0]!.status = 'phone_screen';
    expect(diffState(before, after)).toEqual([{ path: 'jobs.job_1.status', before: 'applied', after: 'phone_screen' }]);
  });

  it('returns nothing for identical states', () => {
    const s = defaultState();
    s.jobs = [job()];
    expect(diffState(s, structuredClone(s))).toEqual([]);
  });

  it('handles added and removed records without throwing', () => {
    const before = defaultState();
    before.jobs = [job({ id: 'job_1' })];
    const after = defaultState();
    after.jobs = [job({ id: 'job_2' })];
    const diff = diffState(before, after);
    expect(diff).toContainEqual({ path: 'jobs.job_1', before: expect.objectContaining({ id: 'job_1' }), after: undefined });
    expect(diff).toContainEqual({ path: 'jobs.job_2', before: undefined, after: expect.objectContaining({ id: 'job_2' }) });
  });

  it('reports an added field and a removed field on a record', () => {
    const before = defaultState();
    before.jobs = [job({ notes: 'old' })];
    const after = structuredClone(before);
    delete after.jobs[0]!.notes;
    after.jobs[0]!.interviewAt = '2026-12-01T10:00:00Z';
    const diff = diffState(before, after);
    expect(diff).toContainEqual({ path: 'jobs.job_1.notes', before: 'old', after: undefined });
    expect(diff).toContainEqual({ path: 'jobs.job_1.interviewAt', before: undefined, after: '2026-12-01T10:00:00Z' });
  });

  it('keys targets by campaign and person, and covers profile and settings', () => {
    const before = defaultState();
    before.targets = [{ campaignId: 'c1', personId: 'p1', score: 1, scoreBreakdown: {} as never, status: 'queued' as never, updatedAt: 't' }];
    const after = structuredClone(before);
    after.targets[0]!.status = 'skipped' as never;
    after.settings = { ...after.settings, dailyInviteCap: 99 } as never;
    const diff = diffState(before, after);
    expect(diff).toContainEqual({ path: 'targets.c1:p1.status', before: 'queued', after: 'skipped' });
    expect(diff.some((c) => c.path === 'settings.dailyInviteCap')).toBe(true);
  });

  it('audits the apply collections', () => {
    const before = defaultState();
    before.applyProfiles = [{ id: 'default', fullName: 'Ada', updatedAt: '2026-12-08T00:00:00.000Z' }];
    before.applyApplications = [{
      id: 'app_1', company: 'Acme', roleTitle: 'Engineer', url: 'https://example.com/1', status: 'drafting',
      answers: [], knockoutWarnings: [], createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z',
    }];
    const after = structuredClone(before);
    after.applyProfiles[0]!.fullName = 'Ada Lovelace';
    after.applyApplications[0]!.status = 'ready_to_review';
    after.applyDraftRequests = [{
      id: 'drf_1', fieldId: 'fld_1', fieldLabel: 'Why us?', fieldType: 'textarea', required: true,
      job: { title: 'Engineer', company: 'Acme', url: 'https://example.com/1', jdSnippet: 'Build things.' },
      context: { profileFacts: [], resumeBullets: [] },
      constraints: { factualOnly: true, noInvention: true, humanizeRequired: true, tone: 'concise_human' },
      status: 'queued', createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z',
    }];
    const diff = diffState(before, after);
    expect(diff.map((c) => c.path).sort()).toEqual([
      'applyApplications.app_1.status',
      'applyDraftRequests.drf_1',
      'applyProfiles.default.fullName',
    ]);
  });
});

describe('summarize', () => {
  it('describes a job status move from the diff', () => {
    const before = defaultState();
    before.jobs = [job()];
    const after = structuredClone(before);
    after.jobs[0]!.status = 'phone_screen';
    const changes = diffState(before, after);
    expect(summarize('set_job_status', { jobId: 'job_1', status: 'phone_screen' }, '', changes, after)).toBe(
      'Moved Acme Robotics from Applied to Phone screen',
    );
  });

  it('names the job by id when no state is passed', () => {
    const changes = [{ path: 'jobs.job_1.status', before: 'applied', after: 'offer' }];
    expect(summarize('set_job_status', {}, '', changes)).toBe('Moved job job_1 from Applied to Offer');
  });

  it('falls back to the tool name and the number of changed fields', () => {
    const changes = [
      { path: 'people.p1.notes', before: undefined, after: 'x' },
      { path: 'people.p1.lastSeenAt', before: 'a', after: 'b' },
    ];
    expect(summarize('set_person_note', {}, '', changes)).toBe('set_person_note changed 2 fields');
    expect(summarize('set_person_note', {}, '', [changes[0]!])).toBe('set_person_note changed 1 field');
    expect(summarize('prepare_message', {}, 'drafted', [])).toBe('prepare_message made no stored changes');
  });
});

describe('diffState bounds', () => {
  it('replaces a large array field with a small marker', () => {
    const before = defaultState();
    before.jobs = [job({ history: [{ status: 'new', at: '2026-01-01T00:00:00Z' }] })];
    const after = structuredClone(before);
    after.jobs[0]!.history = Array.from({ length: 200 }, (_, i) => ({ status: 'applied' as const, at: `2026-01-01T00:00:${i}Z` }));
    const diff = diffState(before, after);
    expect(diff).toHaveLength(1);
    expect(diff[0]!.path).toBe('jobs.job_1.history');
    expect(diff[0]!.before).toEqual(before.jobs[0]!.history);
    expect(diff[0]!.after).toEqual({ truncated: true, bytes: expect.any(Number) });
    expect(JSON.stringify(diff).length).toBeLessThan(MAX_LOGGED_VALUE_BYTES);
  });

  it('bounds a whole added record and a long string', () => {
    const before = defaultState();
    const after = defaultState();
    after.jobs = [job({ description: 'x'.repeat(10_000) })];
    const diff = diffState(before, after);
    expect(diff[0]!.after).toEqual({ truncated: true, bytes: expect.any(Number) });
    const longNote = structuredClone(after);
    longNote.jobs[0]!.notes = 'n'.repeat(5000);
    const noteDiff = diffState(after, longNote);
    expect(noteDiff[0]!.after).toEqual({ truncated: true, bytes: expect.any(Number) });
  });

  it('logs a small field intact', () => {
    const before = defaultState();
    before.jobs = [job()];
    const after = structuredClone(before);
    after.jobs[0]!.notes = 'referred by Dana';
    after.jobs[0]!.history = [{ status: 'applied', at: '2026-01-01T00:00:00Z' }];
    expect(diffState(before, after)).toEqual([
      { path: 'jobs.job_1.notes', before: undefined, after: 'referred by Dana' },
      { path: 'jobs.job_1.history', before: undefined, after: [{ status: 'applied', at: '2026-01-01T00:00:00Z' }] },
    ]);
  });
});

describe('summarize with real repository mutations', () => {
  function setup(): { store: Store; dir: string; id: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-changes-store-'));
    dirs.push(dir);
    const store = new Store({ stateFile: new SqliteStateStore(path.join(dir, 'state.db')), now: () => new Date('2026-10-19T12:00:00Z') });
    const { job: created } = store.upsertJob({
      postingId: '1', title: 'Robotics Engineer', company: 'Acme Robotics', location: 'Remote',
      workplaceType: 'remote', url: 'https://example.com/1', postedText: '1d', postedAt: null,
    });
    store.setJobStatus(created.id, 'applied');
    return { store, dir, id: created.id };
  }

  it('summarizes a real set_job_status that also changes history and notes', () => {
    const { store, id } = setup();
    const before = structuredClone(store.raw());
    store.setJobStatus(id, 'phone_screen', 'recruiter called');
    const after = structuredClone(store.raw());
    const changes = diffState(before, after);
    expect(changes.length).toBeGreaterThan(1);
    expect(changes.map((c) => c.path)).toEqual(expect.arrayContaining([`jobs.${id}.status`, `jobs.${id}.history`, `jobs.${id}.notes`]));
    expect(summarize('set_job_status', { jobId: id, status: 'phone_screen' }, '', changes, after)).toBe(
      'Moved Acme Robotics from Applied to Phone screen',
    );
  });

  it('summarizes a real reject and restore, including the archived campaign', () => {
    const { store, id } = setup();
    store.addCampaignForJob(id);
    const beforeReject = structuredClone(store.raw());
    store.setJobStatus(id, 'rejected');
    const afterReject = structuredClone(store.raw());
    const rejectChanges = diffState(beforeReject, afterReject);
    expect(rejectChanges.some((c) => c.path.startsWith('campaigns.'))).toBe(true);
    expect(summarize('set_job_status', {}, '', rejectChanges, afterReject)).toBe('Moved Acme Robotics from Applied to Rejected');

    store.restoreJob(id);
    const afterRestore = structuredClone(store.raw());
    const restoreChanges = diffState(afterReject, afterRestore);
    expect(restoreChanges.length).toBeGreaterThan(1);
    expect(summarize('restore_job', {}, '', restoreChanges, afterRestore)).toBe('Moved Acme Robotics from Rejected to Applied');
  });
});

describe('readChanges errors', () => {
  it('rethrows a read failure that is not a missing file', () => {
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, 'chat-changes.log'));
    expect(() => readChanges(dir)).toThrow();
  });

  it('skips lines missing at, chatId or callId', () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'chat-changes.log'),
      [
        JSON.stringify({ callId: 'x', phase: 'start', chatId: 'c' }),
        JSON.stringify({ callId: 'y', phase: 'start', at: 't' }),
        JSON.stringify({ phase: 'start', at: 't', chatId: 'c' }),
        '',
      ].join('\n'),
    );
    expect(readChanges(dir)).toEqual([]);
  });
});
