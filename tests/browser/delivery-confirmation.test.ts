import { describe, expect, it } from 'vitest';
import { deliveredCount, normalizeMessageText } from '../../src/browser/contract.js';

describe('delivery confirmation helpers', () => {
  it('compares the whole text, with whitespace and composition normalized', () => {
    expect(normalizeMessageText('  Hi\n\n  there ')).toBe('Hi there');
    expect(deliveredCount(['Hi there', 'Hi   there\n', 'Hi there!'], 'Hi there')).toBe(2);
    expect(deliveredCount(['café'], 'café')).toBe(1);
  });

  it('does not match on a shared prefix', () => {
    const a = 'Hi Dana, I saw the platform team posting and wanted to ask about the Staff role (v1).';
    const b = 'Hi Dana, I saw the platform team posting and wanted to ask about the Staff role (v2).';
    expect(deliveredCount([a], b)).toBe(0);
    expect(deliveredCount([a, b], b)).toBe(1);
  });
});
