import { describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';
import type { MediaCaptureInput, MediaSink } from '../../src/media/sink.js';
import type { MediaRecord } from '../../src/types.js';

const CDN = 'https://media.licdn.com/dms/image/v2/D4E03AQHabc/profile-displayphoto-shrink_100_100/0/1699999999999';

/** Records what would have been written, and the src it was chosen from. */
function recordingSink() {
  const calls: Array<{ input: MediaCaptureInput; wrote: boolean }> = [];
  const sink: MediaSink = {
    async capture(input, writePng) {
      try {
        await writePng('does-not-need-to-exist.png');
        calls.push({ input, wrote: true });
        return { id: 'med_test', ...input, file: 'x.png', capturedAt: 'now' } as MediaRecord;
      } catch {
        return undefined;
      }
    },
  };
  return { sink, calls };
}

interface FakeImage { src: string; screenshotCalls: number }

/**
 * A page whose `locator(selector)` returns a list of images. The selector string
 * itself is asserted by the caller, which is how these tests pin the scoping.
 */
function fakeSession(imagesBySelector: Record<string, FakeImage[]>, html = '') {
  const queried: string[] = [];
  const page = {
    goto: async () => null,
    content: async () => html,
    url: () => 'https://www.linkedin.com/feed/',
    waitForTimeout: async () => undefined,
    waitForSelector: async () => ({}),
    evaluate: async () => [],
    screenshot: async () => undefined,
    locator: (selector: string) => {
      queried.push(selector);
      const images = imagesBySelector[selector] ?? [];
      const api = {
        count: async () => images.length,
        nth: (index: number) => ({
          getAttribute: async (name: string) => (name === 'src' ? (images[index]?.src ?? null) : null),
          screenshot: async () => { const image = images[index]; if (image) image.screenshotCalls += 1; return undefined; },
        }),
      };
      return api;
    },
  };
  const handle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] },
    page,
    close: async () => undefined,
  };
  return { handle: handle as unknown as SessionHandle, queried };
}

const resultsPage = (slugs: string[]) => slugs
  .map((slug) => `<div role="listitem"><a href="https://www.linkedin.com/in/${slug}/"><div><p>• 2nd</p></div><div><p>Engineer at Acme</p></div></div></a></div>`)
  .join('');

describe('PlaywrightBrowser media capture', () => {
  it('captures the avatar of each person found on a search page', async () => {
    const scope = '[role="listitem"]:has(a[href*="/in/dana-reed/"])';
    const image: FakeImage = { src: CDN, screenshotCalls: 0 };
    const { handle, queried } = fakeSession(
      { [`${scope} img`]: [image] },
      `<div role="list" componentkey="SearchResults_FirstResult_people">${resultsPage(['dana-reed'])}</div>`,
    );
    const { sink, calls } = recordingSink();
    const browser = new PlaywrightBrowser(handle, 'screenshots', undefined, sink);

    await browser.searchPeople({ companyId: '6035587', limit: 10, pace: async () => {} });

    expect(queried).toContain(`${scope} img`);
    expect(calls.map((call) => call.input)).toContainEqual({ kind: 'person', key: 'dana-reed', source: 'search' });
    expect(image.screenshotCalls).toBe(1);
  });

  it('skips a card whose only image is a placeholder and still returns the people', async () => {
    const scope = '[role="listitem"]:has(a[href*="/in/dana-reed/"])';
    const placeholder: FakeImage = { src: 'about:blank', screenshotCalls: 0 };
    const { handle } = fakeSession({ [`${scope} img`]: [placeholder] },
      `<div role="list" componentkey="SearchResults_FirstResult_people">${resultsPage(['dana-reed'])}</div>`);
    const { sink, calls } = recordingSink();
    const browser = new PlaywrightBrowser(handle, 'screenshots', undefined, sink);

    const people = await browser.searchPeople({ companyId: '6035587', limit: 10, pace: async () => {} });

    expect(people.map((p) => p.profileSlug)).toEqual(['dana-reed']);
    expect(calls).toEqual([]);
    expect(placeholder.screenshotCalls).toBe(0);
  });

  it('does not fail the search when the media scope matches nothing', async () => {
    const { handle } = fakeSession({}, `<div role="list" componentkey="SearchResults_FirstResult_people">${resultsPage(['dana-reed'])}</div>`);
    const { sink, calls } = recordingSink();
    const browser = new PlaywrightBrowser(handle, 'screenshots', undefined, sink);

    const people = await browser.searchPeople({ companyId: '6035587', limit: 10, pace: async () => {} });

    expect(people.map((p) => p.profileSlug)).toEqual(['dana-reed']);
    expect(calls).toHaveLength(0);
  });

  it('captures the avatar when reading a profile', async () => {
    const image: FakeImage = { src: CDN, screenshotCalls: 0 };
    const { handle, queried } = fakeSession({ 'main img': [image] }, '<html><body><main>Dana Reed</main></body></html>');
    const { sink, calls } = recordingSink();
    const browser = new PlaywrightBrowser(handle, 'screenshots', undefined, sink);

    await browser.getProfile('dana-reed').catch(() => undefined);

    expect(queried).toContain('main img');
    expect(calls.map((call) => call.input)).toContainEqual({ kind: 'person', key: 'dana-reed', source: 'profile' });
    expect(image.screenshotCalls).toBe(1);
  });

  it('captures the logo when a company page is read to resolve its id', async () => {
    const image: FakeImage = { src: CDN, screenshotCalls: 0 };
    const { handle } = fakeSession(
      { 'main img': [image] },
      '<html><body><main><code>{"companyPageUrl":"https://www.linkedin.com/company/2711891/"}</code></main></body></html>',
    );
    const { sink, calls } = recordingSink();
    const browser = new PlaywrightBrowser(handle, 'screenshots', undefined, sink);

    await browser.resolveCompanyId({ company: 'Acme, Inc.' }).catch(() => undefined);

    expect(calls.map((call) => call.input)).toContainEqual({ kind: 'company', key: 'acme-inc', source: 'company_page' });
  });

  it('captures the logo for a company page URL that already carries the numeric id', async () => {
    const image: FakeImage = { src: CDN, screenshotCalls: 0 };
    const { handle } = fakeSession({ 'main img': [image] }, '<html><body><main>Acme</main></body></html>');
    const { sink, calls } = recordingSink();
    const browser = new PlaywrightBrowser(handle, 'screenshots', undefined, sink);

    await browser.captureCompanyMedia({ company: 'Acme, Inc.', pageUrl: 'https://www.linkedin.com/company/2711891/' });

    expect(calls.map((call) => call.input)).toContainEqual({ kind: 'company', key: 'acme-inc', source: 'company_page' });
    expect(image.screenshotCalls).toBe(1);
  });
});
