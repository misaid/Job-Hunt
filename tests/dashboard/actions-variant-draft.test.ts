import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';
import { createDashboardActions } from '../../src/dashboard/actions-impl.js';
import { AppError } from '../../src/errors.js';

let dir: string;
let deps: Deps;
let clock: Date;
let personId: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date('2026-10-19T12:00:00Z');
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = {
    store,
    browser: {} as never,
    config: { dataDir: dir, jobhuntDir: dir, requireHumanizer: false } as never,
    now: () => clock,
    sleep: async () => undefined,
    random: () => 0.5,
  };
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

const make = () => createDashboardActions(deps, { runClaude: async () => '', mutex: new BrowserMutex() });
const save = (template: string, stage: 'first_message' | 'follow_up' | 'connection_note' = 'first_message') =>
  deps.store.saveVariant({ name: 'v', stage, template });

describe('variantDraft', () => {
  it('fills the template from the person and the campaign and returns the check', async () => {
    const v = save('Hi [first name], I saw the [role] opening at [company]. Could we talk?');
    const res = await make().variantDraft(personId, v.id);
    expect(res.text).toBe('Hi Dana, I saw the Staff Engineer opening at Acme. Could we talk?');
    expect(res.unfilled).toEqual([]);
    expect(res.variantId).toBe(v.id);
    expect(res.code).toBe(v.code);
    expect(res.check).toEqual(make().checkDraft(personId, res.text));
    expect(res.check.ok).toBe(true);
  });

  it('fills role and company from the campaign the owner is viewing when the person has no history and sits in two campaigns', async () => {
    const first = deps.store.createCampaign({ company: 'Catalis', roleTitle: 'Developer I (Edmonton)', jobDescription: 'Build.' });
    const second = deps.store.createCampaign({ company: 'Catalis', roleTitle: 'Developer I', jobDescription: 'Build.' });
    const mark = deps.store.upsertPerson({
      profileSlug: 'mark', name: 'Mark Singh', headline: 'Lead', company: 'Old Co',
      profileUrl: 'https://www.linkedin.com/in/mark/', degree: 1,
    });
    deps.store.setPersonRelationship(mark.id, 'connected', 1);
    const breakdown = { functionRelevance: 40, persona: 18, personaKind: 'peer' as const, degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70 };
    deps.store.upsertTarget(first.id, mark.id, 70, breakdown);
    deps.store.upsertTarget(second.id, mark.id, 70, breakdown);
    const v = save('Hi [first name], the [role] role at [company].');
    const res = await make().variantDraft(mark.id, v.id, second.id);
    expect(res.text).toBe('Hi Mark, the Developer I role at Catalis.');
    expect(res.unfilled).toEqual([]);
    // A campaign the person is not a target of is ignored rather than trusted.
    const other = deps.store.createCampaign({ company: 'Elsewhere', roleTitle: 'Other', jobDescription: 'Build.' });
    const ignored = await make().variantDraft(mark.id, v.id, other.id);
    expect(ignored.text).not.toContain('Elsewhere');
  });

  it('defaults to the newest open campaign when no campaign is named and nothing in the history says which', async () => {
    const older = deps.store.createCampaign({ company: 'Catalis', roleTitle: 'Developer I (Edmonton)', jobDescription: 'Build.' });
    clock = new Date('2026-10-20T12:00:00Z');
    const newest = deps.store.createCampaign({ company: 'Catalis', roleTitle: 'Developer I', jobDescription: 'Build.' });
    clock = new Date('2026-10-21T12:00:00Z');
    const archived = deps.store.createCampaign({ company: 'Catalis', roleTitle: 'Developer Archived', jobDescription: 'Build.' });
    const mark = deps.store.upsertPerson({
      profileSlug: 'mark', name: 'Mark Singh', headline: 'Lead', company: 'Old Co',
      profileUrl: 'https://www.linkedin.com/in/mark/', degree: 1,
    });
    const breakdown = { functionRelevance: 40, persona: 18, personaKind: 'peer' as const, degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70 };
    for (const c of [older, newest, archived]) deps.store.upsertTarget(c.id, mark.id, 70, breakdown);
    deps.store.archiveCampaign(archived.id);
    const v = save('Hi [first name], the [role] role at [company].');
    const res = await make().variantDraft(mark.id, v.id);
    expect(res.text).toBe('Hi Mark, the Developer I role at Catalis.');
  });

  it('uses the person company and no role when no campaign has this person as a target', async () => {
    const lone = deps.store.upsertPerson({
      profileSlug: 'sam', name: 'Sam Lee', headline: 'PM', company: 'Solo Inc',
      profileUrl: 'https://www.linkedin.com/in/sam/', degree: 1,
    });
    const v = save('Hi [name] at [company], about the [role].');
    const res = await make().variantDraft(lone.id, v.id);
    expect(res.text).toBe('Hi Sam at Solo Inc, about the [role].');
    expect(res.unfilled).toEqual(['[role]']);
    expect(res.check.ok).toBe(false);
  });

  it('accepts a code such as M1 or an id', async () => {
    const v = save('Hi [name].');
    expect(v.code).toBe('M1');
    const byCode = await make().variantDraft(personId, 'm1');
    const byId = await make().variantDraft(personId, v.id);
    expect(byCode.variantId).toBe(v.id);
    expect(byId.variantId).toBe(v.id);
    expect(byCode.text).toBe('Hi Dana.');
  });

  it('refuses a variant that is not a first_message with INVALID_INPUT', async () => {
    const followUp = save('Hi [name].', 'follow_up');
    const note = save('Hi [name].', 'connection_note');
    for (const v of [followUp, note]) {
      const err = await make().variantDraft(personId, v.id).then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe('INVALID_INPUT');
      expect((err as AppError).remedy).toBeTruthy();
    }
  });

  it('unknown variant is NOT_FOUND', async () => {
    const err = await make().variantDraft(personId, 'M99').then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('NOT_FOUND');
  });

  it('a template with an unknown token returns it in unfilled and check.ok is false', async () => {
    const v = save('Hi [name], [your favourite project] looks great.');
    const res = await make().variantDraft(personId, v.id);
    expect(res.text).toBe('Hi Dana, [your favourite project] looks great.');
    expect(res.unfilled).toEqual(['[your favourite project]']);
    expect(res.check.ok).toBe(false);
    // A bracket is a forbidden character, which messageProblems reports before an unresolved placeholder.
    expect(res.check.problems.map((p) => p.code)).toContain('FORBIDDEN_CHARACTERS');
  });
});
