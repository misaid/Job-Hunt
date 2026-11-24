import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';

const threadHtml = fs.readFileSync(path.join('tests', 'fixtures', 'thread.html'), 'utf8');
const jobHtml = fs.readFileSync(path.join('tests', 'fixtures', 'job-detail.html'), 'utf8');
const overlayHtml = fs.readFileSync(path.join('tests', 'fixtures', 'thread-overlay.html'), 'utf8');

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

function threadPage(opts: { bubbleHtml: string; content: string; shadow: string; navigations: string[]; clicks: string[] }) {
  const bubble = {
    // The verified bubble's own element, as Playwright's locator.evaluate hands it to the in-page function.
    evaluate: async (fn: (el: unknown) => unknown) => fn({ outerHTML: opts.bubbleHtml, querySelector: () => null }),
    getByRole: () => ({
      first: () => ({
        isVisible: async () => false,
        isEnabled: async () => false,
        click: async () => undefined,
      }),
    }),
    locator: (selector: string) => ({
      first: () => ({
        innerText: async () => (selector === 'header' ? 'Dana Reed\nActive now' : ''),
        waitFor: async () => undefined,
      }),
      allInnerTexts: async () => [],
    }),
  };
  const bubbles = { filter: () => bubbles, count: async () => 1, nth: () => bubble };
  return {
    goto: async (url: string) => { opts.navigations.push(url); return null; },
    content: async () => opts.content,
    // The whole shadow root, holding every open bubble; a read must never parse it.
    evaluate: async () => opts.shadow,
    waitForTimeout: async () => undefined,
    url: () => 'https://www.linkedin.com/in/dana-reed/',
    getByRole: () => ({ first: () => ({ click: async () => { opts.clicks.push('message-link'); } }) }),
    locator: () => ({ first: () => ({ getAttribute: async () => undefined }), filter: () => ({ count: async () => 0 }) }),
    frames: () => [{ locator: () => bubbles }],
    screenshot: async () => undefined,
    keyboard: { press: async () => undefined },
  };
}

describe('readThread', () => {
  it('opens the verified conversation and parses messages without clicking send', async () => {
    const navigations: string[] = [];
    const clicks: string[] = [];
    const browser = new PlaywrightBrowser(handle(threadPage({ bubbleHtml: threadHtml, content: '<html><body>profile</body></html>', shadow: '', navigations, clicks })), '/tmp');
    const messages = await browser.readThread('dana-reed', 'Dana Reed');

    expect(navigations).toContain('https://www.linkedin.com/in/dana-reed/');
    expect(clicks).toEqual(['message-link']);
    expect(clicks).not.toContain('send');
    expect(messages.map((message) => message.direction)).toEqual(['in', 'out', 'in']);
  });

  it('reads the verified bubble\'s own messages, and nothing else the page or the shadow root holds', async () => {
    const navigations: string[] = [];
    const clicks: string[] = [];
    // The page and the shadow root also hold another person's open conversation.
    const browser = new PlaywrightBrowser(handle(threadPage({ bubbleHtml: overlayHtml, content: threadHtml, shadow: `${threadHtml}\n${overlayHtml}`, navigations, clicks })), '/tmp');
    const messages = await browser.readThread('dana-reed', 'Dana Reed');
    expect(messages.map((message) => [message.direction, message.text])).toEqual([
      ['in', 'Hello'],
      ['out', 'Thanks for reaching out & saying hi.'],
      ['in', 'Why did you reach out? I have a question.'],
    ]);
    expect(clicks).toEqual(['message-link']);
  });
});
