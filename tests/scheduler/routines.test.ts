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

let dir: string;
let clock: Date;
let deps: Deps;
let calls: string[];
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
  relationships = {};
  inbox = [];
  threads = {};
  set('2026-11-05T08:00:00.000Z');
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = {
    store,
    browser: {
      ensure: async () => ({ valid: true }),
      checkRelationship: async (slugs: string[]) => {
        calls.push('checkRelationship');
        return slugs.map((slug) => ({ slug, relationship: relationships[slug] ?? 'none', degree: 1 }));
      },
      readInboxList: async () => { calls.push('readInboxList'); return inbox; },
      readThread: async (slug: string) => { calls.push(`readThread:${slug}`); return threads[slug] ?? []; },
      sendInvite: async () => { calls.push('sendInvite'); return { status: 'sent' }; },
      sendMessage: async () => { calls.push('sendMessage'); return { status: 'sent' }; },
    } as never,
    media: {} as never,
    config: { dataDir: dir } as never,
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
