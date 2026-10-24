import { describe, expect, it } from 'vitest';
import { timeToAccept, timeToReply, type AnalyticsInput } from '../../src/domain/analytics.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import type { Interaction } from '../../src/types.js';

const DAY = '2026-10-19T12:00:00.000Z';

function at(dayOffset: number): string {
  return new Date(new Date(DAY).getTime() + dayOffset * 24 * 60 * 60 * 1000).toISOString();
}

const state = (interactions: Interaction[]): AnalyticsInput => ({
  campaigns: [], jobs: [], people: [], targets: [], approvals: [], variants: [], media: [],
  settings: { ...DEFAULT_SETTINGS },
  interactions,
});

describe('timeToAccept', () => {
  it('buckets the days between an invite and its earliest acceptance, in one-day buckets', () => {
    const result = timeToAccept(state([
      { id: 'i1', type: 'invite_sent', personId: 'per_1', at: at(0), outcome: 'ok' },
      { id: 'i2', type: 'accept_detected', personId: 'per_1', at: at(0.5), outcome: 'ok' },
      { id: 'i3', type: 'invite_sent', personId: 'per_2', at: at(0), outcome: 'ok' },
      { id: 'i4', type: 'accept_detected', personId: 'per_2', at: at(2), outcome: 'ok' },
    ]));
    expect(result.total).toBe(2);
    expect(result.min).toBe(0.5);
    expect(result.max).toBe(2);
    expect(result.unit).toBe('days');
    expect(result.buckets.map((bucket) => bucket.count)).toEqual([1, 0, 1]);
  });

  it('ignores an invite with no later acceptance for that person', () => {
    const result = timeToAccept(state([
      { id: 'i1', type: 'invite_sent', personId: 'per_1', at: at(0), outcome: 'ok' },
    ]));
    expect(result).toEqual({ buckets: [], total: 0, min: 0, max: 0, unit: 'days' });
  });

  it('ignores a failed invite_sent interaction', () => {
    const result = timeToAccept(state([
      { id: 'i1', type: 'invite_sent', personId: 'per_1', at: at(0), outcome: 'error', error: 'ambiguous' },
      { id: 'i2', type: 'accept_detected', personId: 'per_1', at: at(1), outcome: 'ok' },
    ]));
    expect(result.total).toBe(0);
  });
});

describe('timeToReply', () => {
  it('buckets the days between a message and its earliest reply', () => {
    const result = timeToReply(state([
      { id: 'i1', type: 'message_sent', personId: 'per_1', at: at(0), outcome: 'ok' },
      { id: 'i2', type: 'reply_logged', personId: 'per_1', at: at(3), outcome: 'ok' },
    ]));
    expect(result.total).toBe(1);
    expect(result.buckets.map((bucket) => bucket.count)).toEqual([1]);
  });

  it('picks the earliest reply when several follow one message', () => {
    const result = timeToReply(state([
      { id: 'i1', type: 'message_sent', personId: 'per_1', at: at(0), outcome: 'ok' },
      { id: 'i2', type: 'reply_logged', personId: 'per_1', at: at(4), outcome: 'ok' },
      { id: 'i3', type: 'reply_logged', personId: 'per_1', at: at(1), outcome: 'ok' },
    ]));
    expect(result.min).toBe(1);
    expect(result.max).toBe(1);
  });
});
