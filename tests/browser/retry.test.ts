import { describe, expect, it, vi } from 'vitest';
import { withRetry } from '../../src/browser/retry.js';

const sleep = async () => undefined;

describe('withRetry', () => {
  it('retries network errors twice then succeeds', async () => {
    let calls = 0;
    const result = await withRetry(async () => {
      calls += 1;
      if (calls < 3) throw Object.assign(new Error('net::ERR_CONNECTION_RESET'), { name: 'Error' });
      return 'ok';
    }, { sleep });
    expect(result).toBe('ok');
    expect(calls).toBe(3);
  });

  it('does not retry non-retryable errors', async () => {
    const fn = vi.fn(async () => { throw Object.assign(new Error('bad selector'), { code: 'SELECTOR_FAILED' }); });
    await expect(withRetry(fn, { sleep })).rejects.toThrow('bad selector');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not retry unknown mutations: only provided isRetryable decides', async () => {
    const fn = vi.fn(async () => { throw new Error('Timeout 30000ms exceeded'); });
    await expect(withRetry(fn, { sleep, isRetryable: () => false })).rejects.toThrow('Timeout');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('gives up after the attempt limit and rethrows the last error', async () => {
    const fn = vi.fn(async () => { throw new Error('net::ERR_TIMED_OUT'); });
    await expect(withRetry(fn, { attempts: 3, sleep })).rejects.toThrow('net::ERR_TIMED_OUT');
    expect(fn).toHaveBeenCalledTimes(3);
  });
});
