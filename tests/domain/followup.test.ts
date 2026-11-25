import { describe, expect, it } from 'vitest';
import { followUpStatus } from '../../src/domain/followup.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import type { Interaction, Person } from '../../src/types.js';

const NOW = new Date('2026-10-26T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

const person = (overrides: Partial<Person> = {}): Person => ({
  id: 'per_1', profileSlug: 'dana', name: 'Dana', headline: 'Engineer', company: 'Acme',
  profileUrl: 'https://www.linkedin.com/in/dana', degree: 1, relationship: 'connected',
  discoveredAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
  ...overrides,
});

const sent = (at: string, extra: Partial<Interaction> = {}): Interaction => ({
  id: `int_${at}`, type: 'message_sent', personId: 'per_1', campaignId: 'cmp_1', at, outcome: 'ok', ...extra,
});

const reply = (at: string): Interaction => ({
  id: `int_reply_${at}`, type: 'reply_logged', personId: 'per_1', campaignId: 'cmp_1', at, outcome: 'ok',
});

const settings = { ...DEFAULT_SETTINGS, followUpAfterDays: 7 };

describe('followUpStatus', () => {
  it('is due exactly seven days after the last outbound message', () => {
    const result = followUpStatus({ person: person(), interactions: [sent('2026-10-19T12:00:00.000Z')], settings, now: NOW });
    expect(result.due).toBe(true);
    expect(result.reason).toBe('due');
    expect(result.daysSinceLastMessage).toBe(7);
    expect(result.dueAt).toBe('2026-10-26T12:00:00.000Z');
  });

  it('is not due the day before', () => {
    const result = followUpStatus({ person: person(), interactions: [sent('2026-10-20T12:00:00.000Z')], settings, now: NOW });
    expect(result.due).toBe(false);
    expect(result.reason).toBe('recent');
  });

  it('is not due when a reply arrived after the last message', () => {
    const result = followUpStatus({
      person: person(),
      interactions: [sent('2026-10-01T12:00:00.000Z'), reply('2026-10-02T12:00:00.000Z')],
      settings, now: NOW,
    });
    expect(result).toMatchObject({ due: false, reason: 'replied' });
  });

  it('is not due when a reply was detected in the inbox list after the last message', () => {
    const detected = { ...reply('2026-10-02T12:00:00.000Z'), type: 'reply_detected' as const };
    const result = followUpStatus({ person: person(), interactions: [sent('2026-10-01T12:00:00.000Z'), detected], settings, now: NOW });
    expect(result).toMatchObject({ due: false, reason: 'replied' });
  });

  it('is not due when a follow-up has just been sent', () => {
    const result = followUpStatus({
      person: person(),
      interactions: [
        sent(new Date(NOW.getTime() - 10 * DAY).toISOString()),
        sent(new Date(NOW.getTime() - 2 * DAY).toISOString(), { stage: 'follow_up' }),
      ],
      settings, now: NOW,
    });
    expect(result).toMatchObject({ due: false, reason: 'recent' });
  });

  it('reports each non-due reason', () => {
    expect(followUpStatus({ person: person(), interactions: [], settings, now: NOW }).reason).toBe('no_message');
    expect(followUpStatus({ person: person({ relationship: 'pending' }), interactions: [sent('2026-10-01T12:00:00.000Z')], settings, now: NOW }).reason).toBe('not_connected');
    expect(followUpStatus({ person: person(), interactions: [sent('2026-10-01T12:00:00.000Z')], settings: { ...settings, followUpAfterDays: 0 }, now: NOW }).reason).toBe('disabled');
  });

  it('scopes messages to the campaign when one is given', () => {
    const other: Interaction = { ...sent('2026-10-01T12:00:00.000Z'), id: 'x', campaignId: 'cmp_2' };
    const result = followUpStatus({ person: person(), campaignId: 'cmp_1', interactions: [other], settings, now: NOW });
    expect(result.reason).toBe('no_message');
  });

  describe('a message sent outside the app', () => {
    const outside = (at: string, extra: Partial<Interaction> = {}): Interaction => {
      const { campaignId: _campaign, ...rest } = sent(at);
      return { ...rest, id: `ext_${at}`, type: 'message_external', dateKnown: true, ...extra };
    };

    it('restarts the clock, so a recent outside message holds off a follow-up the app sends alone would make due', () => {
      const result = followUpStatus({
        person: person(),
        interactions: [sent('2026-10-01T12:00:00.000Z'), outside('2026-10-24T12:00:00.000Z')],
        settings, now: NOW,
      });
      expect(result).toMatchObject({ due: false, reason: 'recent', daysSinceLastMessage: 2 });
    });

    it('counts for a campaign even though it carries no campaign id', () => {
      const result = followUpStatus({ person: person(), campaignId: 'cmp_1', interactions: [outside('2026-10-19T12:00:00.000Z')], settings, now: NOW });
      expect(result).toMatchObject({ due: true, reason: 'due', daysSinceLastMessage: 7 });
    });

    it('does not count an older outside message over a newer app send', () => {
      const result = followUpStatus({
        person: person(),
        interactions: [outside('2026-10-01T12:00:00.000Z'), sent('2026-10-24T12:00:00.000Z')],
        settings, now: NOW,
      });
      expect(result).toMatchObject({ due: false, reason: 'recent', daysSinceLastMessage: 2 });
    });

    it('is not due when a reply arrived after it, like any other message', () => {
      const result = followUpStatus({
        person: person(),
        interactions: [outside('2026-10-01T12:00:00.000Z'), reply('2026-10-02T12:00:00.000Z')],
        settings, now: NOW,
      });
      expect(result.reason).toBe('replied');
    });

    it('is answered by a reply that carries no campaign, when a campaign is asked about, even after the reply was handled', () => {
      const { campaignId: _campaign, ...bare } = reply('2026-10-20T12:00:00.000Z');
      for (const type of ['reply_logged', 'reply_detected'] as const) {
        const handled: Interaction = { id: 'cleared', type: 'reply_cleared', personId: 'per_1', at: '2026-10-21T12:00:00.000Z', outcome: 'ok' };
        const result = followUpStatus({
          person: person(), campaignId: 'cmp_1',
          interactions: [outside('2026-10-01T12:00:00.000Z'), { ...bare, type }, handled],
          settings, now: NOW,
        });
        expect(result).toMatchObject({ due: false, reason: 'replied' });
      }
    });

    it('is not answered by a reply that belongs to a different campaign', () => {
      const result = followUpStatus({
        person: person(), campaignId: 'cmp_1',
        interactions: [outside('2026-10-01T12:00:00.000Z'), { ...reply('2026-10-02T12:00:00.000Z'), campaignId: 'cmp_2' }],
        settings, now: NOW,
      });
      expect(result.reason).toBe('due');
    });

    it('is ignored when its date is not known, however it is marked or not marked', () => {
      for (const extra of [{ dateKnown: false }, { dateKnown: undefined }] as Partial<Interaction>[]) {
        const result = followUpStatus({ person: person(), interactions: [outside('2026-10-19T12:00:00.000Z', extra)], settings, now: NOW });
        expect(result.reason).toBe('no_message');
      }
      const old = followUpStatus({
        person: person(), interactions: [sent('2026-10-01T12:00:00.000Z'), outside('2026-10-25T12:00:00.000Z', { dateKnown: false })], settings, now: NOW,
      });
      expect(old).toMatchObject({ due: true, daysSinceLastMessage: 25 });
    });

    it('is ignored when it is not an ok record', () => {
      const result = followUpStatus({ person: person(), interactions: [outside('2026-10-19T12:00:00.000Z', { outcome: 'error' })], settings, now: NOW });
      expect(result.reason).toBe('no_message');
    });
  });
});
