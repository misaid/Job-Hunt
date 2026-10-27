import { describe, expect, it } from 'vitest';
import { groupRates, type AnalyticsInput } from '../../src/domain/analytics.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import type { Interaction } from '../../src/types.js';

const person = (n: number) => ({
  id: `per_${n}`, profileSlug: `p${n}`, name: `P${n}`, headline: '', company: 'Acme',
  profileUrl: `https://www.linkedin.com/in/p${n}`, degree: 2 as const, relationship: 'none' as const,
  discoveredAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
});

const interaction = (overrides: Partial<Interaction> & Pick<Interaction, 'type' | 'personId'>): Interaction => ({
  id: `int_${Math.random().toString(36).slice(2)}`,
  at: '2026-10-01T00:00:00.000Z',
  outcome: 'ok',
  ...overrides,
});

const state = (interactions: Interaction[]): AnalyticsInput => ({
  campaigns: [], jobs: [], people: [], targets: [], approvals: [], variants: [],
  interactions,
  settings: { ...DEFAULT_SETTINGS },
});

describe('groupRates confidence and sentiment', () => {
  it('labels a small sample as low confidence and counts sentiment', () => {
    const input = state([
      interaction({ type: 'message_sent', personId: 'per_1', variant: 'v1' }),
      interaction({ type: 'reply_logged', personId: 'per_1', variant: 'v1', sentiment: 'positive', at: '2026-10-02T00:00:00.000Z' }),
      interaction({ type: 'reply_logged', personId: 'per_2', variant: 'v1', sentiment: 'negative', at: '2026-10-02T00:00:00.000Z' }),
    ]);
    const group = groupRates(input, 'variant').groups[0];
    expect(group?.sent).toBe(1);
    expect(group?.confidence).toBe('low');
    expect(group?.positive).toBe(1);
    expect(group?.negative).toBe(1);
    expect(group?.neutral).toBe(0);
    expect(group?.positiveRate).toBe(50);
  });

  it('uses medium at five sends and good at twenty', () => {
    const many = (count: number) => state(Array.from({ length: count }, (_, index) =>
      interaction({ type: 'message_sent', personId: `per_${index}`, variant: 'v1' })));
    expect(groupRates(many(4), 'variant').groups[0]?.confidence).toBe('low');
    expect(groupRates(many(5), 'variant').groups[0]?.confidence).toBe('medium');
    expect(groupRates(many(20), 'variant').groups[0]?.confidence).toBe('good');
  });

  it('returns zero sentiment counts when nobody replied', () => {
    const group = groupRates(state([interaction({ type: 'message_sent', personId: 'per_1', variant: 'v1' })]), 'variant').groups[0];
    expect(group).toMatchObject({ positive: 0, neutral: 0, negative: 0, positiveRate: 0 });
  });
});
