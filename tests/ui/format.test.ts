import { describe, expect, it } from 'vitest';
import { formatAge, formatCount, formatPercent } from '../../src/ui/format.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');

describe('formatCount', () => {
  it('formats integers and refuses to print NaN', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(1234)).toBe('1,234');
    expect(formatCount(Number.NaN)).toBe('0');
    expect(formatCount(Number.POSITIVE_INFINITY)).toBe('0');
  });
});

describe('formatPercent', () => {
  it('formats a rate and refuses to print NaN', () => {
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(67)).toBe('67%');
    expect(formatPercent(Number.NaN)).toBe('0%');
  });
});

describe('formatAge', () => {
  it('describes recent and older timestamps in words', () => {
    expect(formatAge('2026-10-20T11:59:30.000Z', NOW)).toBe('just now');
    expect(formatAge('2026-10-20T11:45:00.000Z', NOW)).toBe('15 minutes ago');
    expect(formatAge('2026-10-20T09:00:00.000Z', NOW)).toBe('3 hours ago');
    expect(formatAge('2026-10-18T12:00:00.000Z', NOW)).toBe('2 days ago');
  });

  it('singularises one unit and describes a future time', () => {
    expect(formatAge('2026-10-19T12:00:00.000Z', NOW)).toBe('1 day ago');
    expect(formatAge('2026-10-20T12:10:00.000Z', NOW)).toBe('in 10 minutes');
  });

  it('returns an empty string for an unparseable timestamp', () => {
    expect(formatAge('not a date', NOW)).toBe('');
  });
});
