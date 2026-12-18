// @vitest-environment jsdom
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_METHODS } from '../../src/browser/guarded.js';
import { CdpExtensionBrowser } from '../../src/browser/extension/browser.js';
import { QUERY_SHIM_SOURCE } from '../../src/browser/extension/query-shim.js';
import { createCdpTransport, type CdpChannel, type CdpRequest, type CdpResponse } from '../../src/browser/extension/transport.js';
import type { MediaCaptureInput } from '../../src/media/sink.js';
import type { MediaRecord } from '../../src/types.js';

const fixture = (name: string): string => fs.readFileSync(path.join('tests', 'fixtures', name), 'utf8');
const profileHtml = fixture('profile.html');
const searchHtml = fixture('search.html');
const jobsHtml = fixture('jobs.html');
const jobDetailHtml = fixture('job-detail.html');
const companyHtml = fixture('company-page.html');
const threadHtml = fixture('thread-overlay.html');
const inboxHtml = fixture('inbox-list.html');
const experienceHtml = fixture('profile-experience.html');
const activityHtml = fixture('profile-activity.html');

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

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

interface ShimOptions {
  /** Replace the default thread fixture with a purpose-built LinkedIn-like page. */
  body?: string;
  /** Record clicks on data-click-key nodes so recipient safety can be asserted. */
  trackClicks?: boolean;
  /** Prepend these messages after a real 1→0 scroll nudge and a render delay. */
  scrollLoads?: { delayMs: number; texts: string[] };
  /** Remove the More trigger and restore it after a delay to exercise render waits. */
  moreDelayMs?: number;
  /** Insert this older message after the first HTML snapshot but before its count is taken. */
  insertAfterFirstHtml?: string;
}

interface ParityOptions {
  headers?: string[];
  bubbles?: number;
  bodies?: string[];
  html?: string;
  htmlByUrl?: Record<string, string>;
  /** Successive HTML snapshots returned after each connections-page scroll. */
  connectionPages?: string[];
  counts?: Record<string, number>;
  captures?: MediaCaptureInput[];
  /** Simulate an HTTP status from LinkedIn's place lookup. */
  geoStatus?: number;
  failWrite?: boolean;
  failRead?: boolean;
  now?: () => Date;
  onEvaluate?: (expression: string) => void;
}

class ParityChannel implements CdpChannel {
  readonly sent: CdpRequest[] = [];
  private handler: ((msg: CdpResponse) => void) | null = null;
  private url = 'https://www.linkedin.com/feed/';
  private bodies: string[];
  private connectionScrolls = 0;
  private pendingText: string | undefined;
  private pinCounter = 0;
  private readonly options: ParityOptions;

  constructor(options: ParityOptions = {}) {
    this.options = options;
    this.bodies = options.bodies ?? [];
  }

  onResponse(cb: (msg: CdpResponse) => void): () => void {
    this.handler = cb;
    return () => { this.handler = null; };
  }

  send(msg: CdpRequest): void {
    this.sent.push(msg);
    if (msg.method === 'Runtime.evaluate') this.options.onEvaluate?.(String(msg.params?.expression ?? ''));
    if (this.options.failWrite && msg.method === 'Input.insertText') throw new Error('raw CDP write exploded');
    if (msg.method === 'Input.insertText') this.pendingText = String(msg.params?.text ?? '');
    if (msg.method === 'Input.dispatchMouseEvent' && msg.params?.type === 'mouseReleased' && this.pendingText !== undefined) {
      this.bodies.push(this.pendingText);
      this.pendingText = undefined;
    }
    const expression = String(msg.params?.expression ?? '');
    const result = this.resultFor(msg);
    Promise.resolve().then(() => this.handler?.({ id: msg.id, result }));
  }

  private html(): string {
    if (this.url.includes('/invite-connect/connections/') && this.options.connectionPages?.length) {
      return this.options.connectionPages[Math.min(this.connectionScrolls, this.options.connectionPages.length - 1)] ?? '';
    }
    if (this.options.html !== undefined) return this.options.html;
    for (const [needle, html] of Object.entries(this.options.htmlByUrl ?? {})) {
      if (this.url.includes(needle)) return html;
    }
    if (this.url.includes('/recent-activity/')) return activityHtml;
    if (this.url.includes('/search/results/people')) return searchHtml;
    if (this.url.includes('/jobs/search')) return jobsHtml;
    if (this.url.includes('/jobs/view/')) return jobDetailHtml;
    if (this.url.includes('/company/')) return companyHtml;
    if (this.url.includes('/in/')) return profileHtml;
    return inboxHtml;
  }

  private countFor(expression: string): number {
    const rules: Array<[string, number]> = [
      ['email', this.options.counts?.['email'] ?? 0],
      ['msg-overlay-conversation-bubble', this.options.bubbles ?? 1],
      ['msg-s-event-listitem__body', this.bodies.length],
      ['custom-invite', this.options.counts?.['connect'] ?? 1],
      ['has-text("Send")', this.options.counts?.['send'] ?? 1],
      ['has-text("pending")', this.options.counts?.['pending'] ?? 1],
      ['contenteditable', this.options.counts?.['editor'] ?? 1],
      ['Message', this.options.counts?.['message'] ?? 1],
    ];
    for (const [needle, value] of rules) if (expression.includes(needle)) return value;
    return this.options.counts?.['default'] ?? 1;
  }

  private resolveFor(expression: string): Array<{ text: string; value: string; src: string; html: string }> {
    const describe = (text: string, src = ''): { text: string; value: string; src: string; html: string } => ({
      text, value: '', src, html: `<span>${text}</span>`,
    });
    if (expression.includes('msg-s-event-listitem__body')) return this.bodies.map((body) => describe(body));
    if (expression.includes('header') || expression.includes('msg-connections-typeahead')) {
      return (this.options.headers ?? ['Dana Reed']).map((header) => describe(header));
    }
    return [];
  }

  private resultFor(msg: CdpRequest): unknown {
    if (msg.method === 'Page.navigate') {
      this.url = String(msg.params?.url);
      return {};
    }
    if (msg.method === 'Network.getCookies') {
      return { cookies: [{ name: 'li_at', value: 'x'.repeat(120), domain: '.linkedin.com', path: '/' }] };
    }
    if (msg.method === 'Page.captureScreenshot') return { data: Buffer.from('png').toString('base64') };
    if (msg.method !== 'Runtime.evaluate') return {};
    const expression = String(msg.params?.expression ?? '');
    let value: unknown;
    if (expression.includes('scrollTop') && expression.includes('scrollHeight')) this.connectionScrolls += 1;
    if (this.options.failRead && expression.includes('__jobhuntQuery.html({')) {
      return { error: { message: 'raw CDP read exploded' } };
    }
    if (expression.includes('__jobhuntQuery.pin(')) {
      value = `pin-${++this.pinCounter}`;
    } else if (expression.includes('__jobhuntQuery.release(')) {
      value = true;
    } else if (expression.includes('const found =')) {
      value = this.pendingText ?? '';
    } else if (expression.includes('__jobhuntQuery.resolve(') && expression.includes('img')) {
      value = [{ text: '', value: '', src: 'https://media.licdn.com/company-logo.png', html: '<img>' }];
    } else if (expression.includes('__jobhuntQuery.rect(')) {
      value = { x: 1, y: 2, width: 3, height: 4 };
    } else if (expression.includes('fetch(')) {
      value = {
        status: this.options.geoStatus ?? 200,
        body: JSON.stringify([{ id: '1041001', displayName: 'Denver, Colorado' }]),
      };
    } else if (expression.includes('__jobhuntQuery.url()')) {
      value = this.url;
    } else if (expression.includes('shadowRoot?.innerHTML')) {
      value = this.html();
    } else if (expression.includes('__jobhuntQuery.html(')) {
      value = this.html();
    } else if (expression.includes('__jobhuntQuery.title()')) {
      value = 'Parity fixture';
    } else if (expression.includes('__jobhuntQuery.discardDialogCancelSpec()')) {
      value = null;
    } else if (expression.includes('__jobhuntQuery.activeMatches(')) {
      value = true;
    } else if (expression.includes('__jobhuntQuery.hitPoint(')) {
      value = { x: 10, y: 20, ok: true, top: null };
    } else if (expression.includes('__jobhuntQuery.hitTest(')) {
      value = { x: 10, y: 20, ok: true, top: null };
    } else if (expression.includes('__jobhuntQuery.point(')) {
      value = { x: 10, y: 20 };
    } else if (expression.includes('__jobhuntQuery.scrollTop(')) {
      value = 0;
    } else if (expression.includes('__jobhuntQuery.count(')) {
      value = this.countFor(expression);
    } else if (expression.includes('__jobhuntQuery.resolve(')) {
      value = this.resolveFor(expression);
    } else {
      value = true;
    }
    return { result: { value } };
  }
}

/** Runs the real in-page shim against a jsdom shadow root instead of scripted query results. */
class ShimChannel implements CdpChannel {
  readonly sent: CdpRequest[] = [];
  readonly clicks: string[] = [];
  private handler: ((msg: CdpResponse) => void) | null = null;
  private readonly options: ShimOptions;
  private insertedAfterFirstHtml = false;
  private pendingInsertAfterResponse: string | undefined;
  private readonly dropdowns = new Map<string, { menu: HTMLElement; parent: Element }>();
  private mouseSpec: unknown = undefined;

  constructor(options: ShimOptions = {}) {
    this.options = options;
    if (options.body !== undefined) {
      document.body.innerHTML = options.body;
      // Menus open on click and close on Escape. Detach them so the shim cannot count items in a closed menu.
      for (const node of document.querySelectorAll('[data-dropdown-index]')) {
        const menu = node as HTMLElement;
        const parent = menu.parentElement;
        if (parent === null) continue;
        this.dropdowns.set(menu.dataset.dropdownIndex ?? '', { menu, parent });
        menu.remove();
      }
      // The pending badge must appear only after a send, not in the profile HTML used for prechecks.
      document.querySelector('.send-invite button')?.addEventListener('click', () => {
        const badge = document.createElement('span');
        badge.textContent = 'pending';
        document.querySelector('.send-invite')?.appendChild(badge);
      });
      document.addEventListener('click', (event) => {
        const target = event.target as Element | null;
        const more = target?.closest?.('[data-more-index]') ?? null;
        if (more !== null) {
          const entry = this.dropdowns.get(more.getAttribute('data-more-index') ?? '');
          if (entry !== undefined) {
            entry.menu.style.display = '';
            entry.parent.appendChild(entry.menu);
          }
        }
        const keyed = target?.closest?.('[data-click-key]') ?? null;
        if (keyed === null) return;
        if (options.trackClicks) this.clicks.push(keyed.getAttribute('data-click-key') ?? '');
        if (keyed.getAttribute('data-click-key') === 'candidate') {
          const dialog = document.querySelector('.send-invite') as HTMLElement | null;
          if (dialog !== null) dialog.style.display = '';
        }
      });
      const moreDelayMs = options.moreDelayMs;
      if (moreDelayMs !== undefined) {
        const more = document.querySelector('button') as HTMLElement | null;
        more?.remove();
        setTimeout(() => { if (more !== null) document.body.prepend(more); }, moreDelayMs);
      }
      // jsdom's elementFromPoint is unreliable. Report the node named by the current hitPoint probe as the topmost
      // element; returning body would make the real shim correctly reject it as an ancestor of every control.
      document.elementFromPoint = () => this.resolveClickable(this.mouseSpec)[0] ?? document.body;
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        x: 10, y: 20, left: 10, top: 20, width: 100, height: 40, right: 110, bottom: 60, toJSON: () => ({}),
      } as DOMRect);
      // No navigate() call here, so install the real shim against this body up front.
      new Function(QUERY_SHIM_SOURCE)();
      this.installScrollLoads();
      return;
    }
    const shadowThread = threadHtml.replace(
      /(<div class="msg-convo-wrapper[^>]*>)/,
      '$1<header>Dana Reed\nstatus is active</header>',
    );
    document.body.innerHTML = `
      <a aria-label="Message" href="#">Message</a>
      <div id="interop-outlet"></div>
    `;
    const outlet = document.querySelector('#interop-outlet') as HTMLElement;
    outlet.attachShadow({ mode: 'open' }).innerHTML = shadowThread;
    // A second, light-DOM bubble with an unsent draft can stay open; its messages must never be parsed as this
    // person's thread. Closed shadow content is invisible to the shim and must not leak either.
    const decoyBubble = document.createElement('div');
    decoyBubble.className = 'msg-overlay-conversation-bubble';
    decoyBubble.innerHTML = '<header>Grace Hopper</header><p class="msg-s-event-listitem__body">Other person private message</p>';
    document.body.appendChild(decoyBubble);
    const decoyHost = document.createElement('div');
    decoyHost.attachShadow({ mode: 'closed' }).innerHTML = '<p class="msg-s-event-listitem__body">Decoy message</p>';
    document.body.appendChild(decoyHost);
    const messageLink = document.querySelector('a[aria-label="Message"]');
    // jsdom's elementFromPoint is not reliable; report the exact Message link as the top node at
    // its own centre so the actionability check exercises the real shim's hit test.
    document.elementFromPoint = () => messageLink as Element;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 10, y: 20, left: 10, top: 20, width: 100, height: 40, right: 110, bottom: 60, toJSON: () => ({}),
    } as DOMRect);
  }

  /** Translate a CDP click into a DOM click in jsdom for real-shim parity tests. */
  private resolveClickable(spec: unknown, root: ParentNode = document): Element[] {
    if (typeof spec === 'string') return Array.from(root.querySelectorAll(spec));
    if (spec === null || typeof spec !== 'object') return [];
    const record = spec as Record<string, unknown>;
    let list: Element[];
    if (record.within !== undefined) {
      const hosts = this.resolveClickable(record.within, root);
      const inner = { ...record };
      delete inner.within;
      delete inner.index;
      list = hosts.flatMap((host) => this.resolveClickable(inner, host));
    } else if (typeof record.selector === 'string') {
      list = Array.from(root.querySelectorAll(record.selector));
    } else if (typeof record.role === 'string') {
      list = Array.from(root.querySelectorAll('*')).filter((el) => {
        const explicit = el.getAttribute('role');
        const tag = el.tagName.toLowerCase();
        const implicit = tag === 'a' ? 'link' : tag === 'button' ? 'button'
          : tag === 'input' || tag === 'textarea' ? 'textbox' : '';
        return (explicit ?? implicit) === String(record.role).toLowerCase();
      });
    } else {
      list = Array.from(root.querySelectorAll('*'));
    }
    if (typeof record.hasText === 'string') {
      list = list.filter((el) => (el.textContent ?? '').includes(String(record.hasText)));
    }
    if (typeof record.nameRegex === 'string') {
      const regex = new RegExp(record.nameRegex, typeof record.nameFlags === 'string' ? record.nameFlags : 'i');
      list = list.filter((el) => regex.test(el.getAttribute('aria-label') ?? (el.textContent ?? '').trim()));
    }
    if (typeof record.index === 'number') return list[record.index] === undefined ? [] : [list[record.index]!];
    return list;
  }

  private appendMessage(text: string): void {
    const list = document.querySelector('.msg-s-message-list') as HTMLElement | null;
    if (list === null) return;
    const item = document.createElement('li');
    item.className = 'msg-s-message-list__event clearfix';
    item.innerHTML = `<div class="msg-s-event-listitem msg-s-event-listitem--other"><div class="msg-s-event__content"><p class="msg-s-event-listitem__body">${text}</p></div></div>`;
    list.prepend(item);
  }

  /** Re-hook after each shim install; navigation replaces window.__jobhuntQuery. */
  private installScrollLoads(): void {
    if (this.options.scrollLoads === undefined) return;
    const list = document.querySelector('.msg-s-message-list') as HTMLElement | null;
    if (list !== null && list.dataset.jhScrollHooked !== '1') {
      list.dataset.jhScrollHooked = '1';
      list.addEventListener('scroll', () => {
        for (const text of this.options.scrollLoads?.texts ?? []) {
          setTimeout(() => {
            const item = document.createElement('li');
            item.className = 'msg-s-message-list__event clearfix';
            item.innerHTML = `<div class="msg-s-event-listitem msg-s-event-listitem--other"><div class="msg-s-event__content"><p class="msg-s-event-listitem__body">${text}</p></div></div>`;
            list.prepend(item);
          }, this.options.scrollLoads?.delayMs ?? 0);
        }
      });
    }
    type ScrollShim = { scrollTop(spec: unknown, value?: number): number };
    const shim = (window as unknown as { __jobhuntQuery: ScrollShim }).__jobhuntQuery;
    const rawScrollTop = shim.scrollTop.bind(shim);
    let lastValue: number | undefined;
    shim.scrollTop = (spec, value) => {
      const result = rawScrollTop(spec, value);
      if (typeof value === 'number') {
        // jsdom does not fire scroll on assignment; mirror a real list that loads only when
        // the scroller is nudged off 0 so a plain scrollTop(0) cannot satisfy this test.
        if (lastValue === 1 && value === 0) list?.dispatchEvent(new Event('scroll'));
        lastValue = value;
      }
      return result;
    };
  }

  onResponse(cb: (msg: CdpResponse) => void): () => void {
    this.handler = cb;
    return () => { this.handler = null; };
  }

  send(msg: CdpRequest): void {
    this.sent.push(msg);
    if (msg.method === 'Page.navigate') {
      const url = new URL(String(msg.params?.url));
      window.history.replaceState({}, '', `${url.pathname}${url.search}`);
      this.respond(msg, {});
      return;
    }
    if (msg.method === 'Network.getCookies') {
      this.respond(msg, { cookies: [{ name: 'li_at', value: 'x'.repeat(120), domain: '.linkedin.com', path: '/' }] });
      return;
    }
    if (msg.method === 'Input.dispatchKeyEvent' && msg.params?.type === 'keyDown' && msg.params?.key === 'Escape') {
      for (const { menu } of this.dropdowns.values()) menu.remove();
      this.respond(msg, {});
      return;
    }
    if (msg.method === 'Input.dispatchMouseEvent' && msg.params?.type === 'mouseReleased') {
      const target = this.resolveClickable(this.mouseSpec)[0];
      target?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      this.respond(msg, {});
      return;
    }
    if (msg.method === 'Runtime.evaluate') {
      const expression = String(msg.params?.expression ?? '');
      if (expression.includes('__jobhuntQuery.hitPoint(')) this.mouseSpec = argumentAt(expression, 'hitPoint');
      if (expression.includes('__jobhuntRenderSettle(')) {
        this.respond(msg, { result: { value: true } });
        return;
      }
      if (expression === QUERY_SHIM_SOURCE) {
        new Function(expression)();
        this.installScrollLoads();
        this.respond(msg, {});
        return;
      }
      try {
        const value = new Function(`return (${expression})`)();
        Promise.resolve(value).then(
          (resolved) => this.respond(msg, { result: { value: resolved } }),
          (err: unknown) => this.respondError(msg, err instanceof Error ? err.message : String(err)),
        );
        const late = this.options.insertAfterFirstHtml;
        if (late !== undefined && !this.insertedAfterFirstHtml
          && expression.includes('__jobhuntQuery.html(') && expression.includes('"pinned"')) {
          this.insertedAfterFirstHtml = true;
          this.pendingInsertAfterResponse = late;
        }
      } catch (err) {
        this.respondError(msg, err instanceof Error ? err.message : String(err));
      }
      return;
    }
    this.respond(msg, {});
  }

  private respondError(msg: CdpRequest, message: string): void {
    Promise.resolve().then(() => this.handler?.({ id: msg.id, error: { message } }));
  }

  private respond(msg: CdpRequest, result: unknown): void {
    // Insert after the snapshot's HTML string is captured but before its CDP response reaches the browser,
    // so the next count sees a batch the parsed snapshot does not yet contain.
    if (this.pendingInsertAfterResponse !== undefined) {
      const text = this.pendingInsertAfterResponse;
      this.pendingInsertAfterResponse = undefined;
      this.appendMessage(text);
    }
    Promise.resolve().then(() => this.handler?.({ id: msg.id, result }));
  }
}

function harness(options: ParityOptions = {}): { browser: CdpExtensionBrowser; channel: ParityChannel } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-parity-'));
  dirs.push(dir);
  const captures = options.captures ?? [];
  const channel = new ParityChannel(options);
  const browser = new CdpExtensionBrowser(createCdpTransport(channel), {
    artifactsDir: dir,
    now: options.now,
    jobPagePause: async () => undefined,
    media: {
      async capture(input, writePng) {
        captures.push(input);
        await writePng(path.join(dir, 'company.png'));
        const record: MediaRecord = {
          id: `media-${captures.length}`, kind: input.kind, key: input.key,
          file: 'company.png', capturedAt: '2026-01-01T00:00:00.000Z', source: input.source,
        };
        return record;
      },
    },
  });
  return { browser, channel };
}

function shimHarness(options: ShimOptions = {}): { browser: CdpExtensionBrowser; channel: ShimChannel } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-parity-shim-'));
  dirs.push(dir);
  const channel = new ShimChannel(options);
  const browser = new CdpExtensionBrowser(createCdpTransport(channel), { artifactsDir: dir });
  return { browser, channel };
}

/** A verified conversation with a real scroller, so scroll-driven history loading can be exercised. */
function threadBodyWithScroller(texts: string[]): string {
  const items = texts.map((text) => `
      <li class="msg-s-message-list__event clearfix">
        <div class="msg-s-event-listitem msg-s-event-listitem--other">
          <div class="msg-s-event__content"><p class="msg-s-event-listitem__body">${text}</p></div>
        </div>
      </li>`).join('');
  return `
    <a aria-label="Message" href="#">Message</a>
    <div class="msg-overlay-conversation-bubble">
      <header>Dana Reed
status is active</header>
      <div class="msg-s-message-list"><ul class="msg-s-message-list-content">${items}</ul></div>
    </div>
  `;
}

/** LinkedIn-like More menu with nested Connect labels and a decoy menu outside the profile card. */
function inviteDropdownBody(candidateHref?: string): string {
  return `
    <div class="pvs-profile-actions">
      <button type="button">More</button>
      <div class="artdeco-dropdown__content">
        <a role="menuitem" data-click-key="candidate"${candidateHref === undefined ? '' : ` href="${candidateHref}"`}><span>Connect</span></a>
      </div>
    </div>
    <div class="artdeco-dropdown__content">
      <a role="menuitem" data-click-key="stranger"
         href="https://www.linkedin.com/in/other/?custom-invite&vanityName=someone-else"><span>Connect</span></a>
    </div>
    <div class="send-invite">
      <button type="button">Send invitation</button>
    </div>
  `;
}

/** A page without the top-card actions row must not fall back to a vanity-less Connect control. */
function unscopedDropdownBody(candidateHref?: string): string {
  return `
    <button type="button">More</button>
    <div class="artdeco-dropdown__content">
      <a role="menuitem" data-click-key="candidate"${candidateHref === undefined ? '' : ` href="${candidateHref}"`}><span>Connect</span></a>
    </div>
    <div class="artdeco-dropdown__content">
      <a role="menuitem" data-click-key="stranger"
         href="https://www.linkedin.com/in/other/?custom-invite&vanityName=someone-else"><span>Connect</span></a>
    </div>
    <div class="send-invite"><button type="button">Send invitation</button></div>
  `;
}

/** A scoped dropdown with a vanity-less item beside one that names a different person. */
function ambiguousDropdownBody(): string {
  return `
    <div class="pvs-profile-actions">
      <button type="button">More</button>
      <div class="artdeco-dropdown__content">
        <a role="menuitem" data-click-key="candidate"><span>Connect</span></a>
        <a role="menuitem" data-click-key="stranger"
           href="https://www.linkedin.com/in/other/?custom-invite&vanityName=someone-else"><span>Connect</span></a>
      </div>
    </div>
    <div class="send-invite"><button type="button">Send invitation</button></div>
  `;
}

/** Two scoped More menus: the first is a stranger, the second belongs to the intended recipient. */
function twoMoreDropdownBody(): string {
  return `
    <div class="pvs-profile-actions">
      <button type="button" data-more-index="0">More</button>
      <div class="artdeco-dropdown__content" data-dropdown-index="0" style="display:none">
        <a role="menuitem" data-click-key="stranger"
           href="https://www.linkedin.com/in/other/?custom-invite&vanityName=someone-else"><span>Connect</span></a>
      </div>
    </div>
    <div class="pvs-profile-actions">
      <button type="button" data-more-index="1">More</button>
      <div class="artdeco-dropdown__content" data-dropdown-index="1" style="display:none">
        <a role="menuitem" data-click-key="candidate"
           href="https://www.linkedin.com/in/dana-reed/?custom-invite&vanityName=dana-reed"><span>Connect</span></a>
      </div>
    </div>
    <div class="send-invite" style="display:none"><button type="button">Send invitation</button></div>
  `;
}

describe('browser method parity', () => {
  it('covers all 19 guarded methods, including readThreadFull and the draft helpers', () => {
    expect([...BROWSER_METHODS].sort()).toEqual([
      'info', 'ensure', 'searchPeople', 'resolveCompanyId', 'captureCompanyMedia', 'getProfile', 'checkRelationship',
      'searchJobs', 'sendInvite', 'sendMessage', 'clearDraft', 'setDraft', 'readThread', 'readThreadFull', 'readInboxList', 'closeOverlay',
      'getJobDescription', 'isReady', 'getProfileContext',
    ].sort());
  });

  it('info returns the same valid session shape', async () => {
    const { browser } = harness();
    await expect(browser.info()).resolves.toEqual({ valid: true, capturedAt: expect.any(String) });
  });

  it('ensure returns the same valid session shape', async () => {
    const { browser } = harness();
    await expect(browser.ensure()).resolves.toEqual({ valid: true, capturedAt: expect.any(String) });
  });

  it('searchPeople returns a person from the search fixture', async () => {
    const { browser } = harness();
    const people = await browser.searchPeople({ companyId: '1234', limit: 1, pace: async () => undefined });
    expect(people.map((person) => person.profileSlug)).toEqual(['dana-reed']);
  });

  it('resolveCompanyId returns the id embedded in the company fixture and captures its logo', async () => {
    const captures: MediaCaptureInput[] = [];
    const { browser } = harness({ html: companyHtml, captures });
    await expect(browser.resolveCompanyId({ company: 'LawDepot', companyUrl: 'https://www.linkedin.com/company/lawdepot/' }))
      .resolves.toBe('2711891');
    expect(captures).toEqual([{ kind: 'company', key: 'lawdepot', source: 'company_page' }]);
  });

  it('captures the company logo when resolving a bare name through the companies search', async () => {
    const captures: MediaCaptureInput[] = [];
    const { browser } = harness({
      captures,
      htmlByUrl: {
        '/search/results/companies': '<a href="https://www.linkedin.com/company/lawdepot/">LawDepot</a>',
        '/company/lawdepot/': companyHtml,
      },
    });
    await expect(browser.resolveCompanyId({ company: 'LawDepot' })).resolves.toBe('2711891');
    expect(captures).toEqual([{ kind: 'company', key: 'lawdepot', source: 'company_page' }]);
  });

  it('captureCompanyMedia writes through the same media sink', async () => {
    const captures: MediaCaptureInput[] = [];
    const { browser } = harness({ captures });
    await browser.captureCompanyMedia({ company: 'LawDepot', pageUrl: 'https://www.linkedin.com/company/lawdepot/' });
    expect(captures).toEqual([{ kind: 'company', key: 'lawdepot', source: 'company_page' }]);
  });

  it('getProfile parses the profile fixture', async () => {
    const { browser } = harness();
    await expect(browser.getProfile('dana-reed')).resolves.toMatchObject({ profileSlug: 'dana-reed', name: 'Dana Reed' });
  });

  it('checkRelationship loads the connections page once and matches requested slugs locally', async () => {
    const html = `
      <li class="mn-connection-card">
        <a href="/in/dana-reed/"><span class="mn-connection-card__name">Dana Reed</span></a>
      </li>
    `;
    const { browser, channel } = harness({ html });
    await expect(browser.checkRelationship(['dana-reed', 'missing-person'])).resolves.toEqual([
      { slug: 'dana-reed', relationship: 'connected', degree: 1 },
      { slug: 'missing-person', relationship: 'none', degree: null },
    ]);
    const navigations = channel.sent.filter((msg) => msg.method === 'Page.navigate');
    expect(navigations).toHaveLength(1);
    expect(navigations[0]?.params?.url).toBe('https://www.linkedin.com/mynetwork/invite-connect/connections/');
  });

  it('checkRelationship scrolls lazy connections cards while keeping one navigation', async () => {
    const first = '<li class="mn-connection-card"><a href="/in/dana-reed/"><span class="mn-connection-card__name">Dana Reed</span></a></li>';
    const later = `${first}<li class="mn-connection-card"><a href="/in/late-target/"><span class="mn-connection-card__name">Late Target</span></a></li>`;
    const { browser, channel } = harness({ connectionPages: [first, later] });

    await expect(browser.checkRelationship(['late-target'])).resolves.toEqual([
      { slug: 'late-target', relationship: 'connected', degree: 1 },
    ]);

    const navigations = channel.sent.filter((msg) => msg.method === 'Page.navigate');
    const scrolls = channel.sent.filter(
      (msg) => msg.method === 'Runtime.evaluate'
        && String(msg.params?.expression).includes('scrollHeight'),
    );
    expect(navigations).toHaveLength(1);
    expect(scrolls).toHaveLength(1);
  });

  it('searchJobs returns searchedLocation and the parsed jobs', async () => {
    const { browser } = harness();
    const result = await browser.searchJobs({ keywords: 'product manager', location: 'Denver' });
    expect(result.searchedLocation).toBe('Denver, Colorado');
    expect(result.jobs.length).toBeGreaterThan(0);
  });

  it('searchJobs asks for the last 7 days and drops older postings, like the headless browser', async () => {
    const { browser, channel } = harness();
    const result = await browser.searchJobs({ keywords: 'product manager', location: 'Denver' });
    const urls = channel.sent.filter((msg) => msg.method === 'Page.navigate').map((msg) => String(msg.params?.url));
    const searches = urls.filter((url) => url.includes('/jobs/search-results/'));
    expect(searches[0]).toContain('f_TPR=r604800');
    expect(searches[0]).not.toContain('sortBy');
    // The fixture serves the same cards for every URL, so page two adds nothing and paging stops there.
    expect(searches).toHaveLength(2);
    expect(searches[1]).toContain('start=25');
    expect(result.jobs.map((job) => job.postingId)).toEqual(['4001001', '4001002']);
    expect(result.droppedStale).toBe(2);
  });

  it('rejects an HTTP error from the location lookup instead of accepting its body', async () => {
    const { browser } = harness({ geoStatus: 429 });
    await expect(browser.searchJobs({ keywords: 'product manager', location: 'Denver' }))
      .rejects.toMatchObject({ code: 'SELECTOR_FAILED', message: expect.stringContaining('HTTP 429') });
  });

  it('captures diagnostics when the jobs page shape is unrecognized', async () => {
    const { browser, channel } = harness({ html: '<html><body>Feed</body></html>' });
    await expect(browser.searchJobs({ keywords: 'product manager', location: 'Denver' }))
      .rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
    expect(channel.sent.some((msg) => msg.method === 'Page.captureScreenshot')).toBe(true);
  });

  it('captures diagnostics when the job detail page has no description', async () => {
    const { browser, channel } = harness({ html: '<html><body>No posting here</body></html>' });
    await expect(browser.getJobDescription('https://www.linkedin.com/jobs/view/123456/'))
      .rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
    expect(channel.sent.some((msg) => msg.method === 'Page.captureScreenshot')).toBe(true);
  });

  it('sendInvite returns a sent status from the connect flow', async () => {
    const { browser } = harness({ html: fixture('profile-priya.html') });
    await expect(browser.sendInvite('priya-example')).resolves.toEqual({ status: 'sent' });
  });

  it('sendInvite skips a member whose invitation dialog asks for their email', async () => {
    const { browser } = harness({ html: fixture('profile-priya.html'), counts: { email: 1 } });
    await expect(browser.sendInvite('priya-example')).rejects.toMatchObject({
      code: 'INVITE_UNAVAILABLE',
      message: expect.stringContaining('email'),
    });
  });

  it('sendMessage returns sent only after a delivered body appears', async () => {
    const { browser } = harness();
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
  });

  it('readThread parses the thread fixture after the recipient check', async () => {
    const { browser } = harness({ html: threadHtml });
    const messages = await browser.readThread('dana-reed', 'Dana Reed');
    expect(messages.length).toBeGreaterThan(0);
    expect(messages.some((message) => message.direction === 'in')).toBe(true);
  });

  it('readThreadFull returns bounded messages and a reachedTop flag', async () => {
    const { browser } = harness({ html: threadHtml });
    await expect(browser.readThreadFull('dana-reed', 'Dana Reed', { maxMessages: 2 }))
      .resolves.toEqual({ messages: expect.any(Array), reachedTop: false });
  });

  it('returns an overshooting loaded batch untruncated like headless', async () => {
    const body = threadBodyWithScroller(['message 2', 'message 1', 'message 0']);
    const { browser } = shimHarness({ body });
    const read = await browser.readThreadFull('dana-reed', 'Dana Reed', { maxMessages: 1, maxSteps: 1 });
    expect(read.messages.map((message) => message.text)).toEqual(['message 2', 'message 1', 'message 0']);
  });

  it('keeps a batch that arrives between the first count and the first snapshot', async () => {
    const body = threadBodyWithScroller(['message 2', 'message 1']);
    const { browser } = shimHarness({ body, insertAfterFirstHtml: 'late message' });
    const read = await browser.readThreadFull('dana-reed', 'Dana Reed', { maxSteps: 1 });
    expect(read.messages.map((message) => message.text)).toEqual(['late message', 'message 2', 'message 1']);
  });

  it('loads an older batch that renders after a delayed, nudge-triggered scroll', async () => {
    const body = threadBodyWithScroller(['message 2', 'message 1']);
    const { browser } = shimHarness({ body, scrollLoads: { delayMs: 300, texts: ['message 0'] } });
    const seen: number[] = [];
    const read = await browser.readThreadFull('dana-reed', 'Dana Reed', {
      stopWhen: (messages) => {
        seen.push(messages.length);
        return messages.some((message) => message.text === 'message 0');
      },
    });
    expect(read.messages.map((message) => message.text)).toEqual(['message 0', 'message 2', 'message 1']);
    expect(read.reachedTop).toBe(false);
    expect(seen).toEqual([2, 3]);
  });

  it('checks stopWhen on the final loaded batch like headless', async () => {
    const body = threadBodyWithScroller(['message 2', 'message 1']);
    const { browser } = shimHarness({ body, scrollLoads: { delayMs: 300, texts: ['message 0'] } });
    const boom = new Error('found final batch');
    await expect(browser.readThreadFull('dana-reed', 'Dana Reed', {
      maxSteps: 1,
      stopWhen: (messages) => {
        if (messages.some((message) => message.text === 'message 0')) throw boom;
        return false;
      },
    })).rejects.toBe(boom);
  });

  it('rethrows a stopWhen error unchanged instead of reporting a page failure', async () => {
    const { browser } = harness({ html: threadHtml });
    const boom = new Error('boom');
    await expect(browser.readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => { throw boom; } }))
      .rejects.toBe(boom);
  });

  it('readInboxList parses the inbox fixture without opening a thread', async () => {
    const { browser } = harness({ html: inboxHtml });
    const rows = await browser.readInboxList();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]?.name ?? rows[0]?.participants).toBeDefined();
  });

  it('closeOverlay reports an empty overlay', async () => {
    const { browser } = harness({ bubbles: 0 });
    await expect(browser.closeOverlay()).resolves.toEqual({ closed: true, complete: true, remaining: 0, recipients: [], drafts: [] });
  });

  it('getJobDescription parses the job detail fixture', async () => {
    const { browser } = harness({ html: jobDetailHtml });
    await expect(browser.getJobDescription('https://www.linkedin.com/jobs/view/123456/'))
      .resolves.toEqual({ description: expect.any(String) });
  });

  it('isReady reports a valid owned-tab session', async () => {
    const { browser } = harness();
    await expect(browser.isReady()).resolves.toMatchObject({ ready: true, info: { valid: true } });
  });

  it('getProfileContext returns employment and posts from the fixtures', async () => {
    const { browser } = harness({
      htmlByUrl: { '/recent-activity/': activityHtml, '/in/': experienceHtml },
    });
    const context = await browser.getProfileContext('dana-reed', { postLimit: 3 });
    expect(context.employment).not.toBeNull();
    expect(Array.isArray(context.posts)).toBe(true);
  });

  it('reads a shadow-root thread through the real query shim only', async () => {
    const { browser, channel } = shimHarness();
    const messages = await browser.readThread('dana-reed', 'Dana Reed');
    expect(messages.length).toBeGreaterThan(0);
    expect(messages.some((message) => message.text.includes('Why did you reach out?'))).toBe(true);
    expect(messages.some((message) => message.text.includes('Decoy message'))).toBe(false);
    expect(messages.some((message) => message.text.includes('Other person private message'))).toBe(false);
    expect(channel.sent.some((msg) => msg.method === 'Runtime.evaluate' && String(msg.params?.expression).includes('__jobhuntQuery.html('))).toBe(true);
  });

  it('activates the profile dropdown item, not a stranger nested Connect label', async () => {
    const body = inviteDropdownBody('https://www.linkedin.com/in/dana-reed/?custom-invite&vanityName=dana-reed');
    const { browser, channel } = shimHarness({ body, trackClicks: true });
    const open = browser as unknown as { openInviteFromMoreMenu(slug: string): Promise<boolean> };
    await expect(open.openInviteFromMoreMenu('dana-reed')).resolves.toBe(true);
    expect(channel.clicks).toEqual(['candidate']);
  });

  it('does not accept a vanityName prefix as the invited recipient', async () => {
    const body = inviteDropdownBody('https://www.linkedin.com/in/dana-reed/?custom-invite&vanityName=dana-reed');
    const { browser, channel } = shimHarness({ body, trackClicks: true });
    const open = browser as unknown as { openInviteFromMoreMenu(slug: string): Promise<boolean> };
    await expect(open.openInviteFromMoreMenu('dana')).resolves.toBe(false);
    expect(channel.clicks).toEqual([]);
  });

  it('opens a scoped Connect item that has no vanityName in its href', async () => {
    const { browser, channel } = shimHarness({ body: inviteDropdownBody(), trackClicks: true });
    const open = browser as unknown as { openInviteFromMoreMenu(slug: string): Promise<boolean> };
    await expect(open.openInviteFromMoreMenu('dana-reed')).resolves.toBe(true);
    expect(channel.clicks).toEqual(['candidate']);
  });

  it('refuses a vanity-less Connect item when the page has no verified top card', async () => {
    const { browser, channel } = shimHarness({ body: unscopedDropdownBody(), trackClicks: true });
    const open = browser as unknown as { openInviteFromMoreMenu(slug: string): Promise<boolean> };
    await expect(open.openInviteFromMoreMenu('dana-reed')).resolves.toBe(false);
    expect(channel.clicks).toEqual([]);
  });

  it('refuses a vanity-less Connect item beside one that names another person', async () => {
    const { browser, channel } = shimHarness({ body: ambiguousDropdownBody(), trackClicks: true });
    const open = browser as unknown as { openInviteFromMoreMenu(slug: string): Promise<boolean> };
    await expect(open.openInviteFromMoreMenu('dana-reed')).resolves.toBe(false);
    expect(channel.clicks).toEqual([]);
  });

  it('dismisses a stranger menu before trying the next More trigger', async () => {
    const { browser, channel } = shimHarness({ body: twoMoreDropdownBody(), trackClicks: true });
    const open = browser as unknown as { openInviteFromMoreMenu(slug: string): Promise<boolean> };
    await expect(open.openInviteFromMoreMenu('dana-reed')).resolves.toBe(true);
    expect(channel.clicks).toEqual(['candidate']);
    expect(channel.sent.some((msg) => msg.method === 'Input.dispatchKeyEvent'
      && String(msg.params?.key) === 'Escape')).toBe(true);
  }, 15_000);

  it('waits for a delayed More trigger when there is no top card to scope it', async () => {
    const body = unscopedDropdownBody('https://www.linkedin.com/in/dana-reed/?custom-invite&vanityName=dana-reed');
    const { browser, channel } = shimHarness({ body, moreDelayMs: 200, trackClicks: true });
    const open = browser as unknown as { openInviteFromMoreMenu(slug: string): Promise<boolean> };
    await expect(open.openInviteFromMoreMenu('dana-reed')).resolves.toBe(true);
    expect(channel.clicks).toEqual(['candidate']);
  });

  it('does not let a profile-page header satisfy the conversation recipient guard', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { browser } = harness({
      bubbles: 1,
      headers: ['Grace Hopper'],
      html: profileHtml,
      now: () => now,
      onEvaluate: (expression) => {
        if (expression.includes('msg-overlay-conversation-bubble')) now = new Date(now.getTime() + 20_000);
      },
    });
    await expect(browser.readThread('dana-reed', 'Dana Reed')).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
  });

  it('wraps a raw thread-read failure as SELECTOR_FAILED with an artifact path', async () => {
    const { browser } = harness({ html: threadHtml, failRead: true });
    await expect(browser.readThread('dana-reed', 'Dana Reed')).rejects.toMatchObject({
      code: 'SELECTOR_FAILED',
      details: { step: 'thread-read', artifactPath: expect.any(String) },
    });
  });

  it('wraps a raw CDP write failure as SELECTOR_FAILED with an artifact path', async () => {
    const { browser } = harness({ failWrite: true });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).rejects.toMatchObject({
      code: 'SELECTOR_FAILED',
      details: { step: 'message', artifactPath: expect.any(String) },
    });
  });
});
