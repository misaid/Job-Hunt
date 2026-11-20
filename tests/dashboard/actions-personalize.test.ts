import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';
import { createDashboardActions } from '../../src/dashboard/actions-impl.js';
import type { ClaudeRunner } from '../../src/agent/claude-draft.js';
import { savePrompt } from '../../src/prompts/store.js';

let dir: string;
let deps: Deps;
let clock: Date;
let personId: string;
let prompts: string[];
let runner: ClaudeRunner;

const answer = JSON.stringify({ draft: 'Hi Dana, the Staff Engineer role at Acme looks like a fit. Could we talk?' });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date('2026-10-19T12:00:00Z');
  prompts = [];
  runner = async (prompt) => { prompts.push(prompt); return answer; };
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = { store, browser: {} as never, config: { dataDir: dir, jobhuntDir: dir, requireHumanizer: false } as never, now: () => clock, sleep: async () => undefined, random: () => 0.5 };
  const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
  const person = store.upsertPerson({
    profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Old Co',
    profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1,
  });
  personId = person.id;
  store.setPersonRelationship(person.id, 'connected', 1);
  store.upsertTarget(campaign.id, person.id, 70, {
    functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70,
  });
  store.appendInteraction({ type: 'invite_sent', personId: person.id, campaignId: campaign.id });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const make = () => createDashboardActions(deps, { runClaude: (p, o) => runner(p, o), mutex: new BrowserMutex() });
const save = (template: string, stage: 'first_message' | 'follow_up' | 'connection_note' = 'first_message') =>
  deps.store.saveVariant({ name: 'v', stage, template });
const TEMPLATE = 'Hi [first name], I saw the [role] opening at [company]. Could we talk?';

describe('personalize', () => {
  it('returns VariantDraftResult with the personalized text and check', async () => {
    const v = save(TEMPLATE);
    const actions = make();
    const res = await actions.personalize(personId, v.id);
    expect(res.text).toBe('Hi Dana, the Staff Engineer role at Acme looks like a fit. Could we talk?');
    expect(res.variantId).toBe(v.id);
    expect(res.code).toBe(v.code);
    expect(res.unfilled).toEqual([]);
    expect(res.check).toEqual(actions.checkDraft(personId, res.text));
    expect(res.check.ok).toBe(true);
    // Claude started from the filled template, and was shown the raw one too.
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('Hi Dana, I saw the Staff Engineer opening at Acme. Could we talk?');
    expect(prompts[0]).toContain(TEMPLATE);
    expect(prompts[0]).toContain(`at most ${deps.store.getSettings().messageMaxChars} characters`);
  });

  it('reports what the template left unfilled', async () => {
    const lone = deps.store.upsertPerson({
      profileSlug: 'sam', name: 'Sam Lee', headline: 'PM', company: 'Solo Inc',
      profileUrl: 'https://www.linkedin.com/in/sam/', degree: 1,
    });
    const v = save('Hi [name] at [company], about the [role].');
    const res = await make().personalize(lone.id, v.id);
    expect(res.unfilled).toEqual(['[role]']);
  });

  it('accepts a variant code and refuses a non-first-message variant before calling Claude', async () => {
    const m = save(TEMPLATE);
    const f = save('Following up, [first name].', 'follow_up');
    expect((await make().personalize(personId, m.code)).variantId).toBe(m.id);
    await expect(make().personalize(personId, f.id)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(make().personalize(personId, 'M99')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(prompts).toHaveLength(1);
  });

  it('IN_FLIGHT when a personalize is already running for the person', async () => {
    const v = save(TEMPLATE);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    runner = async () => { await gate; return answer; };
    const actions = make();
    const first = actions.personalize(personId, v.id);
    await expect(actions.personalize(personId, v.id)).rejects.toMatchObject({ code: 'IN_FLIGHT' });
    release();
    await first;
    // The key is released afterwards, and a different person is never blocked by this one.
    await expect(actions.personalize(personId, v.id)).resolves.toBeDefined();
  });

  it('does not collide with a read and draft for the same person', async () => {
    const v = save(TEMPLATE);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    runner = async () => { await gate; return answer; };
    const actions = make();
    const first = actions.personalize(personId, v.id);
    // readAndDraft's own in-flight key is separate: it gets past the guard and fails later, on the browser.
    await expect(actions.readAndDraft(personId)).rejects.not.toMatchObject({ code: 'IN_FLIGHT' });
    release();
    await first;
  });

  it('a DRAFT_UNAVAILABLE passes through and leaves state unchanged', async () => {
    const v = save(TEMPLATE);
    runner = async () => 'not json';
    const before = JSON.stringify(deps.store.raw());
    await expect(make().personalize(personId, v.id)).rejects.toMatchObject({ code: 'DRAFT_UNAVAILABLE' });
    expect(JSON.stringify(deps.store.raw())).toBe(before);
  });

  it('writes nothing to the store on success either, and releases the key after a failure', async () => {
    const v = save(TEMPLATE);
    const before = JSON.stringify(deps.store.raw());
    const actions = make();
    await actions.personalize(personId, v.id);
    expect(JSON.stringify(deps.store.raw())).toBe(before);
    expect(deps.store.raw().approvals).toEqual([]);
    runner = async () => 'not json';
    await expect(actions.personalize(personId, v.id)).rejects.toMatchObject({ code: 'DRAFT_UNAVAILABLE' });
    runner = async () => answer;
    await expect(actions.personalize(personId, v.id)).resolves.toBeDefined();
  });
});

describe('personalize from the owner\'s text', () => {
  const MUTUAL = 'Hi [first name], [Mutual Friend] suggested I write about the [role] opening.';

  it('asks Claude to personalize the text the owner filled in, with the template as context', async () => {
    const v = save(MUTUAL);
    const typed = 'Hi Dana, Sam Park suggested I write about the Staff Engineer opening.';
    const res = await make().personalize(personId, v.id, typed);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain(`Filled-in message:\n${typed}`);
    expect(prompts[0]).toContain(MUTUAL);
    // The owner filled every token, so nothing is reported unfilled.
    expect(res.unfilled).toEqual([]);
    expect(res.variantId).toBe(v.id);
  });

  it('reports the tokens still left in the owner\'s text', async () => {
    const v = save(MUTUAL);
    const res = await make().personalize(personId, v.id, 'Hi Dana, [Mutual Friend] suggested I write. Ask [Their Boss] too.');
    expect(res.unfilled).toEqual(['[Mutual Friend]', '[Their Boss]']);
  });

  it('a blank text falls back to the filled template', async () => {
    const v = save(MUTUAL);
    const res = await make().personalize(personId, v.id, '   ');
    expect(prompts[0]).toContain('Filled-in message:\nHi Dana, [Mutual Friend] suggested I write about the Staff Engineer opening.');
    expect(res.unfilled).toEqual(['[Mutual Friend]']);
  });
});

describe("personalize uses the owner's edited wording", () => {
  it('a prompt saved after the server started is in the very next personalize call', async () => {
    const v = save(TEMPLATE);
    const actions = make();
    await actions.personalize(personId, v.id);
    expect(prompts[0]).not.toContain('Make it sound like a text to a friend.');
    savePrompt(dir, 'personalize', 'Make it sound like a text to a friend.');
    savePrompt(dir, 'style', 'Never more than two sentences.');
    await actions.personalize(personId, v.id);
    expect(prompts[1]).toContain('Make it sound like a text to a friend.');
    expect(prompts[1]).toContain('Never more than two sentences.');
    expect(prompts[1]).toContain('<data>');
  });
});

describe('personalize humanizer pass', () => {
  const PERSONALIZED = 'Hi Dana, the Staff Engineer role at Acme looks like a fit. Could we talk?';
  const REWRITE = 'Hi Dana, the Staff Engineer role at Acme looks like a good fit. Could we talk?';
  const strict = () => { deps.config = { dataDir: dir, jobhuntDir: dir, requireHumanizer: true } as never; };

  it('returns the humanized rewrite with humanized true', async () => {
    strict();
    runner = async (prompt) => (prompt.includes('Humanizer rules:') ? REWRITE : answer);
    const v = save(TEMPLATE);
    const res = await make().personalize(personId, v.id);
    expect(res.text).toBe(REWRITE);
    expect(res.humanized).toBe(true);
    expect(res.check).toEqual(make().checkDraft(personId, REWRITE));
  });

  it('returns the original with humanized false when the pass fails, and review refuses it unchanged', async () => {
    strict();
    runner = async (prompt) => {
      if (prompt.includes('Humanizer rules:')) throw new Error('claude exited');
      return answer;
    };
    const v = save(TEMPLATE);
    const actions = make();
    const res = await actions.personalize(personId, v.id);
    expect(res.text).toBe(PERSONALIZED);
    expect(res.humanized).toBe(false);
    await expect(actions.review(personId, res.text, v.id)).rejects.toMatchObject({ code: 'HUMANIZER_REQUIRED' });
  });

  it('does not run the pass on a plain template fill, which is the owner\'s own text', async () => {
    strict();
    const v = save(TEMPLATE);
    const res = await make().variantDraft(personId, v.id);
    expect(res.humanized).toBeUndefined();
    expect(prompts).toHaveLength(0);
  });
});
