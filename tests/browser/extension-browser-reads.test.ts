import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCdpTransport, type CdpChannel, type CdpEvent, type CdpRequest, type CdpResponse } from '../../src/browser/extension/transport.js';
import { CdpExtensionBrowser } from '../../src/browser/extension/browser.js';

const fixture = (name: string): string => fs.readFileSync(path.join('tests', 'fixtures', name), 'utf8');
const profileHtml = fixture('profile.html');
const searchHtml = fixture('search.html');
const jobsHtml = fixture('jobs.html');
const threadHtml = fixture('thread-overlay.html');
const inboxHtml = fixture('inbox-list.html');

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

interface StubOptions {
  cookieValue?: string;
  htmlOverride?: string;
  headers?: string[];
  profileLinks?: string[];
  geo?: unknown;
  now?: () => Date;
  onEvaluate?: (expression: string) => void;
  /** Simulate cards that appear while the bounded inbox render wait is running. */
  inboxCardsAppearWhenWaited?: boolean;
}

class StubChannel implements CdpChannel {
  readonly sent: CdpRequest[] = [];
  cookieReads = 0;
  private handler: ((msg: CdpResponse) => void) | null = null;
  private eventHandler: ((msg: CdpEvent) => void) | null = null;
  private url = 'https://www.linkedin.com/feed/';
  private readonly cookieValue: string;
  private readonly htmlOverride?: string;
  private readonly headers: string[];
  private readonly profileLinks: string[];
  private readonly geo: unknown;
  private readonly onEvaluate?: (expression: string) => void;
  private readonly inboxCardsAppearWhenWaited: boolean;
  private pinCounter = 0;
  private inboxOpen = false;
  private mouseSpec: unknown = undefined;

  constructor(opts: StubOptions = {}) {
    this.cookieValue = opts.cookieValue ?? 'x'.repeat(120);
    this.htmlOverride = opts.htmlOverride;
    this.headers = opts.headers ?? ['Dana Reed'];
    this.profileLinks = opts.profileLinks ?? [];
    this.geo = opts.geo ?? [{ id: '1041001', displayName: 'Denver, Colorado' }];
    this.onEvaluate = opts.onEvaluate;
    this.inboxCardsAppearWhenWaited = opts.inboxCardsAppearWhenWaited ?? false;
  }

  send(msg: CdpRequest): void {
    this.sent.push(msg);
    if (msg.method === 'Runtime.evaluate') this.onEvaluate?.(String(msg.params?.expression ?? ''));
    if (msg.method === 'Input.dispatchMouseEvent' && msg.params?.type === 'mouseReleased'
      && String(JSON.stringify(this.mouseSpec)).includes('msg-overlay-list-bubble-header__button')) {
      this.inboxOpen = true;
    }
    const result = this.resultFor(msg);
    Promise.resolve().then(() => this.handler?.({ id: msg.id, result }));
  }

  onResponse(cb: (msg: CdpResponse) => void): () => void {
    this.handler = cb;
    return () => { this.handler = null; };
  }

  onEvent(cb: (msg: CdpEvent) => void): () => void {
    this.eventHandler = cb;
    return () => { this.eventHandler = null; };
  }

  navigations(): string[] {
    return this.sent.filter((msg) => msg.method === 'Page.navigate').map((msg) => String(msg.params?.url));
  }

  private html(): string {
    if (this.htmlOverride !== undefined) return this.htmlOverride;
    if (this.url.includes('/search/results/people')) return searchHtml;
    if (this.url.includes('/jobs/search')) return jobsHtml;
    if (this.url.includes('/in/')) return profileHtml;
    return '<html><body>Feed</body></html>';
  }

  private resultFor(msg: CdpRequest): unknown {
    if (msg.method === 'Page.navigate') {
      this.url = String(msg.params?.url);
      queueMicrotask(() => {
        this.eventHandler?.({ method: 'Page.frameNavigated', params: { frame: { id: 'main', url: this.url } } });
        this.eventHandler?.({ method: 'Page.loadEventFired', params: {} });
      });
      return {};
    }
    if (msg.method === 'Network.getCookies') {
      this.cookieReads += 1;
      return { cookies: [{ name: 'li_at', value: this.cookieValue, domain: '.linkedin.com', path: '/' }] };
    }
    if (msg.method !== 'Runtime.evaluate') return {};
    const expression = String(msg.params?.expression ?? '');
    if (expression.includes('setTimeout') && expression.includes('msg-conversation-card')) {
      if (this.inboxCardsAppearWhenWaited) this.inboxOpen = true;
      return { result: { value: true } };
    }
    if (expression.includes('__jobhuntQuery.count(') && expression.includes('msg-conversation-card')) {
      return { result: { value: this.inboxOpen ? 1 : 0 } };
    }
    if (expression.includes('__jobhuntQuery.count(') && expression.includes('msg-overlay-list-bubble-header__button')) {
      return { result: { value: 1 } };
    }
    if (expression.includes('__jobhuntQuery.discardDialogCancelSpec()')) return { result: { value: null } };
    if (expression.includes('shadowRoot?.innerHTML')) return { result: { value: inboxHtml } };
    if (expression.includes('fetch(')) {
      return { result: { value: { status: 200, body: JSON.stringify(this.geo) } } };
    }
    if (expression.includes('__jobhuntQuery.pin(')) return { result: { value: `pin-${++this.pinCounter}` } };
    if (expression.includes('__jobhuntQuery.release(')) return { result: { value: true } };
    if (expression.includes('document.readyState')) return { result: { value: true } };
    if (expression.includes('setTimeout')) return { result: { value: true } };
    if (expression.includes('__jobhuntQuery.url()')) return { result: { value: this.url } };
    if (expression.includes('__jobhuntQuery.html(')) return { result: { value: this.html() } };
    if (expression.includes('__jobhuntQuery.title()')) return { result: { value: 'Fixture' } };
    if (expression.includes('__jobhuntQuery.hitPoint(')) {
      this.mouseSpec = String(expression).slice(expression.indexOf('__jobhuntQuery.hitPoint('));
      return { result: { value: { x: 60, y: 40, ok: true, top: null } } };
    }
    if (expression.includes('__jobhuntQuery.hitTest(')) return { result: { value: { x: 60, y: 40, ok: true, top: null } } };
    if (expression.includes('__jobhuntQuery.point(')) return { result: { value: { x: 60, y: 40 } } };
    if (expression.includes('__jobhuntQuery.count(')) {
      if (expression.includes('msg-overlay-conversation-bubble') || expression.includes('contenteditable')
        || expression.includes('Message') || expression.includes('"nameRegex":"^message$"')) {
        return { result: { value: 1 } };
      }
      return { result: { value: 0 } };
    }
    if (expression.includes('__jobhuntQuery.resolve(')) {
      if (expression.includes('linkedin.com/in/')) {
        return { result: { value: this.profileLinks.map((href) => ({ text: '', value: '', src: '', href, html: `<a href="${href}"></a>` })) } };
      }
      if (expression.includes('header') || expression.includes('msg-connections-typeahead')) {
        return { result: { value: this.headers.map((text) => ({ text, value: '', src: '', href: '', html: `<span>${text}</span>` })) } };
      }
      return { result: { value: [] } };
    }
    return { result: { value: undefined } };
  }
}

function browserFor(opts: StubOptions = {}): { browser: CdpExtensionBrowser; channel: StubChannel } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-cdp-reads-'));
  dirs.push(dir);
  const channel = new StubChannel(opts);
  const browser = new CdpExtensionBrowser(createCdpTransport(channel), { artifactsDir: dir, now: opts.now, jobPagePause: async () => undefined });
  return { browser, channel };
}

describe('CdpExtensionBrowser reads', () => {
  it('reports ready only when the LinkedIn session cookie is present', async () => {
    const ready = browserFor();
    await expect(ready.browser.isReady()).resolves.toEqual({
      ready: true,
      info: { valid: true, capturedAt: expect.any(String) },
    });

    const stale = browserFor({ cookieValue: 'short' });
    await expect(stale.browser.isReady()).resolves.toEqual({ ready: false });
  });

  it('uses a fresh five-second session cache for readiness', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { browser, channel } = browserFor({ now: () => now });
    await expect(browser.isReady()).resolves.toMatchObject({ ready: true });
    expect(channel.cookieReads).toBe(1);

    now = new Date(now.getTime() + 4_000);
    await browser.isReady();
    expect(channel.cookieReads).toBe(1);

    now = new Date(now.getTime() + 2_000);
    await browser.isReady();
    expect(channel.cookieReads).toBe(2);
  });

  it('navigates to a profile and parses it with the existing parser', async () => {
    const { browser, channel } = browserFor();
    const person = await browser.getProfile('dana-reed');
    expect(person.profileSlug).toBe('dana-reed');
    expect(person.name).toBe('Dana Reed');
    expect(channel.navigations()).toContain('https://www.linkedin.com/in/dana-reed/');
  });

  it('paginates people search with the same result parser', async () => {
    const { browser, channel } = browserFor();
    const people = await browser.searchPeople({ companyId: '1234', limit: 1, pace: async () => undefined });
    expect(people.map((person) => person.profileSlug)).toEqual(['dana-reed']);
    expect(channel.navigations().some((url) => url.includes('currentCompany=%5B%221234%22%5D'))).toBe(true);
  });

  it('resolves the job location before searching and returns the searched place', async () => {
    const { browser, channel } = browserFor();
    const result = await browser.searchJobs({ keywords: 'product manager', location: 'Denver' });
    expect(result.searchedLocation).toBe('Denver, Colorado');
    expect(result.jobs.length).toBeGreaterThan(0);
    expect(channel.navigations().some((url) => url.includes('geoId=1041001'))).toBe(true);
  });

  it('expands a collapsed Messaging dock before reading the inbox list', async () => {
    const { browser, channel } = browserFor();
    const rows = await browser.readInboxList();
    expect(rows.length).toBeGreaterThan(0);
    expect(channel.sent.some((msg) => msg.method === 'Runtime.evaluate'
      && String(msg.params?.expression).includes('__jobhuntQuery.hitPoint(')
      && String(msg.params?.expression).includes('msg-overlay-list-bubble-header__button'))).toBe(true);
    expect(channel.sent.some((msg) => msg.method === 'Input.dispatchMouseEvent'
      && msg.params?.type === 'mouseReleased')).toBe(true);
    expect(channel.sent.some((msg) => msg.method === 'Runtime.evaluate'
      && String(msg.params?.expression).includes('shadowRoot?.innerHTML'))).toBe(true);
  });

  it('waits for delayed inbox cards before deciding the dock is collapsed', async () => {
    const { browser, channel } = browserFor({ inboxCardsAppearWhenWaited: true });
    const rows = await browser.readInboxList();
    expect(rows.length).toBeGreaterThan(0);
    expect(channel.sent.some((msg) => msg.method === 'Input.dispatchMouseEvent'
      && msg.params?.type === 'mouseReleased')).toBe(false);
  });

  it('refuses to read a thread when no matching conversation appears', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { browser } = browserFor({
      htmlOverride: threadHtml,
      headers: ['Grace Hopper'],
      now: () => now,
      onEvaluate: (expression) => {
        if (expression.includes('msg-overlay-conversation-bubble')) now = new Date(now.getTime() + 20_000);
      },
    });
    await expect(browser.readThread('dana-reed', 'Dana Reed')).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
  });

  it('refuses a thread whose profile link points at a different person', async () => {
    const { browser } = browserFor({ htmlOverride: threadHtml, profileLinks: ['https://www.linkedin.com/in/grace-hopper/'] });
    await expect(browser.readThread('dana-reed', 'Dana Reed')).rejects.toMatchObject({ code: 'STALE_THREAD' });
  });
});
