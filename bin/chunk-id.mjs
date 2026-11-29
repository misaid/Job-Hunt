/**
 * Monotonic chunk ids for oversized native host frames. Date.now() alone can
 * repeat within a millisecond, which would interleave two event streams.
 */
export function createChunkIdGenerator(now = Date.now) {
  let sequence = 0;
  return function nextChunkId(prefix = 'event') {
    sequence += 1;
    return `${prefix}-${now()}-${sequence}`;
  };
}

export const nextChunkId = createChunkIdGenerator();
