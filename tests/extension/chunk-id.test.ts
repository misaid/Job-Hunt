import { describe, expect, it } from 'vitest';

describe('native host chunk ids', () => {
  it('keeps oversized event chunk ids distinct within one millisecond', async () => {
    const module = await import('../../bin/chunk-id.mjs') as {
      createChunkIdGenerator: (now?: () => number) => () => string;
    };
    const next = module.createChunkIdGenerator(() => 1_700_000_000_000);

    expect(next()).not.toBe(next());
  });
});
