import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCdpTransport, type CdpChannel, type CdpEvent, type CdpRequest, type CdpResponse } from '../../src/browser/extension/transport.js';
import { CdpExtensionBrowser } from '../../src/browser/extension/browser.js';
import type { MediaCaptureInput, MediaSink } from '../../src/media/sink.js';
import type { MediaRecord } from '../../src/types.js';

const profileHtml = fs.readFileSync(path.join('tests', 'fixtures', 'profile.html'), 'utf8');
const searchHtml = fs.readFileSync(path.join('tests', 'fixtures', 'search.html'), 'utf8');
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

interface Rect { x: number; y: number; width: number; height: number }
interface Image { src: string; rect: Rect }
interface MediaOptions {
  mainImages?: Image[];
  cardImages?: Record<string, Image[]>;
  failNavigate?: boolean;
  /** Simulate a located logo whose screenshot cannot be written. */
  failScreenshot?: boolean;
}

/** The visible-list index the page helper passes after the selector spec. */
function trailingIndex(expression: string): number {
  return Number(/,\s*(\d+)\s*\)\s*$/.exec(expression)?.[1] ?? 0);
}

function argumentAt(expression: string, method: string): unknown {
  const marker = `__jobhuntQuery.${method}(`;
  const at = expression.indexOf(marker);
  if (at < 0) throw new Error(`no ${method} call in ${expression}`);
  const start = at + marker.length;
  let quote: string | null = null;
  let depth = 0;
  for (let i = start; i < expression.length; i += 1) {
    const char = expression[i] as string;
    if (quote !== null) {
      if (char === '\\') i += 1;
      else if (char === quote) {
        quote = null;
        if (depth === 0 && (expression[i + 1] === ',' || expression[i + 1] === ')')) {
          return JSON.parse(expression.slice(start, i + 1)) as unknown;
        }
      }
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '{' || char === '[' || char === '(') depth += 1;
    else if (char === '}' || char === ']' || char === ')') {
      if (depth === 0) return JSON.parse(expression.slice(start, i)) as unknown;
      depth -= 1;
      if (depth === 0) return JSON.parse(expression.slice(start, i + 1)) as unknown;
    }
  }
  throw new Error(`unterminated ${method} call`);
}

class MediaChannel implements CdpChannel {
  readonly screenshots: Array<{ path: string; clip?: unknown; fullPage?: boolean }> = [];
  readonly scrolls: unknown[] = [];
  readonly scopes: string[] = [];
  private handler: ((msg: CdpResponse) => void) | null = null;
  private eventHandler: ((msg: CdpEvent) => void) | null = null;
  private url = 'https://www.linkedin.com/feed/';
  private readonly mainImages: Image[];
  private readonly cardImages: Record<string, Image[]>;
  private readonly failNavigate: boolean;
  private readonly failScreenshot: boolean;

  constructor(opts: MediaOptions = {}) {
    this.mainImages = opts.mainImages ?? [];
    this.cardImages = opts.cardImages ?? {};
    this.failNavigate = opts.failNavigate ?? false;
    this.failScreenshot = opts.failScreenshot ?? false;
  }

  send(msg: CdpRequest): void {
    if (this.failNavigate && msg.method === 'Page.navigate') throw new Error('navigation exploded');
    if (this.failScreenshot && msg.method === 'Page.captureScreenshot') throw new Error('screenshot exploded');
    if (msg.method === 'Page.navigate') {
      this.url = String(msg.params?.url ?? '');
      queueMicrotask(() => {
        this.eventHandler?.({ method: 'Page.frameNavigated', params: { frame: { id: 'main', url: this.url } } });
        this.eventHandler?.({ method: 'Page.loadEventFired', params: {} });
      });
    }
    if (msg.method === 'Page.captureScreenshot') {
      this.screenshots.push({
        path: String(msg.params?.path ?? ''),
        clip: msg.params?.clip,
        fullPage: msg.params?.fullPage === undefined ? undefined : Boolean(msg.params.fullPage),
      });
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

  private html(): string {
    if (this.url.includes('/search/results/people')) return searchHtml;
    if (this.url.includes('/in/')) return profileHtml;
    return '<html><body><main><img src="logo"></main></body></html>';
  }

  private imagesFor(spec: unknown): Image[] {
    const description = JSON.stringify(spec);
    this.scopes.push(description);
    const selector = typeof spec === 'string' ? spec : String((spec as { selector?: unknown }).selector ?? '');
    if (!selector.includes('img')) return [];
    const slug = /\/in\/([^/]+)\//.exec(selector)?.[1];
    if (slug !== undefined) return this.cardImages[slug] ?? [];
    if (selector === 'img') return [...this.mainImages, ...Object.values(this.cardImages).flat()];
    return this.mainImages;
  }

  private resultFor(msg: CdpRequest): unknown {
    if (msg.method === 'Network.getCookies') {
      return { cookies: [{ name: 'li_at', value: 'x'.repeat(120), domain: '.linkedin.com', path: '/' }] };
    }
    if (msg.method !== 'Runtime.evaluate') return {};
    const expression = String(msg.params?.expression ?? '');
    if (expression.includes('document.readyState') || expression.includes('setTimeout')) return { result: { value: true } };
    if (expression.includes('__jobhuntQuery.scrollIntoView(')) {
      this.scrolls.push({ spec: argumentAt(expression, 'scrollIntoView'), index: trailingIndex(expression) });
      return { result: { value: undefined } };
    }
    if (expression.includes('__jobhuntQuery.url()')) return { result: { value: this.url } };
    if (expression.includes('__jobhuntQuery.html(')) return { result: { value: this.html() } };
    if (expression.includes('__jobhuntQuery.title()')) return { result: { value: 'Fixture' } };
    if (expression.includes('__jobhuntQuery.resolve(')) {
      const spec = argumentAt(expression, 'resolve');
      return { result: { value: this.imagesFor(spec).map((image) => ({ text: '', value: '', src: image.src, html: '<img>' })) } };
    }
    if (expression.includes('__jobhuntQuery.rect(')) {
      const spec = argumentAt(expression, 'rect');
      return { result: { value: this.imagesFor(spec)[trailingIndex(expression)]?.rect ?? { x: 0, y: 0, width: 0, height: 0 } } };
    }
    if (expression.includes('__jobhuntQuery.count(')) {
      const spec = argumentAt(expression, 'count');
      return { result: { value: this.imagesFor(spec).length } };
    }
    return { result: { value: undefined } };
  }
}

function browserFor(opts: MediaOptions = {}): { browser: CdpExtensionBrowser; channel: MediaChannel; seen: MediaCaptureInput[]; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-cdp-media-'));
  dirs.push(dir);
  const channel = new MediaChannel(opts);
  const seen: MediaCaptureInput[] = [];
  const media: MediaSink = {
    async capture(input, writePng) {
      seen.push(input);
      await writePng(path.join(dir, `${seen.length}.png`));
      const record: MediaRecord = {
        id: `media-${seen.length}`, kind: input.kind, key: input.key,
        file: `${seen.length}.png`, capturedAt: '2026-01-01T00:00:00.000Z', source: input.source,
      };
      return record;
    },
  };
  const browser = new CdpExtensionBrowser(createCdpTransport(channel), { artifactsDir: dir, media });
  return { browser, channel, seen, dir };
}

const logo: Image = {
  src: 'https://media.licdn.com/dms/image/C1234/company-logo-2_200_200/0/1?e=1&v=beta&t=x',
  rect: { x: 5, y: 6, width: 70, height: 80 },
};
const photo: Image = {
  src: 'https://media.licdn.com/dms/image/D1234/profile-displayphoto-shrink_200_200/0/2?e=1&v=beta&t=x',
  rect: { x: 11, y: 12, width: 90, height: 100 },
};

describe('CdpExtensionBrowser media and artifacts', () => {
  it('captures the preferred company logo from main with a scoped clip', async () => {
    const { browser, channel, seen, dir } = browserFor({
      mainImages: [
        { src: 'https://media.licdn.com/dms/image/cover/profile-displaybackgroundimage', rect: { x: 99, y: 99, width: 1, height: 1 } },
        logo,
      ],
    });
    await browser.captureCompanyMedia({ company: 'Acme, Inc.', pageUrl: 'https://www.linkedin.com/company/2711891/' });
    expect(seen).toEqual([{ kind: 'company', key: 'acme-inc', source: 'company_page' }]);
    expect(channel.scrolls).toEqual([{ spec: 'main img', index: 1 }]);
    expect(channel.screenshots[0]?.clip).toEqual({ ...logo.rect, scale: 1 });
    expect(fs.existsSync(path.join(dir, '1.png'))).toBe(true);
    expect(channel.scopes.some((scope) => scope.includes('main img'))).toBe(true);
  });

  it('reports an explicit company capture that found a logo but could not write it', async () => {
    const { browser } = browserFor({ mainImages: [logo], failScreenshot: true });
    await expect(browser.captureCompanyMedia({ company: 'Acme, Inc.', pageUrl: 'https://www.linkedin.com/company/2711891/' }))
      .rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });

  it('does not break a profile read when a best-effort screenshot fails', async () => {
    const { browser, seen } = browserFor({ mainImages: [photo], failScreenshot: true });
    await expect(browser.getProfile('dana-reed')).resolves.toMatchObject({ profileSlug: 'dana-reed' });
    expect(seen).toEqual([{ kind: 'person', key: 'dana-reed', source: 'profile' }]);
  });

  it('captures the scoped profile photo during getProfile', async () => {
    const { browser, channel, seen } = browserFor({ mainImages: [photo] });
    await expect(browser.getProfile('dana-reed')).resolves.toMatchObject({ profileSlug: 'dana-reed' });
    expect(seen).toEqual([{ kind: 'person', key: 'dana-reed', source: 'profile' }]);
    expect(channel.screenshots[0]?.clip).toEqual({ ...photo.rect, scale: 1 });
  });

  it('captures one scoped photo per search result card', async () => {
    const dana: Image = { ...photo, rect: { x: 21, y: 22, width: 30, height: 40 } };
    const sam: Image = { ...photo, rect: { x: 31, y: 32, width: 50, height: 60 } };
    const { browser, channel, seen } = browserFor({
      cardImages: { 'dana-reed': [dana], 'sam-okafor': [sam] },
    });
    const people = await browser.searchPeople({ companyId: '1234', limit: 2, maxPages: 1, pace: async () => undefined });
    expect(people.map((person) => person.profileSlug)).toEqual(['dana-reed', 'sam-okafor']);
    expect(seen).toEqual([
      { kind: 'person', key: 'dana-reed', source: 'search' },
      { kind: 'person', key: 'sam-okafor', source: 'search' },
    ]);
    expect(channel.screenshots.map((shot) => shot.clip)).toEqual([{ ...dana.rect, scale: 1 }, { ...sam.rect, scale: 1 }]);
    expect(channel.scopes.some((scope) => scope.includes('/in/dana-reed/'))).toBe(true);
    expect(channel.scopes.some((scope) => scope.includes('/in/sam-okafor/'))).toBe(true);
  });

  it('wraps a raw navigation failure as SELECTOR_FAILED with an artifact path', async () => {
    const { browser, dir } = browserFor({ failNavigate: true });
    await expect(browser.getProfile('dana-reed')).rejects.toMatchObject({
      code: 'SELECTOR_FAILED',
      details: { artifactPath: expect.stringContaining(dir), step: 'profile' },
    });
  });
});
