import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { getOutreachStats, logReply, logReplySchema, rateThread, rateThreadSchema, saveVariant, updateSettings, updateSettingsSchema } from '../../src/tools/stats.js';

let dir: string;
let deps: Deps;
let clock: Date;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date('2026-10-19T12:00:00Z');
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = {
    store, browser: {} as never, config: {} as never,
    now: () => clock, sleep: async () => undefined, random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function seed() {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
  const people = ['a', 'b', 'c'].map((slug) => deps.store.upsertPerson({
    profileSlug: slug, name: slug, headline: 'Staff Engineer at Acme', company: 'Acme',
    profileUrl: `https://www.linkedin.com/in/${slug}/`, degree: 2,
  }));
  for (const person of people) deps.store.upsertTarget(campaign.id, person.id, 50, {
    functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 0, unknownTitlePenalty: 0, total: 66,
  });
  return { campaign, people };
}

describe('variants', () => {
  it('saves and lists variants', async () => {
    const variant = await saveVariant(deps, { name: 'advice-first', stage: 'first_message', template: 'Hi {{first_name}}' });
    expect(variant.id.startsWith('var_')).toBe(true);
    expect(deps.store.listVariants()).toHaveLength(1);
  });
});

describe('logReply', () => {
  it('marks the target replied and records the sentiment, with no text of its own', async () => {
    const { campaign, people } = seed();
    const person = people[0]!;
    const reply = await logReply(deps, { personId: person.id, campaignId: campaign.id, sentiment: 'positive' });
    expect(reply.target?.status).toBe('replied');
    const logged = deps.store.lastInteractionFor(person.id);
    expect(logged?.type).toBe('reply_logged');
    expect(logged?.sentiment).toBe('positive');
    expect(logged?.text).toBeUndefined();
  });

  it('has no summary field: one passed in is dropped, never stored', async () => {
    expect(logReplySchema.parse({ personId: 'p', sentiment: 'neutral', summary: 'a summary' })).toEqual({ personId: 'p', sentiment: 'neutral' });
    const { people } = seed();
    await logReply(deps, { personId: people[0]!.id, summary: 'a summary' } as never);
    expect(deps.store.lastInteractionFor(people[0]!.id)?.text).toBeUndefined();
  });
});

describe('rateThread', () => {
  it('records one overall sentiment for the conversation that was read', async () => {
    const { people } = seed();
    const person = people[0]!;
    deps.store.saveThread(person.id, [{ direction: 'in', text: 'Sounds great, let us talk' }]);
    const result = await rateThread(deps, { personId: person.id, sentiment: 'positive' });
    expect(result.thread?.sentiment).toBe('positive');
    expect(deps.store.getPerson(person.id).thread?.sentiment).toBe('positive');
    expect(rateThreadSchema.safeParse({ personId: 'p', sentiment: 'angry' }).success).toBe(false);
  });

  it('can be changed later and does not touch the messages', async () => {
    const { people } = seed();
    const person = people[0]!;
    deps.store.saveThread(person.id, [{ direction: 'in', text: 'ok' }]);
    await rateThread(deps, { personId: person.id, sentiment: 'neutral' });
    await rateThread(deps, { personId: person.id, sentiment: 'negative' });
    expect(deps.store.getPerson(person.id).thread).toMatchObject({ sentiment: 'negative', messages: [{ direction: 'in', text: 'ok' }] });
  });

  it('asks for the thread to be read first when there is none', async () => {
    const { people } = seed();
    await expect(rateThread(deps, { personId: people[0]!.id, sentiment: 'neutral' })).rejects.toMatchObject({ code: 'NO_THREAD' });
  });

  it('a new read keeps the messages fresh and drops the old rating, since it described an older conversation', async () => {
    const { people } = seed();
    const person = people[0]!;
    deps.store.saveThread(person.id, [{ direction: 'in', text: 'a' }]);
    await rateThread(deps, { personId: person.id, sentiment: 'positive' });
    deps.store.saveThread(person.id, [{ direction: 'in', text: 'a' }, { direction: 'in', text: 'b' }]);
    expect(deps.store.getPerson(person.id).thread?.sentiment).toBeUndefined();
  });
});

describe('getOutreachStats', () => {
  it('computes per-variant reply rates and per-day totals', async () => {
    const { campaign, people } = seed();
    const variant = deps.store.saveVariant({ name: 'advice-first', stage: 'first_message', template: 't' });
    for (const [index, person] of people.entries()) {
      deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, variant: variant.id, text: `msg ${index}` });
    }
    deps.store.appendInteraction({ type: 'reply_logged', personId: people[0]!.id, campaignId: campaign.id });
    const byVariant = await getOutreachStats(deps, { campaignId: campaign.id, groupBy: 'variant' });
    expect(byVariant.groups).toEqual([expect.objectContaining({ key: variant.id, sent: 3, replied: 1, replyRate: 33 })]);
    const byDay = await getOutreachStats(deps, { campaignId: campaign.id, groupBy: 'day' });
    expect(byDay.groups[0]).toMatchObject({ key: '2026-10-19', sent: 3 });
  });

  it('reports zeros rather than NaN for an empty campaign', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'x' });
    const stats = await getOutreachStats(deps, { campaignId: campaign.id, groupBy: 'variant' });
    expect(stats.groups).toEqual([]);
    expect(Number.isNaN(stats.totals.replyRate)).toBe(false);
  });
});

describe('settings', () => {
  it('updates caps and rejects impossible delays', async () => {
    const updated = await updateSettings(deps, { invitesPerDay: 4 });
    expect(updated.invitesPerDay).toBe(4);
    await expect(updateSettings(deps, { minDelayMs: 9000, maxDelayMs: 1000 })).rejects.toThrow(/minDelayMs/);
  });

  it('lets the MCP tool set the daily goals, keeping them through validation', async () => {
    const parsed = updateSettingsSchema.parse({ dailyGoalApplied: 3, dailyGoalInvites: 20, dailyGoalMessages: 0 });
    expect(parsed).toEqual({ dailyGoalApplied: 3, dailyGoalInvites: 20, dailyGoalMessages: 0 });
    expect(() => updateSettingsSchema.parse({ dailyGoalApplied: -1 })).toThrow();
    const updated = await updateSettings(deps, parsed);
    expect(updated).toMatchObject({ dailyGoalApplied: 3, dailyGoalInvites: 20, dailyGoalMessages: 0 });
  });
});
