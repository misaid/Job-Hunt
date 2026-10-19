import { describe, expect, it } from 'vitest';
import { ensureSession, hasSessionCookie } from '../../src/browser/session.js';
import type { SessionHandle } from '../../src/browser/session.js';

const cookie = (name: string, value = 'x'.repeat(120)) => ({ name, value });

describe('hasSessionCookie', () => {
  it('requires a non-trivial li_at value', () => {
    expect(hasSessionCookie([cookie('li_at')])).toBe(true);
    expect(hasSessionCookie([])).toBe(false);
    expect(hasSessionCookie([{ name: 'li_at', value: '' }])).toBe(false);
    expect(hasSessionCookie([{ name: 'li_at', value: 'short' }])).toBe(false);
    expect(hasSessionCookie([cookie('JSESSIONID')])).toBe(false);
  });
});

describe('ensureSession', () => {
  const fakeHandle = (url: string, cookies: Array<{ name: string; value: string }>): SessionHandle => ({
    context: { cookies: async () => cookies } as never,
    page: { goto: async () => null, url: () => url } as never,
    close: async () => undefined,
  });

  it('returns valid info for a feed URL with the session cookie', async () => {
    const info = await ensureSession(fakeHandle('https://www.linkedin.com/feed/', [cookie('li_at')]));
    expect(info.valid).toBe(true);
    expect(info.capturedAt).toBeTruthy();
  });

  it('throws SESSION_EXPIRED when LinkedIn redirects to the login wall', async () => {
    try {
      await ensureSession(fakeHandle('https://www.linkedin.com/login', [cookie('li_at')]));
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('SESSION_EXPIRED');
    }
  });

  it('throws SESSION_EXPIRED when the cookie is missing', async () => {
    try {
      await ensureSession(fakeHandle('https://www.linkedin.com/feed/', []));
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('SESSION_EXPIRED');
      expect((err as Error).message).toMatch(/no session cookie/i);
    }
  });

  it('caches a positive check for maxAgeMs', async () => {
    let navigations = 0;
    const handle = fakeHandle('https://www.linkedin.com/feed/', [cookie('li_at')]);
    handle.page.goto = (async () => { navigations += 1; return null; }) as never;
    await ensureSession(handle);
    await ensureSession(handle);
    expect(navigations).toBe(1);
  });
});
