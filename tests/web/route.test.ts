import { describe, expect, it } from 'vitest';
import { formatHash, parseHash } from '@/lib/route';

describe('hash routes', () => {
  it('round-trips each tab, with a campaign or person where one is open', () => {
    for (const route of [
      { tab: 'board', campaignId: null, personId: null },
      { tab: 'outreach', campaignId: null, personId: null },
      { tab: 'campaigns', campaignId: null, personId: null },
      { tab: 'campaigns', campaignId: 'cmp_1-a', personId: null },
      { tab: 'people', campaignId: null, personId: 'per_9' },
      { tab: 'insights', campaignId: null, personId: null },
    ] as const) {
      expect(parseHash(formatHash(route))).toEqual(route);
    }
  });

  it('falls back to the board for an empty or unknown hash, and ignores a bad id', () => {
    expect(parseHash('')).toEqual({ tab: 'board', campaignId: null, personId: null });
    expect(parseHash('#/nope/x')).toEqual({ tab: 'board', campaignId: null, personId: null });
    expect(parseHash('#/campaigns/../etc')).toEqual({ tab: 'campaigns', campaignId: null, personId: null });
    expect(parseHash('#/people/a b')).toEqual({ tab: 'people', campaignId: null, personId: null });
  });

  it('keeps an id only on the tab that owns it', () => {
    expect(parseHash('#/board/cmp_1')).toEqual({ tab: 'board', campaignId: null, personId: null });
    expect(formatHash({ tab: 'board', campaignId: 'cmp_1', personId: 'per_1' })).toBe('#/board');
  });
});
