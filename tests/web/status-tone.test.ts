import { describe, expect, it } from 'vitest';
import { toneFor } from '@/lib/status-tone';

describe('status tones', () => {
  it('finds the status token among other classes and leaves an unknown status untoned', () => {
    expect(toneFor('stat status-offer')).toBe('bg-mint-soft text-mint-ink');
    expect(toneFor('status-something_new')).toBeUndefined();
  });
});
