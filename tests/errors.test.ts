import { describe, expect, it } from 'vitest';
import { AppError, ok, toToolResult } from '../src/errors.js';

describe('error shaping', () => {
  it('serialises an AppError into a tool result with a remedy', () => {
    const result = toToolResult(new AppError('SESSION_EXPIRED', 'no session', 'run npm run login'));
    expect(result).toEqual({
      ok: false,
      error: { code: 'SESSION_EXPIRED', message: 'no session', remedy: 'run npm run login' },
    });
  });

  it('maps an unknown throw to a generic code without leaking a stack', () => {
    const result = toToolResult(new Error('boom'));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_INPUT');
      expect(result.error.remedy).toBeTruthy();
      expect(JSON.stringify(result)).not.toContain('at ');
    }
  });

  it('wraps data on success', () => {
    expect(ok({ a: 1 })).toEqual({ ok: true, data: { a: 1 } });
  });
});
