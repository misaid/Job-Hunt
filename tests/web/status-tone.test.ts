import { describe, expect, it } from 'vitest';
import { STATUS_TONES, toneFor } from '@/lib/status-tone';

describe('status tones', () => {
  it('uses the app tokens, which follow the theme without dark: variants', () => {
    for (const tone of Object.values(STATUS_TONES)) {
      expect(tone).not.toMatch(/dark:/);
      expect(tone).not.toMatch(/\b(emerald|indigo|amber|rose)-|sky-\d/);
    }
    expect(toneFor('status-connected')).toBe('bg-mint-soft text-mint-ink');
    expect(toneFor('status-requested')).toBe('bg-sky-soft text-sky-ink');
    expect(toneFor('status-messaged')).toBe('bg-accent text-accent-foreground');
    expect(toneFor('status-paused')).toBe('bg-sun-soft text-sun-ink');
    expect(toneFor('status-rejected')).toBe('bg-coral-soft text-coral-ink');
  });

  it('finds the status token among other classes and leaves an unknown status untoned', () => {
    expect(toneFor('stat status-offer')).toBe('bg-mint-soft text-mint-ink');
    expect(toneFor('status-something_new')).toBeUndefined();
  });
});
