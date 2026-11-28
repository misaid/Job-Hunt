import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCdpTransport, type CdpChannel, type CdpRequest, type CdpResponse } from '../../src/browser/extension/transport.js';
import { CdpExtensionBrowser } from '../../src/browser/extension/browser.js';
import type { MediaCaptureInput } from '../../src/media/sink.js';
import type { MediaSink } from '../../src/media/sink.js';

const profileHtml = fs.readFileSync(path.join('tests', 'fixtures', 'profile.html'), 'utf8');
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

interface WriteStubOptions {
  headers?: string[];
  bodies?: string[];
  bubbleCount?: number;
  htmlOverride?: string;
}

class WriteChannel implements CdpChannel {
  readonly sent: CdpRequest[] = [];
  private handler: ((msg: CdpResponse) => void) | null = null;
  private url = 'https://www.linkedin.com/feed/';
  private bodies: string[];
  private pendingDelivered = false;
  private readonly headers: string[];
  private readonly bubbleCount: number;
  private readonly htmlOverride?: string;

  constructor(opts: WriteStubOptions = {}) {
    this.headers = opts.headers ?? ['Dana Reed'];
    this.bodies = opts.bodies ?? [];
    this.bubbleCount = opts.bubbleCount ?? 0;
    this.htmlOverride = opts.htmlOverride;
  }

  get insertTexts(): string[] {
    return this.sent.filter((msg) => msg.method === 'Input.insertText').map((msg) => String(msg.params?.text));
  }

  send(msg: CdpRequest): void {
    this.sent.push(msg);
    if (msg.method === 'Input.insertText') this.pendingDelivered = true;
    if (msg.method === 'Input.dispatchMouseEvent' && msg.params?.type === 'mouseReleased' && this.pendingDelivered) {
      this.bodies.push(String(this.sent.find((m) => m.method === 'Input.insertText')?.params?.text ?? ''));
      this.pendingDelivered = false;
    }
    const result = this.resultFor(msg);
    Promise.resolve().then(() => this.handler?.({ id: msg.id, result }));
  }

  onResponse(cb: (msg: CdpResponse) => void): () => void {
    this.handler = cb;
    return () => { this.handler = null; };
  }

  private html(): string {
    if (this.htmlOverride !== undefined) return this.htmlOverride;
    return this.url.includes('/in/') ? profileHtml : '<html><body>Feed</body></html>';
  }

  private resultFor(msg: CdpRequest): unknown {
    if (msg.method === 'Page.navigate') {
      this.url = String(msg.params?.url);
      return {};
    }
    if (msg.method === 'Page.captureScreenshot') return { data: Buffer.from('media').toString('base64') };
    if (msg.method === 'Storage.getCookies') {
      return { cookies: [{ name: 'li_at', value: 'x'.repeat(120), domain: '.linkedin.com', path: '/' }] };
    }
    if (msg.method !== 'Runtime.evaluate') return {};
    const expression = String(msg.params?.expression ?? '');
    if (expression.includes('document.readyState') || expression.includes('setTimeout')) return { result: { value: true } };
    if (expression.includes('fetch(')) return { result: { value: [] } };
    if (expression.includes('__jobhuntQuery.url()')) return { result: { value: this.url } };
    if (expression.includes('__jobhuntQuery.html()')) return { result: { value: this.html() } };
    if (expression.includes('__jobhuntQuery.point(')) return { result: { value: { x: 10, y: 20 } } };
    if (expression.includes('__jobhuntQuery.scrollTop(')) return { result: { value: 0 } };
    if (expression.includes('__jobhuntQuery.count(')) {
      if (expression.includes('msg-overlay-conversation-bubble') || expression.includes('[role="dialog"]')) return { result: { value: this.bubbleCount } };
      if (expression.includes('msg-s-event-listitem__body')) return { result: { value: this.bodies.length } };
      if (expression.includes('Message') || expression.includes('Connect') || expression.includes('textarea') || expression.includes('contenteditable')) return { result: { value: 1 } };
      return { result: { value: 0 } };
    }
    if (expression.includes('__jobhuntQuery.resolve(')) {
      if (expression.includes('msg-s-event-listitem__body')) return { result: { value: this.bodies } };
      if (expression.includes('header') || expression.includes('msg-connections-typeahead')) return { result: { value: this.headers } };
      return { result: { value: [] } };
    }
    return { result: { value: undefined } };
  }
}

function browserFor(opts: WriteStubOptions = {}, media?: MediaSink): { browser: CdpExtensionBrowser; channel: WriteChannel } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-cdp-writes-'));
  dirs.push(dir);
  const channel = new WriteChannel(opts);
  const browser = new CdpExtensionBrowser(createCdpTransport(channel), { artifactsDir: dir, media });
  return { browser, channel };
}

describe('CdpExtensionBrowser writes', () => {
  it('refuses to type when the open conversation belongs to someone else', async () => {
    const { browser, channel } = browserFor({ headers: ['Grace Hopper'] });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    expect(channel.insertTexts).toEqual([]);
  });

  it('confirms a send only when a new exact delivered body appears', async () => {
    const { browser, channel } = browserFor({ bodies: ['Hello Dana'] });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.insertTexts).toEqual(['Hello Dana']);
  });

  it('rejects forbidden characters before navigating', async () => {
    const { browser, channel } = browserFor();
    await expect(browser.sendMessage('dana-reed', 'Hi <3', 'Dana Reed')).rejects.toMatchObject({ code: 'FORBIDDEN_CHARACTERS' });
    expect(channel.sent).toEqual([]);
  });

  it('reports an empty overlay without typing or clicking', async () => {
    const { browser } = browserFor();
    await expect(browser.closeOverlay()).resolves.toEqual({ closed: true, complete: true, remaining: 0, recipients: [], drafts: [] });
  });

  it('refuses an invitation that is already pending without clicking', async () => {
    const html = profileHtml.replace('· 1st', 'Pending');
    const { browser, channel } = browserFor({ htmlOverride: html });
    await expect(browser.sendInvite('dana-reed')).resolves.toMatchObject({ status: 'already_connected' });
    expect(channel.sent.filter((msg) => msg.method === 'Input.dispatchMouseEvent')).toEqual([]);
  });

  it('captures company media through the injected sink', async () => {
    const seen: MediaCaptureInput[] = [];
    const media: MediaSink = {
      async capture(input, writePng) {
        seen.push(input);
        await writePng('/tmp/opencode/cdp-company-media.png');
        return undefined;
      },
    };
    const { browser } = browserFor({}, media);
    await browser.captureCompanyMedia({ company: 'Acme, Inc.', pageUrl: 'https://www.linkedin.com/company/2711891/' });
    expect(seen).toEqual([{ kind: 'company', key: expect.stringContaining('acme-inc'), source: 'company_page' }]);
  });
});
