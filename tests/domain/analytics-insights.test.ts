import { describe, expect, it } from 'vitest';
import { applicationHeatmap, attentionCounts, campaignLeaderboard, jobPipeline, sendHeatmap, type AnalyticsInput } from '../../src/domain/analytics.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import type { Interaction, Job } from '../../src/types.js';

const base = (over: Partial<AnalyticsInput>): AnalyticsInput => ({
  campaigns: [], jobs: [], people: [], targets: [], approvals: [], variants: [], media: [],
  settings: { ...DEFAULT_SETTINGS, timezone: 'UTC' }, interactions: [], ...over,
});

const sent = (id: string, at: string, over: Partial<Interaction> = {}): Interaction => ({ id, type: 'message_sent', personId: 'per_1', at, outcome: 'ok', ...over });

describe('sendHeatmap', () => {
  const now = new Date('2026-10-21T12:00:00.000Z'); // Wednesday, so this week starts Monday 2026-10-19.

  it('counts delivered sends by weekday and week in the settings timezone', () => {
    const heat = sendHeatmap(base({ interactions: [
      sent('1', '2026-10-19T08:00:00.000Z'),
      sent('2', '2026-10-19T18:00:00.000Z'),
      sent('3', '2026-10-12T10:00:00.000Z', { type: 'invite_sent' }),
      sent('4', '2026-10-05T11:00:00.000Z'),
      sent('5', '2026-09-28T12:00:00.000Z'),
      sent('6', '2026-10-19T08:00:00.000Z', { outcome: 'error' }),
      sent('7', '2026-10-19T08:00:00.000Z', { type: 'reply_logged' }),
    ] }), now);
    expect(heat.weeks).toEqual(['This week', 'Last week', '2 weeks ago', '3 weeks ago']);
    expect(heat.rows[0]).toEqual({ day: 'Mon', counts: [2, 1, 1, 1] });
    expect(heat.rows[1]).toEqual({ day: 'Tue', counts: [0, 0, 0, 0] });
    expect(heat.max).toBe(2);
  });

  it('uses the configured timezone for the weekday and week', () => {
    const heat = sendHeatmap(base({
      settings: { ...DEFAULT_SETTINGS, timezone: 'America/Edmonton' },
      interactions: [sent('1', '2026-10-19T02:00:00.000Z')], // Sunday evening in Edmonton, Monday in UTC.
    }), now);
    expect(heat.rows[6]).toEqual({ day: 'Sun', counts: [0, 1, 0, 0] });
    expect(heat.rows[0]).toEqual({ day: 'Mon', counts: [0, 0, 0, 0] });
  });

  it('ignores sends outside the four-week window', () => {
    const heat = sendHeatmap(base({ interactions: [
      sent('old', '2026-09-27T12:00:00.000Z'),
      sent('future', '2026-10-22T12:00:00.000Z'),
    ] }), now);
    expect(heat.max).toBe(0);
    expect(heat.rows.flatMap((row) => row.counts)).toEqual(Array(28).fill(0));
  });

  it('is all zeros with no sends and falls back to UTC for a bad timezone', () => {
    const empty = sendHeatmap(base({ settings: { ...DEFAULT_SETTINGS, timezone: 'Not/AZone' } }), now);
    expect(empty.max).toBe(0);
    expect(empty.rows).toHaveLength(7);
  });
});

const job = (id: string, status: Job['status']): Job => ({
  id, postingId: id, title: id, company: 'A', location: '', workplaceType: 'remote', url: '', postedText: '', postedAt: null, status,
  firstSeenAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
});

describe('jobPipeline', () => {
  it('counts jobs per board stage and ignores new, rejected and cleared ones', () => {
    const rows = jobPipeline(base({ jobs: [job('a', 'applied'), job('b', 'applied'), job('c', 'offer'), job('d', 'new'), job('e', 'skipped'), job('f', 'rejected')] }));
    expect(rows).toEqual([
      { stage: 'applied', label: 'Applied', count: 2 },
      { stage: 'phone_screen', label: 'Phone screen', count: 0 },
      { stage: 'onsite', label: 'Onsite', count: 0 },
      { stage: 'offer', label: 'Offer', count: 1 },
    ]);
  });
});

describe('campaign_started jobs', () => {
  it('a campaign_started job is not counted as applied', () => {
    const input = base({ jobs: [job('a', 'campaign_started'), job('b', 'applied')] });
    const rows = jobPipeline(input);
    expect(rows.map((row) => row.stage)).toEqual(['applied', 'phone_screen', 'onsite', 'offer']);
    expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(1);
    expect(rows.find((row) => row.stage === 'applied')?.count).toBe(1);
  });
});

describe('applicationHeatmap', () => {
  const applied = (id: string, at: string, later: string[] = []): Job => ({
    ...job(id, 'applied'),
    history: [{ status: 'applied', at }, ...later.map((entry) => ({ status: 'phone_screen' as const, at: entry }))],
  });
  it('buckets each job once by its first applied day across four Monday-start weeks', () => {
    const heat = applicationHeatmap(base({ jobs: [
      applied('a', '2026-10-19T08:00:00.000Z', ['2026-10-20T08:00:00.000Z']),
      applied('b', '2026-10-19T18:00:00.000Z'),
      applied('c', '2026-10-12T10:00:00.000Z'),
      applied('d', '2026-10-05T11:00:00.000Z'),
      applied('e', '2026-09-28T12:00:00.000Z'),
    ] }), new Date('2026-10-21T12:00:00.000Z'));

    expect(heat.weeks).toEqual(['This week', 'Last week', '2 weeks ago', '3 weeks ago']);
    expect(heat.rows[0]).toEqual({ day: 'Mon', counts: [2, 1, 1, 1] });
    expect(heat.rows[1]).toEqual({ day: 'Tue', counts: [0, 0, 0, 0] });
    expect(heat.max).toBe(2);
  });

  it('uses the configured timezone for the weekday and week', () => {
    const heat = applicationHeatmap(base({
      settings: { ...DEFAULT_SETTINGS, timezone: 'America/Edmonton' },
      jobs: [applied('a', '2026-10-19T02:00:00.000Z')], // Sunday evening in Edmonton, Monday in UTC.
    }), new Date('2026-10-21T12:00:00.000Z'));
    expect(heat.rows[6]).toEqual({ day: 'Sun', counts: [0, 1, 0, 0] });
    expect(heat.rows[0]).toEqual({ day: 'Mon', counts: [0, 0, 0, 0] });
  });

  it('ignores jobs without an applied milestone and dates outside the four-week window', () => {
    const heat = applicationHeatmap(base({ jobs: [
      job('a', 'applied'),
      applied('b', '2026-09-27T12:00:00.000Z'),
      applied('c', '2026-10-22T12:00:00.000Z'),
    ] }), new Date('2026-10-21T12:00:00.000Z'));
    expect(heat.max).toBe(0);
    expect(heat.rows.flatMap((row) => row.counts)).toEqual(Array(28).fill(0));
  });
});

describe('campaignLeaderboard', () => {
  const camp = (id: string) => ({ id, company: id, roleTitle: 'r', jobDescription: '', status: 'active' as const, createdAt: '2026-10-01T00:00:00.000Z' });
  const target = (campaignId: string, personId: string, status: 'messaged' | 'replied' | 'not_reached_out') => ({
    campaignId, personId, score: 10, status, updatedAt: '2026-10-02T00:00:00.000Z',
    scoreBreakdown: { functionRelevance: 0, persona: 0, personaKind: 'other' as const, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 0 },
  });

  it('ranks contacted campaigns by reply rate, then volume, and skips untouched ones', () => {
    const rows = campaignLeaderboard(base({
      campaigns: [camp('low'), camp('high'), camp('idle')],
      targets: [target('low', 'p1', 'messaged'), target('low', 'p2', 'messaged'), target('high', 'p3', 'replied'), target('idle', 'p4', 'not_reached_out')],
    }), 5);
    expect(rows.map((r) => r.company)).toEqual(['high', 'low']);
  });

  it('honours the limit', () => {
    const rows = campaignLeaderboard(base({ campaigns: [camp('a'), camp('b')], targets: [target('a', 'p1', 'messaged'), target('b', 'p2', 'messaged')] }), 1);
    expect(rows).toHaveLength(1);
  });
});

describe('attentionCounts', () => {
  it('reports the four to-do queues even when empty', () => {
    const rows = attentionCounts(base({}), new Date('2026-10-20T00:00:00.000Z'));
    expect(rows.map((r) => r.rung)).toEqual(['replied_awaiting', 'accepted_not_messaged', 'drafted_unsent', 'followups_due']);
    expect(rows.every((r) => r.count === 0)).toBe(true);
  });
});
