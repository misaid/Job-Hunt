import { describe, expect, it } from 'vitest';
import { heatLevel } from '@/lib/heat';

describe('heat levels', () => {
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
});
