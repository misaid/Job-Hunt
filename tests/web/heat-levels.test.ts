import { describe, expect, it } from 'vitest';
import { HEAT_CLASS, HEAT_LEVELS, heatLevel } from '@/lib/heat';

describe('heat levels', () => {
  it('uses a five-step ramp with a printable name for the legend', () => {
    expect(HEAT_LEVELS).toEqual(['none', 'low', 'mid', 'high', 'peak']);
  });

  it('bands counts relative to the busiest cell without leaving a gap', () => {
    expect(heatLevel(0, 8)).toBe('none');
    expect(heatLevel(1, 8)).toBe('low');
    expect(heatLevel(2, 8)).toBe('low');
    expect(heatLevel(3, 8)).toBe('mid');
    expect(heatLevel(4, 8)).toBe('mid');
    expect(heatLevel(5, 8)).toBe('high');
    expect(heatLevel(6, 8)).toBe('high');
    expect(heatLevel(7, 8)).toBe('peak');
    expect(heatLevel(8, 8)).toBe('peak');
  });

  it('treats an empty or invalid scale as quiet', () => {
    expect(heatLevel(0, 0)).toBe('none');
    expect(heatLevel(4, 0)).toBe('none');
    expect(heatLevel(-1, 8)).toBe('none');
  });

  it('pairs every level with a theme-driven background and readable ink', () => {
    expect(HEAT_CLASS).toEqual({
      none: 'bg-heat-1 text-heat-1-ink',
      low: 'bg-heat-2 text-heat-2-ink',
      mid: 'bg-heat-3 text-heat-3-ink',
      high: 'bg-heat-4 text-heat-4-ink',
      peak: 'bg-heat-5 text-heat-5-ink',
    });
  });
});
