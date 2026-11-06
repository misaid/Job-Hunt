import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PlaywrightBrowser, type Browser } from '../../src/browser/adapter.js';
import { withBrowserMutex } from '../../src/browser/guarded.js';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';
import type { SessionHandle } from '../../src/browser/session.js';
import { AppError } from '../../src/errors.js';

const experienceHtml = fs.readFileSync(path.join('tests', 'fixtures', 'profile-experience.html'), 'utf8');
const activityHtml = fs.readFileSync(path.join('tests', 'fixtures', 'profile-activity.html'), 'utf8');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fakeSession(failActivity: false | true | 'session' = false) {
  const urls: string[] = [];
  const page = {
    goto: async (url: string) => {
      urls.push(url);
      if (failActivity === 'session' && url.includes('/recent-activity/')) {
        throw new AppError('SESSION_EXPIRED', 'LinkedIn redirected to the login wall.', 'Run `npm run login`.');
      }
      if (failActivity === true && url.includes('/recent-activity/')) throw new Error('net::ERR_FAILED');
      return null;
    },
    content: async () => (urls.at(-1)?.includes('/recent-activity/') ? activityHtml : experienceHtml),
    url: () => urls.at(-1) ?? 'https://www.linkedin.com/feed/',
    waitForTimeout: async () => undefined,
    waitForSelector: async () => ({}),
    evaluate: async () => [],
    screenshot: async () => undefined,
  };
  const handle: SessionHandle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] } as never,
    page: page as never,
    close: async () => undefined,
  };
  return { handle, urls };
}

describe('PlaywrightBrowser.getProfileContext', () => {
  it('navigates exactly twice: profile, then recent activity', async () => {
    const { handle, urls } = fakeSession();
    const browser = new PlaywrightBrowser(handle, 'screenshots', () => new Date('2026-11-05T00:00:00Z'));
    const ctx = await browser.getProfileContext('dana-reed', { postLimit: 5 });
    // ensureSession's one-time feed check is session setup, not a profile read.
    expect(urls.filter((u) => u.includes('/in/'))).toEqual([
      'https://www.linkedin.com/in/dana-reed/',
      'https://www.linkedin.com/in/dana-reed/recent-activity/all/',
    ]);
    expect(ctx.employment?.observedAt).toBe('2026-11-05T00:00:00.000Z');
    expect(ctx.posts.length).toBeGreaterThan(0);
    expect(ctx.posts.length).toBeLessThanOrEqual(5);
  });

  it('clamps postLimit to 0..5', async () => {
    const a = fakeSession();
    const none = await new PlaywrightBrowser(a.handle, 'screenshots').getProfileContext('d', { postLimit: -3 });
    expect(none.posts).toEqual([]);
    const b = fakeSession();
    const many = await new PlaywrightBrowser(b.handle, 'screenshots').getProfileContext('d', { postLimit: 99 });
    expect(many.posts.length).toBeLessThanOrEqual(5);
  });

  it('returns posts: [] with employment intact when the activity page fails', async () => {
    const { handle, urls } = fakeSession(true);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    const ctx = await browser.getProfileContext('dana-reed', { postLimit: 5 });
    expect(ctx.posts).toEqual([]);
    expect(ctx.employment).not.toBeNull();
    expect(urls.some((u) => u.includes('/recent-activity/'))).toBe(true);
  });

  it('rethrows a session error from the activity page instead of returning no posts', async () => {
    const { handle } = fakeSession('session');
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await expect(browser.getProfileContext('dana-reed', { postLimit: 5 })).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
  });

  it('treats a login-wall redirect on the activity page as an expired session', async () => {
    const { handle, urls } = fakeSession();
    const page = handle.page as unknown as { url: () => string };
    page.url = () => (urls.at(-1)?.includes('/recent-activity/') ? 'https://www.linkedin.com/authwall?trk=x' : urls.at(-1) ?? 'https://www.linkedin.com/feed/');
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await expect(browser.getProfileContext('dana-reed', { postLimit: 5 })).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
  });

  it('lets a profile navigation failure propagate', async () => {
    const { handle } = fakeSession();
    (handle.page as unknown as { goto: () => Promise<never> }).goto = async () => { throw new Error('boom'); };
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await expect(browser.getProfileContext('dana-reed', { postLimit: 5 })).rejects.toThrow();
  });
});

describe('getProfileContext through the mutex', () => {
  it('adapter reads with the shared pacing and mutex', async () => {
    const labels: Array<string | null> = [];
    const mutex = new BrowserMutex({ onBusyChange: (_busy, label) => labels.push(label) });
    const log: string[] = [];
    const underlying = {
      getProfileContext: async () => {
        log.push('start'); await sleep(10); log.push('end');
        return { employment: null, posts: [] };
      },
    } as unknown as Browser;
    const guarded = withBrowserMutex(underlying, mutex);
    await Promise.all([
      guarded.getProfileContext('a', { postLimit: 5 }),
      guarded.getProfileContext('b', { postLimit: 5 }),
    ]);
    expect(log).toEqual(['start', 'end', 'start', 'end']);
    expect(labels).toContain('getProfileContext');
  });
});
