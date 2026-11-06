import { describe, expect, it } from 'vitest';
import { assertSupportedNode, MIN_NODE } from '../../src/runtime/node-version.js';

describe('assertSupportedNode', () => {
  it('accepts 22.13 and anything newer', () => {
    for (const v of ['22.13.0', '22.13.1', '22.20.0', '23.0.0', '24.11.1', '100.0.0']) {
      expect(() => assertSupportedNode(v)).not.toThrow();
    }
  });

  it('rejects older versions with a clear message naming what it found', () => {
    for (const v of ['22.12.9', '22.0.0', '20.18.1', '18.20.4']) {
      expect(() => assertSupportedNode(v)).toThrow(`linkedin-mcp needs Node >= 22.13 (found ${v})`);
    }
  });

  it('rejects an unparseable version', () => {
    expect(() => assertSupportedNode('garbage')).toThrow('linkedin-mcp needs Node >= 22.13 (found garbage)');
  });

  it('checks the running Node by default (the suite itself runs on a supported Node)', () => {
    expect(() => assertSupportedNode()).not.toThrow();
    expect(MIN_NODE).toEqual({ major: 22, minor: 13 });
  });
});
