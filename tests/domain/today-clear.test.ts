import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import { clearRung } from '../../src/domain/today-clear.js';
import { campaignRollup, todayRungs } from '../../src/domain/analytics.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');

let dir: string;
let store: Store;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function seedPerson(n: number): void {
  store.upsertPerson({
    profileSlug: `p${n}`, name: `P${n}`, headline: 'Staff Engineer', company: 'Acme',
    profileUrl: `https://www.linkedin.com/in/p${n}`, degree: 1,
  });
}

function campaign(): string {
  return store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd' }).id;
}

function rungEntryIds(rung: 'accepted_not_messaged' | 'replied_awaiting'): Array<string | undefined> {
  return todayRungs(store.raw(), NOW).groups.find((group) => group.rung === rung)?.entries.map((entry) => entry.personId) ?? [];
}

describe('clearRung', () => {
  it('moves a cleared accepted target to not_reached_out and off the rung', () => {
    const campaignId = campaign();
    seedPerson(1);
    store.upsertTarget(campaignId, store.listPeople()[0]!.id, 60, {
      functionRelevance: 60, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 60,
    });
    const personId = store.listPeople()[0]!.id;
    store.updateTargetStatus(campaignId, personId, 'connected');
    store.appendInteraction({ type: 'accept_detected', personId, campaignId });
    expect(rungEntryIds('accepted_not_messaged')).toEqual([personId]);

    const result = clearRung(store, 'accepted_not_messaged', NOW);

    expect(result).toEqual({ cleared: 1, skipped: 0 });
    expect(store.getTarget(campaignId, personId)?.status).toBe('not_reached_out');
    expect(rungEntryIds('accepted_not_messaged')).toEqual([]);
  });

  it('does not count a cleared accepted target as contacted or accepted', () => {
    const campaignId = campaign();
    seedPerson(1);
    const personId = store.listPeople()[0]!.id;
    store.upsertTarget(campaignId, personId, 60, {
      functionRelevance: 60, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 60,
    });
    store.updateTargetStatus(campaignId, personId, 'connected');
    store.appendInteraction({ type: 'accept_detected', personId, campaignId });
    expect(campaignRollup(store.raw())[0]).toMatchObject({ contacted: 1, accepted: 1 });

    clearRung(store, 'accepted_not_messaged', NOW);

    expect(store.getTarget(campaignId, personId)?.status).toBe('not_reached_out');
    expect(campaignRollup(store.raw())[0]).toMatchObject({ contacted: 0, accepted: 0 });
  });

  it('moves a cleared reply to messaged and off the rung', () => {
    const campaignId = campaign();
    seedPerson(1);
    const personId = store.listPeople()[0]!.id;
    store.upsertTarget(campaignId, personId, 60, {
      functionRelevance: 60, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 60,
    });
    store.appendInteraction({ type: 'reply_logged', personId, campaignId });
    store.updateTargetStatus(campaignId, personId, 'replied');
    expect(rungEntryIds('replied_awaiting')).toEqual([personId]);

    const result = clearRung(store, 'replied_awaiting', NOW);

    expect(result).toEqual({ cleared: 1, skipped: 0 });
    expect(store.getTarget(campaignId, personId)?.status).toBe('messaged');
    expect(rungEntryIds('replied_awaiting')).toEqual([]);
  });

  it('clears a reply logged outside any campaign with a marker', () => {
    seedPerson(1);
    const personId = store.listPeople()[0]!.id;
    store.appendInteraction({ type: 'reply_logged', personId });
    expect(clearRung(store, 'replied_awaiting', NOW)).toEqual({ cleared: 1, skipped: 0 });
    expect(rungEntryIds('replied_awaiting')).toEqual([]);
    expect(store.raw().interactions.some((interaction) => interaction.type === 'reply_cleared' && interaction.personId === personId)).toBe(true);
  });

  it('clears a stale draft with a marker and takes it off the rung', () => {
    const campaignId = campaign();
    seedPerson(1);
    const personId = store.listPeople()[0]!.id;
    store.appendInteraction({ type: 'invite_prepared', personId, campaignId });
    expect(todayRungs(store.raw(), NOW).groups[2]?.entries.map((entry) => entry.personId)).toEqual([personId]);

    const result = clearRung(store, 'drafted_unsent', NOW);

    expect(result).toEqual({ cleared: 1, skipped: 0 });
    expect(store.listInteractions({ personId, type: 'draft_cleared' })).toHaveLength(1);
    expect(todayRungs(store.raw(), NOW).groups[2]?.entries).toEqual([]);
    // Clearing a draft is not a send.
    expect(store.listInteractions({ personId, type: 'invite_sent' })).toEqual([]);
  });

  it('writes no message_sent interaction, so the funnel stays honest', () => {
    const campaignId = campaign();
    seedPerson(1);
    const personId = store.listPeople()[0]!.id;
    store.upsertTarget(campaignId, personId, 60, {
      functionRelevance: 60, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 60,
    });
    store.updateTargetStatus(campaignId, personId, 'connected');
    clearRung(store, 'accepted_not_messaged', NOW);
    expect(store.listInteractions({ personId, type: 'message_sent' })).toEqual([]);
  });
});
