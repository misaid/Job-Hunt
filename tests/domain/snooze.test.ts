import { beforeEach, describe, expect, it } from 'vitest';
import { snoozePerson, unsnoozePerson } from '../../src/domain/snooze.js';
import { todayRungs } from '../../src/domain/analytics.js';
import { sanitizeImport } from '../../src/store/import.js';
import { useTempStore } from '../helpers/temp.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');
const later = (days: number): Date => new Date(NOW.getTime() + days * 86_400_000);

const tmp = useTempStore(() => NOW);
let personId: string;
let campaignId: string;

beforeEach(() => {
  campaignId = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd' }).id;
  personId = tmp.store.upsertPerson({
    profileSlug: 'dana', name: 'Dana', headline: 'Recruiter', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana', degree: 1,
  }).id;
  tmp.store.appendInteraction({ type: 'reply_detected', personId, campaignId, text: 'Hello', at: new Date('2026-10-19T09:00:00.000Z') });
});

const replied = (at: Date) => todayRungs(tmp.store.raw(), at).groups.find((group) => group.rung === 'replied_awaiting')?.entries ?? [];

describe('snooze', () => {
  it('hides a person until the snooze ends, then brings them back tagged', () => {
    expect(replied(NOW)).toHaveLength(1);
    const { until } = snoozePerson(tmp.store, personId, 3, NOW);
    expect(until).toBe(later(3).toISOString());
    expect(replied(NOW)).toEqual([]);
    expect(replied(later(2.9))).toEqual([]);
    const back = replied(later(3.1));
    expect(back).toHaveLength(1);
    expect(back[0]?.snoozedAt).toBe(NOW.toISOString());
  });

  it('lists who is snoozed right now, soonest return first, and drops them when the snooze ends or is undone', () => {
    const { until } = snoozePerson(tmp.store, personId, 3, NOW);
    const list = (at: Date) => todayRungs(tmp.store.raw(), at).snoozed ?? [];
    expect(list(NOW)).toEqual([expect.objectContaining({ personId, title: 'Dana', until, at: NOW.toISOString() })]);
    expect(list(later(3.1))).toEqual([]);
    unsnoozePerson(tmp.store, personId, new Date(NOW.getTime() + 1000));
    expect(list(NOW)).toEqual([]);
  });

  it('changes no target status and sends nothing', () => {
    snoozePerson(tmp.store, personId, 1, NOW);
    expect(tmp.store.raw().interactions.filter((i) => i.type === 'message_sent')).toEqual([]);
    expect(tmp.store.raw().targets).toEqual([]);
  });

  it('Undo ends the snooze at once', () => {
    snoozePerson(tmp.store, personId, 7, NOW);
    unsnoozePerson(tmp.store, personId, new Date(NOW.getTime() + 1000));
    const entries = replied(new Date(NOW.getTime() + 2000));
    expect(entries).toHaveLength(1);
    expect(entries[0]?.snoozedAt).toBeUndefined();
  });

  it('a newer snooze replaces an older one', () => {
    snoozePerson(tmp.store, personId, 1, NOW);
    snoozePerson(tmp.store, personId, 7, new Date(NOW.getTime() + 1000));
    expect(replied(later(3))).toEqual([]);
  });

  it('a reply that arrives during the snooze wakes the person early', () => {
    snoozePerson(tmp.store, personId, 7, NOW);
    tmp.store.appendInteraction({ type: 'reply_detected', personId, campaignId, text: 'Ping again', at: later(1) });
    expect(replied(later(2))).toHaveLength(1);
  });

  it('stops tagging two weeks after the snooze ended', () => {
    snoozePerson(tmp.store, personId, 1, NOW);
    expect(replied(later(30))[0]?.snoozedAt).toBeUndefined();
  });

  it('survives an export and import round trip', () => {
    snoozePerson(tmp.store, personId, 3, NOW);
    const { state, dropped } = sanitizeImport(JSON.parse(JSON.stringify(tmp.store.raw())), NOW);
    expect(dropped.interactions ?? 0).toBe(0);
    expect(state.interactions.find((i) => i.type === 'snoozed')?.until).toBe(later(3).toISOString());
  });
});
