import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';
import { createDashboardActions, textHash } from '../../src/dashboard/actions-impl.js';
import { AppError } from '../../src/errors.js';
import { withFullThreadRead } from '../helpers/thread-fakes.js';
import type { ThreadMessage } from '../../src/types.js';
import type { ClaudeRunner } from '../../src/agent/claude-draft.js';
import { isHumanized } from '../../src/humanize/ledger.js';

let dir: string;
let deps: Deps;
let clock: Date;
let reads: string[];
let thread: ThreadMessage[];
let readError: Error | null;
let prompts: string[];
let savedAtClaudeCall: unknown;
let runner: ClaudeRunner;
let personId: string;
let campaignId: string;
let hold: Promise<void> | null;

const goodAnswer = JSON.stringify({ draft: 'Thanks Dana, happy to share more.', sentiment: 'neutral' });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date('2026-10-19T12:00:00Z');
  reads = [];
  prompts = [];
  savedAtClaudeCall = undefined;
  readError = null;
  hold = null;
  thread = [{ direction: 'out', text: 'Hi Dana' }, { direction: 'in', text: 'Interested, tell me more' }];
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = {
    store,
    browser: withFullThreadRead({
      readThread: async (slug: string) => {
        reads.push(slug);
        if (hold) await hold;
        if (readError) throw readError;
        return thread;
      },
    }) as never,
    config: { dataDir: dir, jobhuntDir: dir, requireHumanizer: false } as never,
    now: () => clock,
    sleep: async () => undefined,
    random: () => 0.5,
  };
  runner = async (prompt) => {
    prompts.push(prompt);
    savedAtClaudeCall = deps.store.getPerson(personId).thread;
    return goodAnswer;
  };
  const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
  campaignId = campaign.id;
  const person = store.upsertPerson({
    profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1,
  });
  personId = person.id;
  store.setPersonRelationship(person.id, 'connected', 1);
  store.upsertTarget(campaign.id, person.id, 70, {
    functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70,
  });
  store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi Dana' });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const make = () => createDashboardActions(deps, { runClaude: (p, o) => runner(p, o), mutex: new BrowserMutex() });
const approvals = () => deps.store.raw().approvals.length;

describe('readAndDraft', () => {
  it('reads the thread, rates it, drafts, checks the draft, and creates no approval', async () => {
    const res = await make().readAndDraft(personId);
    expect(res.messages).toMatchObject(thread);
    expect(res.sentiment).toBe('neutral');
    expect(res.draft).toBe('Thanks Dana, happy to share more.');
    expect(res.check).toMatchObject({ ok: true, problems: [], charCount: res.draft.length });
    expect(Object.keys(res).sort()).toEqual(['check', 'draft', 'humanized', 'messages', 'sentiment']);
    expect(deps.store.getPerson(personId).thread?.sentiment).toBe('neutral');
    expect(approvals()).toBe(0);
    expect(deps.store.listInteractions({ personId, type: 'message_prepared' })).toEqual([]);
    expect(reads).toEqual(['dana']);
  });

  it('a later review uses the campaign of the thread it read', async () => {
    const actions = make();
    const res = await actions.readAndDraft(personId);
    const review = await actions.review(personId, res.draft);
    expect(deps.store.getApproval(review.approvalId)).toMatchObject({ payload: { personId, campaignId, text: res.draft } });
    expect(approvals()).toBe(1);
  });

  it('quiet hours keep the draft: they come back as a problem in check, not a thrown error', async () => {
    deps.store.updateSettings({ quietHoursEnabled: true, quietHoursStartHour: 0, quietHoursEndHour: 23, timezone: 'UTC' });
    const res = await make().readAndDraft(personId);
    expect(res.draft).toBe('Thanks Dana, happy to share more.');
    expect(res.check.ok).toBe(false);
    expect(res.check.problems.map((p) => p.code)).toContain('QUIET_HOURS');
    expect(approvals()).toBe(0);
  });

  it('textHash is sha256 hex of NFC text', () => {
    expect(textHash('é')).toBe(textHash('é'));
    expect(textHash('a')).toBe('ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
  });

  it('saves the thread before Claude is called', async () => {
    await make().readAndDraft(personId);
    expect(savedAtClaudeCall).toMatchObject({ messages: thread });
  });

  it('reads only the chosen person', async () => {
    const other = deps.store.upsertPerson({ profileSlug: 'bo', name: 'Bo', headline: '', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/bo/', degree: 1 });
    deps.store.setPersonRelationship(other.id, 'connected', 1);
    await make().readAndDraft(personId);
    expect(reads).toEqual(['dana']);
    expect(deps.store.getPerson(other.id).thread).toBeUndefined();
  });

  it('rejects a non-connected person before opening anything', async () => {
    const p = deps.store.upsertPerson({ profileSlug: 'cy', name: 'Cy', headline: '', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/cy/', degree: 2 });
    await expect(make().readAndDraft(p.id)).rejects.toMatchObject({ code: 'NOT_CONNECTED' });
    expect(reads).toEqual([]);
    expect(prompts).toEqual([]);
  });

  it('empty thread gives DRAFT_UNAVAILABLE and no approval', async () => {
    thread = [];
    await expect(make().readAndDraft(personId)).rejects.toMatchObject({ code: 'DRAFT_UNAVAILABLE', message: 'the LinkedIn thread is empty, so there is nothing to sync yet' });
    expect(prompts).toEqual([]);
    expect(approvals()).toBe(0);
  });

  it('a thread with only outgoing messages still syncs and drafts a follow-up', async () => {
    thread = [{ direction: 'out', text: 'Hi Dana' }];
    const res = await make().readAndDraft(personId);
    expect(res.messages).toMatchObject(thread);
    expect(res.draft).toBe('Thanks Dana, happy to share more.');
    expect(prompts[0]).toContain('Write a short follow-up that adds one new piece of value.');
    expect(deps.store.getPerson(personId).thread?.messages).toMatchObject(thread);
    expect(approvals()).toBe(0);
  });

  it('surfaces a read failure with its original code and no approval', async () => {
    readError = new AppError('WRONG_RECIPIENT', 'wrong thread', 'x');
    await expect(make().readAndDraft(personId)).rejects.toMatchObject({ code: 'WRONG_RECIPIENT', message: 'wrong thread' });
    expect(prompts).toEqual([]);
    expect(approvals()).toBe(0);
  });

  it('keeps the saved thread and creates no approval when Claude fails', async () => {
    runner = async () => { throw new Error('boom'); };
    await expect(make().readAndDraft(personId)).rejects.toMatchObject({ code: 'DRAFT_UNAVAILABLE' });
    expect(deps.store.getPerson(personId).thread?.messages).toMatchObject(thread);
    expect(approvals()).toBe(0);
  });

  it('a draft that repeats an earlier message comes back with a DUPLICATE problem and no approval', async () => {
    runner = async () => JSON.stringify({ draft: 'Hi Dana', sentiment: 'positive' }); // repeats an earlier message
    const res = await make().readAndDraft(personId);
    expect(res.draft).toBe('Hi Dana');
    expect(res.check.ok).toBe(false);
    expect(res.check.problems.map((p) => p.code)).toContain('DUPLICATE');
    expect(approvals()).toBe(0);
  });

  it('runs once for two simultaneous calls and rejects the second with IN_FLIGHT', async () => {
    let release!: () => void;
    hold = new Promise<void>((r) => { release = r; });
    const actions = make();
    const first = actions.readAndDraft(personId);
    await expect(actions.readAndDraft(personId)).rejects.toMatchObject({ code: 'IN_FLIGHT' });
    release();
    await first;
    expect(reads).toEqual(['dana']);
    expect(approvals()).toBe(0);
  });

  it('releases the in-flight guard after an error', async () => {
    readError = new AppError('SELECTOR_FAILED', 'nope', 'x');
    const actions = make();
    await expect(actions.readAndDraft(personId)).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
    readError = null;
    await expect(actions.readAndDraft(personId)).resolves.toMatchObject({ draft: 'Thanks Dana, happy to share more.' });
  });
});

describe('readAndDraft humanizer pass', () => {
  const DRAFT = 'Thanks Dana, happy to share more.';
  const REWRITE = 'Thanks Dana, glad to share more.';
  const humanizing = (pass: 'ok' | 'fail'): ClaudeRunner => async (prompt) => {
    if (!prompt.includes('Humanizer rules:')) return goodAnswer;
    if (pass === 'fail') throw new Error('claude exited');
    return REWRITE;
  };
  const strict = () => { deps.config = { dataDir: dir, jobhuntDir: dir, requireHumanizer: true } as never; };

  it('returns the humanized rewrite, checked and recorded in the ledger', async () => {
    strict();
    runner = humanizing('ok');
    const res = await make().readAndDraft(personId);
    expect(res.draft).toBe(REWRITE);
    expect(res.humanized).toBe(true);
    expect(res.check).toMatchObject({ ok: true, charCount: REWRITE.length });
    expect(isHumanized(dir, REWRITE)).toBe(true);
  });

  it('returns the original with humanized false when the pass fails, and review refuses it unchanged', async () => {
    strict();
    runner = humanizing('fail');
    const actions = make();
    const res = await actions.readAndDraft(personId);
    expect(res.draft).toBe(DRAFT);
    expect(res.humanized).toBe(false);
    await expect(actions.review(personId, res.draft)).rejects.toMatchObject({ code: 'HUMANIZER_REQUIRED' });
    expect(approvals()).toBe(0);
  });

  it('lets review through once the owner has edited the unhumanized draft', async () => {
    strict();
    runner = humanizing('fail');
    const actions = make();
    await actions.readAndDraft(personId);
    await expect(actions.review(personId, 'Thanks Dana, I would be glad to share more.')).resolves.toMatchObject({ approvalId: expect.any(String) });
  });

  it('lets review through for a draft that passed', async () => {
    strict();
    runner = humanizing('ok');
    const actions = make();
    const res = await actions.readAndDraft(personId);
    await expect(actions.review(personId, res.draft)).resolves.toMatchObject({ approvalId: expect.any(String) });
  });

  it('a later draft that passes clears the block for the earlier one', async () => {
    strict();
    const actions = make();
    runner = humanizing('fail');
    await actions.readAndDraft(personId);
    runner = humanizing('ok');
    await actions.readAndDraft(personId);
    await expect(actions.review(personId, DRAFT)).resolves.toMatchObject({ approvalId: expect.any(String) });
  });
});
