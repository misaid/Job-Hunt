import { describe, expect, it } from 'vitest';
import { formatDuration, formatTokens, formatUsd, usageChipText } from '@/lib/format';

describe('formatTokens', () => {
  it('shows the plain integer below 1000', () => {
    expect(formatTokens(0)).toBe('0');
    expect(formatTokens(850)).toBe('850');
    expect(formatTokens(999)).toBe('999');
  });
  it('shows one decimal from 1000 to 9999', () => {
    expect(formatTokens(1000)).toBe('1.0k');
    expect(formatTokens(1234)).toBe('1.2k');
    expect(formatTokens(9949)).toBe('9.9k');
  });
  it('rounds to whole k from 10000, and never prints 10.0k', () => {
    expect(formatTokens(9999)).toBe('10k');
    expect(formatTokens(10000)).toBe('10k');
    expect(formatTokens(12000)).toBe('12k');
    expect(formatTokens(12600)).toBe('13k');
  });
  it('rolls a rounded 999.5 up instead of printing 1000', () => {
    expect(formatTokens(999.6)).toBe('1.0k');
  });
  it('never renders NaN, Infinity or a negative', () => {
    expect(formatTokens(Number.NaN)).toBe('0');
    expect(formatTokens(Number.POSITIVE_INFINITY)).toBe('0');
    expect(formatTokens(-5)).toBe('0');
  });
});

describe('formatUsd', () => {
  it('always has two decimals', () => {
    expect(formatUsd(0.31)).toBe('$0.31');
    expect(formatUsd(2)).toBe('$2.00');
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(1234.567)).toBe('$1,234.57');
  });
  it('never renders NaN', () => {
    expect(formatUsd(Number.NaN)).toBe('$0.00');
  });
});

describe('formatDuration', () => {
  it('reads as milliseconds, seconds, minutes and hours', () => {
    expect(formatDuration(0)).toBe('0 ms');
    expect(formatDuration(420)).toBe('420 ms');
    expect(formatDuration(4200)).toBe('4.2 s');
    expect(formatDuration(75_000)).toBe('1 min 15 s');
    expect(formatDuration(3_600_000)).toBe('1 h 0 min');
    expect(formatDuration(5_460_000)).toBe('1 h 31 min');
  });
});

describe('usageChipText', () => {
  it('renders the header chip text', () => {
    expect(usageChipText({ tokensEst: 12000, costUsd: 0.31 })).toBe('~12k tokens · $0.31 today');
    expect(usageChipText({ tokensEst: 850, costUsd: 0 })).toBe('~850 tokens · $0.00 today');
    expect(usageChipText({ tokensEst: 1234, costUsd: 1.5 })).toBe('~1.2k tokens · $1.50 today');
  });
});
