import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';

const threadHtml = fs.readFileSync(path.join('tests', 'fixtures', 'thread.html'), 'utf8');
const jobHtml = fs.readFileSync(path.join('tests', 'fixtures', 'job-detail.html'), 'utf8');

function handle(page: Record<string, unknown>): SessionHandle {
  return {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] } as never,
    page: page as never,
    close: async () => undefined,
  };
}

describe('getJobDescription', () => {
  it('navigates to the posting and returns readable text', async () => {
    const navigations: string[] = [];
    const browser = new PlaywrightBrowser(handle({
      goto: async (url: string) => { navigations.push(url); return null; },
      content: async () => jobHtml,
      waitForTimeout: async () => undefined,
      url: () => 'https://www.linkedin.com/jobs/view/1/',
      screenshot: async () => undefined,
    }), '/tmp');

    const result = await browser.getJobDescription('https://www.linkedin.com/jobs/view/1/');
    expect(navigations.at(-1)).toBe('https://www.linkedin.com/jobs/view/1/');
    expect(result.description).toContain('Staff Platform Engineer');
  });

  it('refuses a non-job URL before navigating', async () => {
    const browser = new PlaywrightBrowser(handle({}), '/tmp');
    await expect(browser.getJobDescription('https://example.com/job')).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('reports SELECTOR_FAILED when the page has no description', async () => {
    const browser = new PlaywrightBrowser(handle({
      goto: async () => null,
      content: async () => '<html><body>Sign in</body></html>',
      waitForTimeout: async () => undefined,
      url: () => 'https://www.linkedin.com/jobs/view/1/',
      screenshot: async () => undefined,
    }), '/tmp');
    await expect(browser.getJobDescription('https://www.linkedin.com/jobs/view/1/')).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });
});

describe('readThread', () => {
  it('opens the verified conversation and parses messages without clicking send', async () => {
    const navigations: string[] = [];
    const clicks: string[] = [];
    const bubble = {
      locator: (selector: string) => ({
        first: () => ({
          innerText: async () => (selector === 'header' ? 'Dana Reed\nActive now' : ''),
          waitFor: async () => undefined,
        }),
        allInnerTexts: async () => [],
      }),
    };
    const bubbles = {
      filter: () => bubbles,
      count: async () => 1,
      nth: () => bubble,
    };
    const page = {
      goto: async (url: string) => { navigations.push(url); return null; },
      content: async () => threadHtml,
      waitForTimeout: async () => undefined,
      url: () => 'https://www.linkedin.com/in/dana-reed/',
      getByRole: () => ({ first: () => ({ click: async () => { clicks.push('message-link'); } }) }),
      locator: () => ({ filter: () => ({ count: async () => 0 }) }),
      frames: () => [{ locator: () => bubbles }],
      screenshot: async () => undefined,
      keyboard: { press: async () => undefined },
    };

    const browser = new PlaywrightBrowser(handle(page), '/tmp');
    const messages = await browser.readThread('dana-reed', 'Dana Reed');

    expect(navigations).toContain('https://www.linkedin.com/in/dana-reed/');
    expect(clicks).toEqual(['message-link']);
    expect(clicks).not.toContain('send');
    expect(messages.map((message) => message.direction)).toEqual(['in', 'out', 'in']);
  });
});
