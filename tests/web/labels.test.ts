import { describe, expect, it } from 'vitest';
import { statusLabel, variantLabel } from '@/lib/labels';

describe('labels', () => {
  it('turns enum values into sentence case', () => {
    expect(statusLabel('not_reached_out')).toBe('Not reached out');
    expect(statusLabel('campaign_started')).toBe('Campaign started');
    expect(statusLabel('')).toBe('');
  });

  it('cleans stored variant names for display', () => {
    expect(variantLabel('Already applied — ask for insight')).toBe('Already applied, ask for insight');
    expect(variantLabel('startup outreach')).toBe('Startup outreach');
    expect(variantLabel('ghosted - by hr 1')).toBe('Ghosted, by hr 1');
  });
});
