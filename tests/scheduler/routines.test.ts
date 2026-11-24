import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deps } from '../../src/deps.js';
import { buildRoutines, type DraftFn } from '../../src/scheduler/routines.js';
import { tickOnce } from '../../src/scheduler/runner.js';
import { Store } from '../../src/store/repository.js';
import { StateFile } from '../../src/store/state.js';
import type { InboxRow } from '../../src/browser/parsers.js';
import type { RoutineName, ScheduledTask, ThreadMessage } from '../../src/types.js';
import { recordHumanized } from '../../src/humanize/ledger.js';
import { withFullThreadRead } from '../helpers/thread-fakes.js';

let dir: string;
let clock: Date;
let deps: Deps;
let calls: string[];
let checkedBatches: string[][];
let relationships: Record<string, 'connected' | 'none'>;
let inbox: InboxRow[];
let threads: Record<string, ThreadMessage[]>;
let campaignId: string;

const set = (iso: string) => { clock = new Date(iso); };
const DAY = 86_400_000;
const GOOD_TEXT = 'Hi there, I saw your work on the platform team and would love to hear how you approach reliability. Open to a short chat sometime?';

const rawPerson = (slug: string) => ({
  profileSlug: slug, name: slug, headline: 'Engineer at Acme', company: 'Acme',
  profileUrl: `https://www.linkedin.com/in/${slug}/`, degree: 1 as const,
});

function addConnected(slug: string, status: 'requested' | 'connected' = 'connected') {
  const person = deps.store.upsertPerson(rawPerson(slug));
  deps.store.upsertTarget(campaignId, person.id, 50, { functionRelevance: 0, persona: 0, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 50 } as never);
  deps.store.setPersonRelationship(person.id, 'connected', 1);
  deps.store.updateTargetStatus(campaignId, person.id, status);
  return deps.store.getPerson(person.id);
}

function taskFor(routine: RoutineName, extra: { acknowledgedSideEffects?: ['marks_thread_read'] } = {}): ScheduledTask {
  return deps.store.createTask({ routine, schedule: { kind: 'daily', hour: 9, minute: 0 }, createdBy: 'claude', ...extra });
}

async function runTask(routine: RoutineName, draft: DraftFn = async () => GOOD_TEXT, extra: { acknowledgedSideEffects?: ['marks_thread_read'] } = {}) {
  const task = taskFor(routine, extra);
  set('2026-11-05T09:00:00.000Z');
  await tickOnce(deps, buildRoutines(deps, draft));
  const run = deps.store.raw().taskRuns.find((r) => r.taskId === task.id)!;
  return { task, run };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-routines-'));
  calls = [];
  checkedBatches = [];
  relationships = {};
  inbox = [];
  threads = {};
  set('2026-11-05T08:00:00.000Z');
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = {
    store,
    browser: withFullThreadRead({
      ensure: async () => ({ valid: true }),
      checkRelationship: async (slugs: string[]) => {
        calls.push('checkRelationship');
        checkedBatches.push([...slugs]);
        return slugs.map((slug) => ({ slug, relationship: relationships[slug] ?? 'none', degree: 1 }));
      },
      readInboxList: async () => { calls.push('readInboxList'); return inbox; },
      readThread: async (slug: string) => { calls.push(`readThread:${slug}`); return threads[slug] ?? []; },
      sendInvite: async () => { calls.push('sendInvite'); return { status: 'sent' }; },
      sendMessage: async () => { calls.push('sendMessage'); return { status: 'sent' }; },
    }) as never,
    media: {} as never,
    config: { dataDir: dir, jobhuntDir: dir, requireHumanizer: false } as never,
    now: () => clock,
    sleep: async () => undefined,
    random: () => 0.5,
  };
  deps.store.updateSettings({ timezone: 'UTC' });
  campaignId = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'Build.' }).id;
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('connection_review', () => {
  it('connection_review notifies with count of new acceptances', async () => {
    for (const slug of ['ann', 'bob']) {
      const person = deps.store.upsertPerson(rawPerson(slug));
      deps.store.upsertTarget(campaignId, person.id, 50, {} as never);
      deps.store.updateTargetStatus(campaignId, person.id, 'requested');
      relationships[slug] = 'connected';
    }
    const { run } = await runTask('connection_review');
    expect(run.status).toBe('ok');
    expect(run.summary).toMatch(/2 new/);
    expect(run.personIds).toHaveLength(2);
    const notes = deps.store.listNotifications();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ message: '2 new connections accepted', taskRunId: run.id });
  });

  it('connection_review with zero new acceptances creates no notification', async () => {
    const person = deps.store.upsertPerson(rawPerson('ann'));
    deps.store.upsertTarget(campaignId, person.id, 50, {} as never);
    deps.store.updateTargetStatus(campaignId, person.id, 'requested');
    const { run } = await runTask('connection_review');
    expect(run.status).toBe('ok');
    expect(deps.store.listNotifications()).toHaveLength(0);
  });
});

describe('connection_review rotation', () => {
  it('checks at most 10 pending targets per run, least recently verified first, and rotates', async () => {
    const slugs: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      const slug = `pend${String(i).padStart(2, '0')}`;
      slugs.push(slug);
      const person = deps.store.upsertPerson(rawPerson(slug));
      deps.store.upsertTarget(campaignId, person.id, 50, {} as never);
      deps.store.updateTargetStatus(campaignId, person.id, 'requested');
    }
    const task = taskFor('connection_review');
    const routines = buildRoutines(deps, async () => GOOD_TEXT);
    const summaries: string[] = [];
    for (const day of ['05', '06', '07']) {
      set(`2026-11-${day}T09:00:00.000Z`);
      await tickOnce(deps, routines);
      summaries.push(deps.store.raw().taskRuns.filter((r) => r.taskId === task.id).at(-1)!.summary ?? '');
    }
    expect(checkedBatches.map((b) => b.length)).toEqual([10, 10, 5]);
    const all = checkedBatches.flat();
    expect(new Set(all).size).toBe(25);
    expect([...all].sort()).toEqual([...slugs].sort());
    expect(summaries[0]).toMatch(/15 not checked this run/);
    expect(summaries[1]).toMatch(/5 not checked this run/);
    expect(deps.store.listPeople().every((p) => p.lastVerifiedAt !== undefined)).toBe(true);

    // Once everyone has been checked, the oldest-verified come round again first.
    set('2026-11-08T09:00:00.000Z');
    await tickOnce(deps, routines);
    expect(checkedBatches[3]).toEqual(checkedBatches[0]);
  });
});

describe('reply_review', () => {
  it('reply_review refuses to run when side effect not acknowledged', async () => {
    const task = taskFor('reply_review', { acknowledgedSideEffects: ['marks_thread_read'] });
    // The ack is removed behind the scheduler's back, as if the task were edited.
    const doc = deps.store.raw();
    doc.scheduledTasks.find((t) => t.id === task.id)!.acknowledgedSideEffects = [];
    deps.store.replaceAll(doc);
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, buildRoutines(deps, async () => GOOD_TEXT));
    const run = deps.store.raw().taskRuns.find((r) => r.taskId === task.id)!;
    expect(run.status).toBe('failed');
    expect(run.error).toMatch(/marks_thread_read/);
    expect(calls).toEqual([]);
  });

  it('reply_review opens deferred replies on the next run, then none', async () => {
    for (let i = 0; i < 12; i += 1) {
      const slug = `person${String(i).padStart(2, '0')}`;
      addConnected(slug);
      inbox.push({ name: slug, snippet: `reply ${i}`, direction: 'in', dateLabel: 'Nov 5', group: false });
      threads[slug] = [{ direction: 'out', text: 'hello' }, { direction: 'in', text: `reply ${i}` }];
    }
    const ack = { acknowledgedSideEffects: ['marks_thread_read'] as ['marks_thread_read'] };
    const task = taskFor('reply_review', ack);
    const routines = buildRoutines(deps, async () => GOOD_TEXT);
    const reads = () => calls.filter((c) => c.startsWith('readThread:'));
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routines);
    expect(reads()).toHaveLength(10);
    // The routine's guarded store refuses the sync, so it only notes the check and leaves `thread` alone.
    expect(deps.store.listPeople().filter((p) => p.threadCheckedAt !== undefined)).toHaveLength(10);
    expect(deps.store.listPeople().every((p) => p.thread === undefined)).toBe(true);
    set('2026-11-06T09:00:00.000Z');
    await tickOnce(deps, routines);
    expect(reads()).toHaveLength(12);
    expect(new Set(reads()).size).toBe(12);
    const people = deps.store.listPeople();
    expect(people.every((p) => p.threadCheckedAt !== undefined)).toBe(true);
    set('2026-11-07T09:00:00.000Z');
    await tickOnce(deps, routines);
    expect(reads()).toHaveLength(12);
    const runs = deps.store.raw().taskRuns.filter((r) => r.taskId === task.id);
    expect(runs.map((r) => r.personIds.length)).toEqual([10, 2, 0]);
    expect(runs.every((r) => r.status === 'ok')).toBe(true);
  });

  it('reply_review caps threads at 10', async () => {
    for (let i = 0; i < 12; i += 1) {
      const slug = `person${String(i).padStart(2, '0')}`;
      addConnected(slug);
      inbox.push({ name: slug, snippet: `secret reply text ${i}`, direction: 'in', dateLabel: 'Nov 5', group: false });
      threads[slug] = [{ direction: 'out', text: 'hello' }, { direction: 'in', text: `secret reply text ${i}` }];
    }
    const { run } = await runTask('reply_review', async () => GOOD_TEXT, { acknowledgedSideEffects: ['marks_thread_read'] });
    expect(run.status).toBe('ok');
    expect(calls.filter((c) => c.startsWith('readThread:'))).toHaveLength(10);
    expect(run.personIds).toHaveLength(10);
    expect(run.summary).not.toMatch(/secret/);
    expect(deps.store.listNotifications()[0]?.message).toBe('10 replies need your review');
  });
});

describe('draft_generation', () => {
  it('draft_generation saves an approval draft, sends nothing, notifies', async () => {
    const dana = addConnected('dana');
    const draft = vi.fn<DraftFn>(async () => GOOD_TEXT);
    const { run } = await runTask('draft_generation', draft);
    expect(run.status).toBe('ok');
    expect(draft).toHaveBeenCalledWith(dana.id, 'first_message');
    const approvals = deps.store.listApprovals();
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ kind: 'message', payload: { personId: dana.id, text: GOOD_TEXT } });
    expect(approvals[0]!.usedAt).toBeUndefined();
    expect(run.draftIds).toEqual([approvals[0]!.id]);
    expect(deps.store.raw().interactions.filter((i) => i.type === 'message_sent')).toHaveLength(0);
    expect(calls).not.toContain('sendMessage');
    const notes = deps.store.listNotifications();
    expect(notes).toEqual([expect.objectContaining({ message: '1 draft is ready for your review', taskRunId: run.id })]);
  });

  it('draft_generation skips people who already have a live approval', async () => {
    addConnected('dana');
    const draft = vi.fn<DraftFn>(async () => GOOD_TEXT);
    await runTask('draft_generation', draft);
    expect(draft).toHaveBeenCalledTimes(1);
    const task = deps.store.listTasks()[0]!;
    const run = deps.store.raw().taskRuns[0]!;
    const again = await buildRoutines(deps, draft).draft_generation({ deps, task, run, now: clock });
    expect(draft).toHaveBeenCalledTimes(1);
    expect(again.draftIds).toEqual([]);
    expect(again.notify).toBeUndefined();
  });

  it('draft_generation does not re-draft a person whose prepared draft is still unsent, until it is cleared', async () => {
    const dana = addConnected('dana');
    const draft = vi.fn<DraftFn>(async () => GOOD_TEXT);
    const routines = buildRoutines(deps, draft);
    const task = taskFor('draft_generation');
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routines);
    expect(draft).toHaveBeenCalledTimes(1);
    const run = deps.store.raw().taskRuns.find((r) => r.taskId === task.id)!;

    // The next day the draft was still never sent or cleared.
    set('2026-11-06T09:00:00.000Z');
    const next = await routines.draft_generation({ deps, task, run, now: clock });
    expect(draft).toHaveBeenCalledTimes(1);
    expect(next.draftIds).toEqual([]);
    expect(next.notify).toBeUndefined();

    // Clearing the draft makes the person eligible again.
    set('2026-11-06T09:05:00.000Z');
    deps.store.appendInteraction({ type: 'draft_cleared', personId: dana.id, campaignId });
    set('2026-11-06T09:10:00.000Z');
    const again = await routines.draft_generation({ deps, task, run, now: clock });
    expect(draft).toHaveBeenCalledTimes(2);
    expect(again.draftIds).toHaveLength(1);
    expect(again.notify).toBe('1 draft is ready for your review');
  });

  it('draft_generation drafts a first message for someone whose only unsent draft is an old invite note', async () => {
    const dana = addConnected('dana');
    deps.store.appendInteraction({ type: 'invite_prepared', personId: dana.id, campaignId, text: 'note', at: new Date(clock.getTime() - 5 * DAY) });
    deps.store.appendInteraction({ type: 'accept_detected', personId: dana.id, campaignId });
    const draft = vi.fn<DraftFn>(async () => GOOD_TEXT);
    await runTask('draft_generation', draft);
    expect(draft).toHaveBeenCalledTimes(1);
  });

  it('draft_generation skips someone with an unsent prepared message', async () => {
    const dana = addConnected('dana');
    deps.store.appendInteraction({ type: 'message_prepared', personId: dana.id, campaignId, text: GOOD_TEXT, at: new Date(clock.getTime() - 1 * DAY) });
    const draft = vi.fn<DraftFn>(async () => GOOD_TEXT);
    await runTask('draft_generation', draft);
    expect(draft).not.toHaveBeenCalled();
  });

  it('draft_generation counts only newly created drafts in its notification', async () => {
    const old = addConnected('old');
    addConnected('fresh');
    deps.store.appendInteraction({ type: 'message_prepared', personId: old.id, campaignId, text: GOOD_TEXT, at: new Date(clock.getTime() - 3 * DAY) });
    const draft = vi.fn<DraftFn>(async () => GOOD_TEXT);
    const { run } = await runTask('draft_generation', draft);
    expect(draft).toHaveBeenCalledTimes(1);
    expect(draft).not.toHaveBeenCalledWith(old.id, expect.anything());
    expect(run.draftIds).toHaveLength(1);
    expect(deps.store.listNotifications()[0]?.message).toBe('1 draft is ready for your review');
  });

  it('draft_generation re-drafts a follow-up once the earlier draft was sent', async () => {
    const ann = addConnected('ann');
    deps.store.appendInteraction({ type: 'message_prepared', personId: ann.id, campaignId, text: GOOD_TEXT, at: new Date(clock.getTime() - 11 * DAY) });
    deps.store.updateTargetStatus(campaignId, ann.id, 'messaged');
    deps.store.appendInteraction({ type: 'message_sent', personId: ann.id, campaignId, text: 'hi', at: new Date(clock.getTime() - 10 * DAY) });
    const draft = vi.fn<DraftFn>(async () => GOOD_TEXT);
    const { run } = await runTask('draft_generation', draft);
    expect(draft).toHaveBeenCalledWith(ann.id, 'follow_up');
    expect(run.draftIds).toHaveLength(1);
  });

  it('draft_generation caps at 5 and survives one failing draft', async () => {
    for (let i = 0; i < 8; i += 1) addConnected(`p${i}`);
    let n = 0;
    const draft: DraftFn = async () => {
      n += 1;
      if (n === 2) throw new Error('cli exploded');
      return `${GOOD_TEXT} Variation ${n}.`;
    };
    const { run } = await runTask('draft_generation', draft);
    expect(run.status).toBe('ok');
    expect(run.draftIds).toHaveLength(5);
    expect(n).toBe(6);
    expect(run.summary).toMatch(/1 skipped/);
    expect(deps.store.listNotifications()[0]?.message).toBe('5 drafts are ready for your review');
  });

  it('draft_generation skips a draft that is not in the humanizer ledger and creates no approval', async () => {
    deps.config = { dataDir: dir, jobhuntDir: dir, requireHumanizer: true } as never;
    addConnected('a1');
    const { run } = await runTask('draft_generation', async () => GOOD_TEXT);
    expect(run.draftIds ?? []).toHaveLength(0);
    expect(run.summary).toMatch(/1 skipped \(HUMANIZER_REQUIRED x1\)/);
    expect(deps.store.listApprovals()).toHaveLength(0);
  });

  it('draft_generation saves a draft that is in the humanizer ledger', async () => {
    deps.config = { dataDir: dir, jobhuntDir: dir, requireHumanizer: true } as never;
    addConnected('a1');
    recordHumanized(dir, [GOOD_TEXT]);
    const { run } = await runTask('draft_generation', async () => GOOD_TEXT);
    expect(run.draftIds).toHaveLength(1);
    expect(deps.store.listApprovals()).toHaveLength(1);
  });

  it('draft_generation skips a validation failure, counts it by code, and keeps going', async () => {
    addConnected('a1');
    addConnected('a2');
    const draft: DraftFn = async (personId) => (personId === deps.store.getPersonBySlug('a1')!.id ? 'Hello [name], fun chat?' : GOOD_TEXT);
    const { run } = await runTask('draft_generation', draft);
    expect(run.status).toBe('ok');
    expect(run.draftIds).toHaveLength(1);
    expect(run.summary).toMatch(/1 skipped \(\w+ x1\)/);
    expect(run.summary).not.toMatch(/\[name\]/);
    const markers = deps.store.raw().interactions.filter((i) => i.type === 'note' && i.text?.startsWith('scheduler: draft skipped'));
    expect(markers).toHaveLength(1);
    expect(markers[0]!.text).not.toMatch(/\[name\]/);
  });

  it('draft_generation rotates past failing people for 24h, then retries them', async () => {
    for (let i = 0; i < 10; i += 1) addConnected(`bad${String(i).padStart(2, '0')}`);
    const bad = new Set(deps.store.listPeople().map((p) => p.id));
    const draft = vi.fn<DraftFn>(async (personId) => (bad.has(personId) ? 'Hi [name]' : GOOD_TEXT));
    const task = taskFor('draft_generation');
    const routines = buildRoutines(deps, draft);
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routines);
    expect(draft).toHaveBeenCalledTimes(10);
    const first = deps.store.raw().taskRuns.find((r) => r.taskId === task.id)!;
    expect(first.draftIds).toEqual([]);
    expect(deps.store.listNotifications()).toHaveLength(0);

    const good = addConnected('good');
    // The approval window is short, so use the routine directly at +1h (inside the 24h skip window).
    set('2026-11-05T10:00:00.000Z');
    const second = await routines.draft_generation({ deps, task, run: first, now: clock });
    expect(draft).toHaveBeenCalledTimes(11);
    expect(draft).toHaveBeenLastCalledWith(good.id, 'first_message');
    expect(second.draftIds).toHaveLength(1);

    set('2026-11-06T09:30:00.000Z');
    const third = await routines.draft_generation({ deps, task, run: first, now: clock });
    // Markers aged out: the failed people are attempted again (10-attempt cap), good has a live-or-expired approval.
    expect(draft.mock.calls.slice(11).some(([id]) => bad.has(id))).toBe(true);
    expect(draft.mock.calls.length - 11).toBeLessThanOrEqual(10);
    expect(third.draftIds.length).toBeLessThanOrEqual(5);
  });

  it('draft_generation makes at most 10 attempts per run', async () => {
    for (let i = 0; i < 15; i += 1) addConnected(`c${String(i).padStart(2, '0')}`);
    const draft = vi.fn<DraftFn>(async () => { throw new Error('nope'); });
    const { run } = await runTask('draft_generation', draft);
    expect(draft).toHaveBeenCalledTimes(10);
    expect(run.summary).toMatch(/10 skipped \(DRAFT_FAILED x10\)/);
  });

  it('draft_generation drafts a due follow-up', async () => {
    const ann = addConnected('ann');
    deps.store.updateTargetStatus(campaignId, ann.id, 'messaged');
    deps.store.appendInteraction({ type: 'message_sent', personId: ann.id, campaignId, text: 'hi', at: new Date(clock.getTime() - 10 * DAY) });
    const draft = vi.fn<DraftFn>(async () => GOOD_TEXT);
    const { run } = await runTask('draft_generation', draft);
    expect(draft).toHaveBeenCalledWith(ann.id, 'follow_up');
    expect(run.draftIds).toHaveLength(1);
    expect(deps.store.listApprovals()[0]!.payload.stage).toBe('follow_up');
  });
});

describe('follow_up_review', () => {
  it('follow_up_review caps personIds at 25', async () => {
    for (let i = 0; i < 30; i += 1) {
      const person = addConnected(`f${i}`);
      deps.store.updateTargetStatus(campaignId, person.id, 'messaged');
      deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId, text: 'hi', at: new Date(clock.getTime() - 10 * DAY) });
    }
    const { run } = await runTask('follow_up_review');
    expect(run.status).toBe('ok');
    expect(run.personIds).toHaveLength(25);
    expect(run.summary).toMatch(/30/);
    expect(deps.store.listNotifications()[0]?.message).toMatch(/30/);
    expect(calls).toEqual([]);
  });
});

describe('pre-existing duplicate enabled tasks', () => {
  it('both run and advance through the real runner; re-enabling a disabled duplicate is still rejected', async () => {
    const a = taskFor('daily_briefing');
    const b = deps.store.createTask({ routine: 'daily_briefing', schedule: { kind: 'daily', hour: 9, minute: 0 }, createdBy: 'muse', enabled: false });
    // State written before the one-enabled-per-routine rule existed.
    deps.store.update((doc) => { doc.scheduledTasks.find((t) => t.id === b.id)!.enabled = true; });
    const dis = deps.store.createTask({ routine: 'daily_briefing', schedule: { kind: 'daily', hour: 9, minute: 0 }, createdBy: 'muse', enabled: false });
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, buildRoutines(deps, async () => GOOD_TEXT));
    const runs = deps.store.raw().taskRuns;
    expect(runs.filter((r) => r.taskId === a.id && r.status === 'ok')).toHaveLength(1);
    expect(runs.filter((r) => r.taskId === b.id && r.status === 'ok')).toHaveLength(1);
    for (const id of [a.id, b.id]) {
      const t = deps.store.listTasks().find((x) => x.id === id)!;
      expect(t.nextRunAt > '2026-11-05T09:00:00.000Z').toBe(true);
    }
    expect(() => deps.store.updateTask(dis.id, { enabled: true })).toThrow(/enabled daily_briefing task already exists/);
  });
});

describe('daily_briefing', () => {
  it('daily_briefing reports failed runs from the last day', async () => {
    const other = deps.store.createTask({ routine: 'connection_review', schedule: { kind: 'daily', hour: 1, minute: 0 }, createdBy: 'claude' });
    const failed = deps.store.startRun({ taskId: other.id, idempotencyKey: 'k-recent' });
    deps.store.finishRun(failed.id, { status: 'failed', error: 'boom' });
    const old = deps.store.startRun({ taskId: other.id, idempotencyKey: 'k-old' });
    deps.store.finishRun(old.id, { status: 'failed', error: 'old boom' });
    const doc = deps.store.raw();
    doc.taskRuns.find((r) => r.id === old.id)!.startedAt = new Date(clock.getTime() - 3 * DAY).toISOString();
    deps.store.replaceAll(doc);
    const { run } = await runTask('daily_briefing');
    expect(run.status).toBe('ok');
    expect(run.summary).toMatch(/1 failed or delayed run/);
    expect(run.summary).toMatch(/0\/\d+ invites/);
    const notes = deps.store.listNotifications();
    expect(notes).toHaveLength(1);
    expect(notes[0]!.message).toMatch(/1 failed or delayed run/);
    expect(calls).toEqual([]);
  });
});
