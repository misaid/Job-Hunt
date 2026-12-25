import { describe, expect, it } from 'vitest';
import { clearRung } from '../../src/domain/today-clear.js';
import { campaignRollup, todayRungs } from '../../src/domain/analytics.js';
import { useTempStore } from '../helpers/temp.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');

const tmp = useTempStore(() => NOW);

function seedPerson(n: number): void {
  tmp.store.upsertPerson({
    profileSlug: `p${n}`, name: `P${n}`, headline: 'Staff Engineer', company: 'Acme',
    profileUrl: `https://www.linkedin.com/in/p${n}`, degree: 1,
  });
}

function campaign(): string {
  return tmp.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd' }).id;
}

function rungEntryIds(rung: 'accepted_not_messaged' | 'replied_awaiting' | 'followups_due'): Array<string | undefined> {
  return todayRungs(tmp.store.raw(), NOW).groups.find((group) => group.rung === rung)?.entries.map((entry) => entry.personId) ?? [];
}

describe('clearRung', () => {
  it('moves a cleared accepted target to not_reached_out and off the rung', () => {
    const campaignId = campaign();
    seedPerson(1);
    tmp.store.upsertTarget(campaignId, tmp.store.listPeople()[0]!.id, 60, {
      functionRelevance: 60, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 60,
    });
    const personId = tmp.store.listPeople()[0]!.id;
    tmp.store.updateTargetStatus(campaignId, personId, 'connected');
    tmp.store.appendInteraction({ type: 'accept_detected', personId, campaignId });
    expect(rungEntryIds('accepted_not_messaged')).toEqual([personId]);

    const result = clearRung(tmp.store, 'accepted_not_messaged', NOW);

    expect(result).toEqual({ cleared: 1, skipped: 0 });
    expect(tmp.store.getTarget(campaignId, personId)?.status).toBe('not_reached_out');
    expect(rungEntryIds('accepted_not_messaged')).toEqual([]);
  });

  it('does not count a cleared accepted target as contacted or accepted', () => {
    const campaignId = campaign();
    seedPerson(1);
    const personId = tmp.store.listPeople()[0]!.id;
    tmp.store.upsertTarget(campaignId, personId, 60, {
      functionRelevance: 60, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 60,
    });
    tmp.store.updateTargetStatus(campaignId, personId, 'connected');
    tmp.store.appendInteraction({ type: 'accept_detected', personId, campaignId });
    expect(campaignRollup(tmp.store.raw())[0]).toMatchObject({ contacted: 1, accepted: 1 });

    clearRung(tmp.store, 'accepted_not_messaged', NOW);

    expect(tmp.store.getTarget(campaignId, personId)?.status).toBe('not_reached_out');
    expect(campaignRollup(tmp.store.raw())[0]).toMatchObject({ contacted: 0, accepted: 0 });
  });

  it('moves a cleared reply to messaged and off the rung', () => {
    const campaignId = campaign();
    seedPerson(1);
    const personId = tmp.store.listPeople()[0]!.id;
    tmp.store.upsertTarget(campaignId, personId, 60, {
      functionRelevance: 60, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 60,
    });
    tmp.store.appendInteraction({ type: 'reply_logged', personId, campaignId });
    tmp.store.updateTargetStatus(campaignId, personId, 'replied');
    expect(rungEntryIds('replied_awaiting')).toEqual([personId]);

    const result = clearRung(tmp.store, 'replied_awaiting', NOW);

    expect(result).toEqual({ cleared: 1, skipped: 0 });
    expect(tmp.store.getTarget(campaignId, personId)?.status).toBe('messaged');
    expect(rungEntryIds('replied_awaiting')).toEqual([]);
  });

  it('clears a reply logged outside any campaign with a marker', () => {
    seedPerson(1);
    const personId = tmp.store.listPeople()[0]!.id;
    tmp.store.appendInteraction({ type: 'reply_logged', personId });
    expect(clearRung(tmp.store, 'replied_awaiting', NOW)).toEqual({ cleared: 1, skipped: 0 });
    expect(rungEntryIds('replied_awaiting')).toEqual([]);
    expect(tmp.store.raw().interactions.some((interaction) => interaction.type === 'reply_cleared' && interaction.personId === personId)).toBe(true);
  });

  it('also retires a saved draft when an accepted person is cleared, so they do not reappear as drafts', () => {
    const campaignId = campaign();
    seedPerson(1);
    const personId = tmp.store.listPeople()[0]!.id;
    tmp.store.upsertTarget(campaignId, personId, 60, {
      functionRelevance: 60, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 60,
    });
    tmp.store.updateTargetStatus(campaignId, personId, 'connected');
    tmp.store.appendInteraction({ type: 'accept_detected', personId, campaignId });
    tmp.store.appendInteraction({ type: 'message_prepared', personId, campaignId, text: 'hi' });
    expect(todayRungs(tmp.store.raw(), NOW).groups[2]?.entries.map((entry) => entry.personId)).toEqual([personId]);

    clearRung(tmp.store, 'accepted_not_messaged', NOW, { personId, campaignId });

    expect(tmp.store.getTarget(campaignId, personId)?.status).toBe('not_reached_out');
    expect(todayRungs(tmp.store.raw(), NOW).groups[2]?.entries).toEqual([]);
    expect(tmp.store.listInteractions({ personId, type: 'message_sent' })).toEqual([]);
  });

  it('clears a stale draft with a marker and takes it off the rung', () => {
    const campaignId = campaign();
    seedPerson(1);
    const personId = tmp.store.listPeople()[0]!.id;
    tmp.store.appendInteraction({ type: 'message_prepared', personId, campaignId });
    expect(todayRungs(tmp.store.raw(), NOW).groups[2]?.entries.map((entry) => entry.personId)).toEqual([personId]);

    const result = clearRung(tmp.store, 'drafted_unsent', NOW);

    expect(result).toEqual({ cleared: 1, skipped: 0 });
    expect(tmp.store.listInteractions({ personId, type: 'draft_cleared' })).toHaveLength(1);
    expect(todayRungs(tmp.store.raw(), NOW).groups[2]?.entries).toEqual([]);
    // Clearing a draft is not a send.
    expect(tmp.store.listInteractions({ personId, type: 'invite_sent' })).toEqual([]);
  });

  it('writes no message_sent interaction, so the funnel stays honest', () => {
    const campaignId = campaign();
    seedPerson(1);
    const personId = tmp.store.listPeople()[0]!.id;
    tmp.store.upsertTarget(campaignId, personId, 60, {
      functionRelevance: 60, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 60,
    });
    tmp.store.updateTargetStatus(campaignId, personId, 'connected');
    clearRung(tmp.store, 'accepted_not_messaged', NOW);
    expect(tmp.store.listInteractions({ personId, type: 'message_sent' })).toEqual([]);
  });

  it('clears a due follow-up with a marker, without moving the target status', () => {
    const campaignId = campaign();
    seedPerson(1);
    const personId = tmp.store.listPeople()[0]!.id;
    tmp.store.upsertTarget(campaignId, personId, 60, {
      functionRelevance: 60, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 60,
    });
    tmp.store.setPersonRelationship(personId, 'connected', 1);
    tmp.store.updateTargetStatus(campaignId, personId, 'messaged');
    tmp.store.appendInteraction({ type: 'message_sent', personId, campaignId, outcome: 'ok', at: new Date('2026-10-10T12:00:00.000Z') });
    expect(rungEntryIds('followups_due')).toEqual([personId]);

    const result = clearRung(tmp.store, 'followups_due', NOW);

    expect(result).toEqual({ cleared: 1, skipped: 0 });
    expect(tmp.store.getTarget(campaignId, personId)?.status).toBe('messaged');
    expect(rungEntryIds('followups_due')).toEqual([]);
    expect(tmp.store.listInteractions({ personId, type: 'followup_cleared' })).toHaveLength(1);
  });

  it('clears only the named person and campaign when `only` is given', () => {
    const campaignId = campaign();
    seedPerson(1);
    seedPerson(2);
    const [p1, p2] = tmp.store.listPeople();
    for (const person of [p1!, p2!]) {
      tmp.store.upsertTarget(campaignId, person.id, 60, {
        functionRelevance: 60, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 60,
      });
      tmp.store.updateTargetStatus(campaignId, person.id, 'connected');
      tmp.store.appendInteraction({ type: 'accept_detected', personId: person.id, campaignId });
    }
    expect(rungEntryIds('accepted_not_messaged').sort()).toEqual([p1!.id, p2!.id].sort());

    const result = clearRung(tmp.store, 'accepted_not_messaged', NOW, { personId: p1!.id, campaignId });

    expect(result).toEqual({ cleared: 1, skipped: 0 });
    expect(tmp.store.getTarget(campaignId, p1!.id)?.status).toBe('not_reached_out');
    expect(tmp.store.getTarget(campaignId, p2!.id)?.status).toBe('connected');
    expect(rungEntryIds('accepted_not_messaged')).toEqual([p2!.id]);
  });
});
