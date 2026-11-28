import { describe, expect, it } from 'vitest';
import { funnel, groupRates, pacingStatus, ratesOverTime, type AnalyticsInput } from '../../src/domain/analytics.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import type { Interaction } from '../../src/types.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');

const state = (interactions: Interaction[], overrides: Partial<AnalyticsInput> = {}): AnalyticsInput => ({
  campaigns: [], jobs: [],
  people: [1, 2, 3].map((n) => ({
    id: `per_${n}`, profileSlug: `p${n}`, name: `P${n}`, headline: '', company: 'Acme',
    profileUrl: `https://www.linkedin.com/in/p${n}`, degree: 2 as const, relationship: 'none' as const,
    discoveredAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
  })),
  targets: [], approvals: [], variants: [],
  interactions,
  settings: { ...DEFAULT_SETTINGS },
  ...overrides,
});

const event = (type: Interaction['type'], personId: string, at: string, extra: Partial<Interaction> = {}): Interaction => ({
  id: `int_${type}_${personId}_${at}`, type, personId, at, outcome: 'ok', ...extra,
});

describe('funnel', () => {
  it('counts distinct people per stage and shares each against everyone discovered', () => {
    const input = state([
      event('invite_sent', 'per_1', '2026-10-01T00:00:00.000Z'),
      event('invite_sent', 'per_2', '2026-10-01T00:00:00.000Z'),
      event('accept_detected', 'per_1', '2026-10-02T00:00:00.000Z'),
      event('message_sent', 'per_1', '2026-10-03T00:00:00.000Z'),
    ]);
    const { steps } = funnel(input);
    expect(steps.map((step) => [step.key, step.count])).toEqual([
      ['discovered', 3], ['invited', 2], ['accepted', 1], ['messaged', 1], ['replied', 0],
    ]);
    // Every share is of the 3 discovered, never of the previous stage — a
    // later stage is not a guaranteed subset of the one before it.
    expect(steps[1]?.percentOfDiscovered).toBe(67);
    expect(steps[2]?.percentOfDiscovered).toBe(33);
    expect(steps[3]?.percentOfDiscovered).toBe(33);
    expect(steps[4]?.percentOfDiscovered).toBe(0);
    expect(steps[0]?.percentOfDiscovered).toBeNull();
  });

  it('never reports a stage above 100% even when a later stage outgrows an earlier one', () => {
    // Messaged (via InMail, say) with no logged accept: messaged is not a
    // subset of accepted, so a from-previous-stage percent would read >100%.
    const input = state([
      event('invite_sent', 'per_1', '2026-10-01T00:00:00.000Z'),
      event('accept_detected', 'per_1', '2026-10-02T00:00:00.000Z'),
      event('message_sent', 'per_1', '2026-10-03T00:00:00.000Z'),
      event('message_sent', 'per_2', '2026-10-03T00:00:00.000Z'),
      event('message_sent', 'per_3', '2026-10-03T00:00:00.000Z'),
    ]);
    const { steps } = funnel(input);
    expect(steps.map((step) => step.count)).toEqual([3, 1, 1, 3, 0]);
    for (const step of steps) {
      expect(step.percentOfDiscovered === null || step.percentOfDiscovered <= 100).toBe(true);
    }
  });

  it('reports zero-safe shares on an empty store', () => {
    const { steps } = funnel(state([]));
    expect(steps.map((step) => step.count)).toEqual([3, 0, 0, 0, 0]);
    expect(steps.every((step) => step.percentOfDiscovered === null || step.percentOfDiscovered === 0)).toBe(true);
  });

  it('counts a repeated event for one person once', () => {
    const input = state([
      event('invite_sent', 'per_1', '2026-10-01T00:00:00.000Z'),
      event('invite_sent', 'per_1', '2026-10-02T00:00:00.000Z'),
    ]);
    expect(funnel(input).steps[1]?.count).toBe(1);
  });
});

describe('groupRates', () => {
  it('counts a person once even when they were both invited and messaged in the same group', () => {
    // per_1 gets an invite and a message, both tagged variant "none", before
    // replying once. The old implementation counted "replied" once per send
    // event, so this person alone produced replied: 2 — a dashboard showing
    // "2 replied" when only one person ever had.
    const input = state([
      event('invite_sent', 'per_1', '2026-10-01T00:00:00.000Z'),
      event('message_sent', 'per_1', '2026-10-01T01:00:00.000Z'),
      event('reply_logged', 'per_1', '2026-10-01T02:00:00.000Z'),
    ]);
    const { totals, groups } = groupRates(input, 'variant');
    expect(totals).toMatchObject({ sent: 1, replied: 1 });
    expect(groups).toEqual([{
      key: 'none', sent: 1, accepted: 0, replied: 1, acceptRate: 0, replyRate: 100,
      confidence: 'low', positive: 0, neutral: 0, negative: 0, positiveRate: 0,
    }]);
  });

  it('labels a variant group with its code and name, and leaves untagged and unknown keys unlabeled', () => {
    const input = state([
      event('message_sent', 'per_1', '2026-10-01T00:00:00.000Z', { variant: 'var_a' }),
      event('message_sent', 'per_2', '2026-10-01T00:00:00.000Z', { variant: 'var_gone' }),
      event('message_sent', 'per_3', '2026-10-01T00:00:00.000Z'),
    ], { variants: [{ id: 'var_a', code: 'M1', name: 'advice-first', stage: 'first_message', template: '' }] });
    const byKey = new Map(groupRates(input, 'variant').groups.map((group) => [group.key, group.label]));
    expect(byKey.get('var_a')).toBe('M1 · advice-first');
    expect(byKey.get('var_gone')).toBeUndefined();
    expect(byKey.get('none')).toBeUndefined();
  });

  it('bases accept rate on people invited, not on everyone sent to', () => {
    // Two invites (one accepted) and two messages to different people, none
    // of which can themselves be "accepted". Accept rate should be 1/2
    // invited, not 1/4 of everyone reached.
    const input = state([
      event('invite_sent', 'per_1', '2026-10-01T00:00:00.000Z'),
      event('accept_detected', 'per_1', '2026-10-01T01:00:00.000Z'),
      event('invite_sent', 'per_2', '2026-10-01T00:00:00.000Z'),
      event('message_sent', 'per_3', '2026-10-01T00:00:00.000Z'),
    ]);
    const { totals } = groupRates(input, 'variant');
    expect(totals.sent).toBe(3);
    expect(totals.accepted).toBe(1);
    expect(totals.acceptRate).toBe(50);
  });

  it('reports zero-safe rates for an empty store', () => {
    const { totals, groups } = groupRates(state([]), 'variant');
    expect(groups).toEqual([]);
    expect(totals).toEqual({ sent: 0, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0 });
  });
});

describe('rates never exceed 100%', () => {
  // Day 1: three people are only invited. Day 2: one of them is messaged and replies.
  // Replies used to be credited to the invite day too, so day 1 read "3 replied" against
  // zero messages, and a day with one message and several earlier invites read above 100%.
  const input = state([
    event('invite_sent', 'per_1', '2026-10-01T00:00:00.000Z'),
    event('invite_sent', 'per_2', '2026-10-01T00:00:00.000Z'),
    event('invite_sent', 'per_3', '2026-10-01T00:00:00.000Z'),
    event('accept_detected', 'per_1', '2026-10-01T05:00:00.000Z'),
    event('message_sent', 'per_1', '2026-10-02T00:00:00.000Z'),
    event('message_sent', 'per_2', '2026-10-03T00:00:00.000Z'),
    event('message_sent', 'per_3', '2026-10-03T01:00:00.000Z'),
    event('reply_logged', 'per_1', '2026-10-04T00:00:00.000Z'),
    event('reply_logged', 'per_2', '2026-10-04T00:00:00.000Z'),
  ]);

  it('credits a reply to the day the message went out, not the day of the invite', () => {
    const points = ratesOverTime(input, { bucket: 'day' });
    expect(points.find((p) => p.bucket === '2026-10-01')).toMatchObject({ invited: 3, messaged: 0, replied: 0, replyRate: 0 });
    expect(points.find((p) => p.bucket === '2026-10-02')).toMatchObject({ messaged: 1, replied: 1, replyRate: 100 });
    expect(points.find((p) => p.bucket === '2026-10-03')).toMatchObject({ messaged: 2, replied: 1, replyRate: 50 });
    for (const point of points) {
      expect(point.replyRate).toBeLessThanOrEqual(100);
      expect(point.acceptRate).toBeLessThanOrEqual(100);
      expect(point.replied).toBeLessThanOrEqual(point.messaged);
      expect(point.accepted).toBeLessThanOrEqual(point.invited);
    }
  });

  it('credits an accept to the day of the invite only', () => {
    const points = ratesOverTime(input, { bucket: 'day' });
    expect(points.find((p) => p.bucket === '2026-10-01')).toMatchObject({ invited: 3, accepted: 1, acceptRate: 33 });
    expect(points.find((p) => p.bucket === '2026-10-02')?.accepted).toBe(0);
  });

  it('keeps every group and the totals at or under 100% as well', () => {
    for (const by of ['day', 'variant', 'company'] as const) {
      const { groups, totals } = groupRates(input, by);
      for (const g of groups) { expect(g.replyRate).toBeLessThanOrEqual(100); expect(g.acceptRate).toBeLessThanOrEqual(100); }
      expect(totals.replyRate).toBeLessThanOrEqual(100);
      expect(totals.acceptRate).toBeLessThanOrEqual(100);
    }
  });
});

describe('ratesOverTime', () => {
  it('buckets by day, ascending, and never divides by zero', () => {
    const input = state([
      event('invite_sent', 'per_1', '2026-10-01T10:00:00.000Z'),
      event('accept_detected', 'per_1', '2026-10-01T11:00:00.000Z'),
      event('invite_sent', 'per_2', '2026-10-03T10:00:00.000Z'),
    ]);
    const points = ratesOverTime(input, { bucket: 'day' });
    expect(points.map((point) => point.bucket)).toEqual(['2026-10-01', '2026-10-03']);
    expect(points[0]).toMatchObject({ sent: 1, accepted: 1, acceptRate: 100 });
    expect(points[1]).toMatchObject({ sent: 1, accepted: 0, acceptRate: 0 });
  });

  it('reports invited and messaged per day so a day with no messages has no reply rate to plot', () => {
    const input = state([
      event('invite_sent', 'per_1', '2026-10-01T10:00:00.000Z'),
      event('message_sent', 'per_2', '2026-10-02T10:00:00.000Z'),
      event('message_sent', 'per_3', '2026-10-02T11:00:00.000Z'),
      event('invite_sent', 'per_3', '2026-10-02T12:00:00.000Z'),
    ]);
    const points = ratesOverTime(input, { bucket: 'day' });
    expect(points[0]).toMatchObject({ invited: 1, messaged: 0 });
    expect(points[1]).toMatchObject({ invited: 1, messaged: 2 });
  });

  it('returns an empty series for a store with no sends', () => {
    expect(ratesOverTime(state([]), { bucket: 'day' })).toEqual([]);
  });

  it('buckets a week to its Monday', () => {
    const input = state([event('invite_sent', 'per_1', '2026-10-07T10:00:00.000Z')]);
    expect(ratesOverTime(input, { bucket: 'week' })[0]?.bucket).toBe('2026-10-05');
  });
});

describe('pacingStatus', () => {
  it('reports counts against the configured caps', () => {
    const input = state([
      event('invite_sent', 'per_1', '2026-10-20T01:00:00.000Z'),
      event('invite_sent', 'per_2', '2026-10-15T01:00:00.000Z'),
      event('message_sent', 'per_3', '2026-10-20T02:00:00.000Z'),
    ]);
    const { rows, decisions } = pacingStatus(input, NOW);
    expect(rows).toEqual([
      { kind: 'invite', label: 'connection requests', today: 1, week: 2, dailyCap: 10, weeklyCap: 40 },
      { kind: 'message', label: 'messages', today: 1, week: 1, dailyCap: 25, weeklyCap: null },
    ]);
    expect(decisions.invite.allowed).toBe(true);
    expect(decisions.message.allowed).toBe(true);
  });

  it('marks a cap as blocked at the boundary and supplies the next slot', () => {
    const settings = { ...DEFAULT_SETTINGS, invitesPerDay: 1 };
    const input = state([event('invite_sent', 'per_1', '2026-10-20T01:00:00.000Z')], { settings });
    const { decisions } = pacingStatus(input, NOW);
    expect(decisions.invite.allowed).toBe(false);
    expect(decisions.invite.nextSlotAt).toBe('2026-10-21T01:00:00.000Z');
  });
});

describe('a message sent outside the app', () => {
  const outside = (personId: string, at: string, extra: Partial<Interaction> = {}) => event('message_external', personId, at, extra);

  it('is not an app send in the funnel, the rates, the send counts or the pacing rows', () => {
    const input = state([
      outside('per_1', '2026-10-20T01:00:00.000Z', { variant: 'v_a' }),
      event('reply_logged', 'per_1', '2026-10-20T03:00:00.000Z', { sentiment: 'positive' }),
      event('message_sent', 'per_2', '2026-10-20T02:00:00.000Z', { variant: 'v_b' }),
    ]);
    expect(funnel(input).steps.find((step) => step.key === 'messaged')?.count).toBe(1);
    const byVariant = groupRates(input, 'variant');
    expect(byVariant.groups.map((group) => group.key)).toEqual(['v_b']);
    expect(byVariant.totals.sent).toBe(1);
    expect(ratesOverTime(input, { bucket: 'day' }).reduce((total, point) => total + point.sent, 0)).toBe(1);
    expect(pacingStatus(input, NOW).rows.find((row) => row.kind === 'message')).toMatchObject({ today: 1, week: 1 });
  });
});
