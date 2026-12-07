import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCdpTransport, type CdpChannel, type CdpEvent, type CdpRequest, type CdpResponse } from '../../src/browser/extension/transport.js';
import { CdpExtensionBrowser } from '../../src/browser/extension/browser.js';
import type { MediaCaptureInput } from '../../src/media/sink.js';
import type { MediaSink } from '../../src/media/sink.js';
import type { MediaRecord } from '../../src/types.js';

const profileHtml = fs.readFileSync(path.join('tests', 'fixtures', 'profile.html'), 'utf8');
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

interface Bubble {
  recipient: string;
  editor?: string;
  bodies?: string[];
  header?: string[];
  pills?: string[];
}

interface Element {
  kind: string;
  text: string;
  value: string;
  src: string;
  href?: string;
  scopeKey?: string;
  role?: string;
  name?: string;
  bubbleIndex?: number;
}

interface WriteStubOptions {
  bubbles?: Bubble[];
  /** Recipient revealed when the profile's Message control is clicked; null means no bubble opens. */
  openRecipient?: string | null;
  htmlOverride?: string;
  inviteMode?: 'connect' | 'more';
  /** Mirrors LinkedIn's gated note box: hidden until "Add a note" is activated, or never offered. */
  noteFlow?: 'open' | 'gated' | 'unavailable';
  /** Add a decoy More trigger outside the profile card whose Connect item names a stranger. */
  strangerConnect?: boolean;
  /** Render a restored messaging composer beside the invitation dialog. */
  decoyInviteComposer?: boolean;
  /** Render unrelated pending text outside the invitation dialog. */
  decoyPending?: boolean;
  /** Simulate a Send click that has not yet produced a dialog/profile confirmation. */
  withholdInvitePending?: boolean;
  /** Render a duplicate Connect anchor whose first copy is covered by the sticky header. */
  coveredFirstConnect?: boolean;
  failReads?: boolean;
  /** Simulate an overlay inspection that fails before any restored conversation can be accounted for. */
  failOverlayInspection?: boolean;
  bubbleDisappearsOnSend?: boolean;
  /** Simulate LinkedIn replacing a briefly shown wrong bubble with the requested conversation. */
  revealRecipientAfterCounts?: { counts: number; recipient: string; editor?: string };
  /** Simulate this many Send clicks that LinkedIn swallows without sending (the draft stays put). */
  dropSendClicks?: number;
  /** Simulate LinkedIn ignoring the first Message click after the overlay is cleared. */
  openMessageAfterClicks?: number;
  /** Simulate LinkedIn reordering bubbles between the recipient read and the pin evaluation. */
  swapBubblesOnPin?: boolean;
  now?: () => Date;
  onEvaluate?: (expression: string) => void;
  initialUrl?: string;
  /** Simulate LinkedIn re-opening its discard dialog after a bubble has been pinned. */
  reopenDialogAfterPin?: boolean;
  /** Simulate a discard confirmation appearing together with a late-restored draft. */
  reopenDialogAfterEditorRead?: boolean;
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

class WriteChannel implements CdpChannel {
  readonly sent: CdpRequest[] = [];
  readonly expressions: string[] = [];
  readonly screenshots: Array<{ path?: string; clip?: unknown; fullPage?: boolean }> = [];
  readonly bubblesAtSend: string[][] = [];
  readonly connectClicks: string[] = [];
  readonly moreClickScopes: string[] = [];
  private readonly reopenDialogAfterPin: boolean;
  private lateDialogArmed: boolean;
  private discardDialogPending = false;
  private discardCancellationCount = 0;
  private handler: ((msg: CdpResponse) => void) | null = null;
  private eventHandler: ((msg: CdpEvent) => void) | null = null;
  private url: string;
  private bubbles: Bubble[];
  private readonly openRecipient: string | null;
  private readonly htmlOverride?: string;
  private readonly inviteMode: 'connect' | 'more';
  private readonly noteFlow: 'open' | 'gated' | 'unavailable';
  private readonly strangerConnect: boolean;
  private readonly decoyInviteComposer: boolean;
  private readonly decoyPending: boolean;
  private readonly withholdInvitePending: boolean;
  private readonly coveredFirstConnect: boolean;
  private readonly failReads: boolean;
  private readonly failOverlayInspection: boolean;
  private readonly bubbleDisappearsOnSend: boolean;
  private readonly revealRecipientAfterCounts?: { counts: number; recipient: string };
  private readonly openMessageAfterClicks: number;
  private sendClicksToDrop: number;
  sendClickCount = 0;
  private readonly swapBubblesOnPin: boolean;
  private readonly onEvaluate?: (expression: string) => void;
  private readonly pinned = new Map<string, number>();
  private pinCounter = 0;
  private openMoreScope: string | null = null;
  private inviteDialog = false;
  private addNoteClicked = false;
  private pending = false;
  private messageClicked = false;
  private messageClicks = 0;
  private bubbleCountsAfterMessage = 0;
  private lastInsert = '';
  private activeField: 'editor' | 'note' | 'restoredDraft' = 'editor';

  constructor(opts: WriteStubOptions = {}) {
    this.url = opts.initialUrl ?? 'https://www.linkedin.com/feed/';
    this.bubbles = (opts.bubbles ?? []).map((bubble) => ({ ...bubble, editor: bubble.editor ?? '', bodies: bubble.bodies ?? [] }));
    this.openRecipient = opts.openRecipient === undefined ? 'Dana Reed' : opts.openRecipient;
    this.htmlOverride = opts.htmlOverride;
    this.inviteMode = opts.inviteMode ?? 'connect';
    this.noteFlow = opts.noteFlow ?? 'open';
    this.strangerConnect = opts.strangerConnect ?? false;
    this.decoyInviteComposer = opts.decoyInviteComposer ?? false;
    this.decoyPending = opts.decoyPending ?? false;
    this.withholdInvitePending = opts.withholdInvitePending ?? false;
    this.coveredFirstConnect = opts.coveredFirstConnect ?? false;
    this.failReads = opts.failReads ?? false;
    this.failOverlayInspection = opts.failOverlayInspection ?? false;
    this.bubbleDisappearsOnSend = opts.bubbleDisappearsOnSend ?? false;
    this.revealRecipientAfterCounts = opts.revealRecipientAfterCounts;
    this.openMessageAfterClicks = opts.openMessageAfterClicks ?? 1;
    this.sendClicksToDrop = opts.dropSendClicks ?? 0;
    this.swapBubblesOnPin = opts.swapBubblesOnPin ?? false;
    this.onEvaluate = opts.onEvaluate;
    this.reopenDialogAfterPin = opts.reopenDialogAfterPin ?? false;
    this.discardDialogPending = opts.reopenDialogAfterPin ?? false;
    this.lateDialogArmed = opts.reopenDialogAfterEditorRead ?? false;
  }

  get discardCancellations(): number { return this.discardCancellationCount; }

  bubbleRecipients(): string[] {
    return this.bubbles.map((bubble) => bubble.recipient);
  }

  get insertTexts(): string[] {
    return this.sent.filter((msg) => msg.method === 'Input.insertText').map((msg) => String(msg.params?.text));
  }

  get messageClickCount(): number { return this.messageClicks; }

  get invitePending(): boolean { return this.pending; }

  draftTexts(): string[] { return this.bubbles.map((bubble) => bubble.editor ?? ''); }

  get inviteNote(): string { return this.note; }

  get addNoteClickScopes(): string[] { return this.addNoteScopes; }

  send(msg: CdpRequest): void {
    this.sent.push(msg);
    if (msg.method === 'Runtime.evaluate') {
      const expression = String(msg.params?.expression ?? '');
      this.expressions.push(expression);
      this.onEvaluate?.(expression);
    }
    if (msg.method === 'Page.captureScreenshot') {
      this.screenshots.push({
        path: msg.params?.path === undefined ? undefined : String(msg.params.path),
        clip: msg.params?.clip,
        fullPage: msg.params?.fullPage === undefined ? undefined : Boolean(msg.params.fullPage),
      });
    }
    if (msg.method === 'Input.insertText') {
      this.lastInsert = String(msg.params?.text ?? '');
      if (this.activeField === 'note' && this.inviteDialog) {
        this.note = this.lastInsert;
      } else if (this.activeField === 'restoredDraft' && this.bubbles.length > 0) {
        this.bubbles[0]!.editor = this.lastInsert;
      } else if (this.bubbles.length > 0) {
        this.bubbles[0]!.editor = this.lastInsert;
      }
    }
    if (msg.method === 'Input.dispatchMouseEvent' && msg.params?.type === 'mousePressed') {
      this.lastMouseSpec = this.mouseSpec;
    }
    if (msg.method === 'Input.dispatchMouseEvent' && msg.params?.type === 'mouseReleased') {
      const spec = this.lastMouseSpec;
      this.click(spec);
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

  private note = '';
  private readonly addNoteScopes: string[] = [];
  private lastMouseSpec: unknown = undefined;

  private html(): string {
    if (this.htmlOverride !== undefined) return this.htmlOverride;
    return this.url.includes('/in/') ? profileHtml : '<html><body>Feed</body></html>';
  }

  private elements(): Element[] {
    const elements: Element[] = [];
    this.bubbles.forEach((bubble, index) => {
      const header = bubble.header ?? [bubble.recipient, 'status is active'];
      elements.push({ kind: 'bubble', text: header.join('\n'), value: '', src: '', bubbleIndex: index });
      elements.push({ kind: 'header', text: header.join('\n'), value: '', src: '', bubbleIndex: index });
      for (const pill of bubble.pills ?? []) {
        elements.push({ kind: 'pill', text: pill, value: '', src: '', bubbleIndex: index });
      }
      elements.push({ kind: 'editor', text: bubble.editor ?? '', value: '', src: '', role: 'textbox', bubbleIndex: index });
      for (const body of bubble.bodies ?? []) {
        elements.push({ kind: 'body', text: body, value: '', src: '', bubbleIndex: index });
      }
      elements.push({ kind: 'send', text: 'Send', value: '', src: '', role: 'button', name: 'Send', bubbleIndex: index });
      elements.push({
        kind: 'close', text: `Close your conversation with ${bubble.recipient}`, value: '', src: '',
        role: 'button', name: `Close your conversation with ${bubble.recipient}`, bubbleIndex: index,
      });
      if (this.inviteDialog && this.decoyInviteComposer) {
        elements.push({
          kind: 'decoyAddNote', text: 'Add a note', value: '', src: '', role: 'button', name: 'Add a note',
          scopeKey: 'bubble', bubbleIndex: index,
        });
        elements.push({
          kind: 'restoredNote', text: bubble.editor ?? '', value: bubble.editor ?? '', src: '',
          role: 'textbox', scopeKey: 'bubble', bubbleIndex: index,
        });
      }
    });
    elements.push({ kind: 'messageControl', text: 'Message', value: '', src: '', role: 'link', name: 'Message' });
    if (this.url.includes('/in/')) {
      elements.push({ kind: 'profileHeader', text: 'Dana Reed', value: '', src: '' });
      elements.push({ kind: 'profileActions', text: '', value: '', src: '', scopeKey: 'profileActions' });
    }
    elements.push({ kind: 'image', text: '', value: '', src: 'https://media.licdn.com/dms/image/company-logo.png' });
    if (this.inviteMode === 'connect') {
      if (this.coveredFirstConnect) {
        elements.push({
          kind: 'connect', text: 'Connect', value: '', src: '', role: 'link', name: 'Connect',
          href: 'https://www.linkedin.com/in/dana-reed/?custom-invite&vanityName=dana-reed&trk=sticky',
          scopeKey: 'stickyHeader',
        });
      }
      elements.push({
        kind: 'connect', text: 'Connect', value: '', src: '', role: 'link', name: 'Connect',
        href: 'https://www.linkedin.com/in/dana-reed/?custom-invite&vanityName=dana-reed',
      });
    } else {
      // LinkedIn posts also have exact-name "More actions" buttons; the first one is not the profile's.
      if (this.strangerConnect) {
        elements.push({ kind: 'more', text: 'More actions', value: '', src: '', role: 'button', name: 'More actions', scopeKey: 'post' });
      }
      elements.push({ kind: 'more', text: 'More', value: '', src: '', role: 'button', name: 'More', scopeKey: 'profileActions' });
    }
    if (this.openMoreScope !== null) {
      const href = this.openMoreScope === 'profileActions'
        ? 'https://www.linkedin.com/in/dana-reed/?custom-invite&vanityName=dana-reed'
        : 'https://www.linkedin.com/in/someone-else/?custom-invite&vanityName=someone-else';
      elements.push({ kind: 'dropdown', text: '', value: '', src: '', role: 'menu', scopeKey: this.openMoreScope });
      elements.push({
        kind: 'dropdownItem', text: 'Connect', value: '', src: '', role: 'menuitem', name: 'Connect',
        href, scopeKey: this.openMoreScope,
      });
    }
    if (this.inviteDialog) {
      elements.push({ kind: 'inviteDialog', text: '', value: '', src: '', scopeKey: 'inviteDialog' });
      if (this.noteFlow !== 'open') {
        elements.push({ kind: 'addNote', text: 'Add a note', value: '', src: '', role: 'button', name: 'Add a note', scopeKey: 'inviteDialog' });
      }
      if (this.noteFlow === 'open' || (this.noteFlow === 'gated' && this.addNoteClicked)) {
        elements.push({ kind: 'note', text: this.note, value: this.note, src: '', role: 'textbox', scopeKey: 'inviteDialog' });
      }
      elements.push({
        kind: 'inviteSend', text: 'Send invitation', value: '', src: '', role: 'button', name: 'Send invitation', scopeKey: 'inviteDialog',
      });
    }
    if (this.pending) {
      elements.push({ kind: 'pending', text: 'pending', value: '', src: '', scopeKey: 'inviteDialog' });
    }
    if (this.decoyPending) {
      elements.push({ kind: 'pending', text: 'pending', value: '', src: '', scopeKey: 'feed' });
    }
    return elements;
  }

  private matchesCss(element: Element, selector: string): boolean {
    const css = selector.toLowerCase();
    if (css.includes('msg-overlay-conversation-bubble')) return element.kind === 'bubble';
    if (css.includes('msg-connections-typeahead')) return element.kind === 'pill';
    if (css.includes('msg-s-event-listitem__body')) return element.kind === 'body';
    if (css.includes('contenteditable')) return element.kind === 'editor' || element.kind === 'note';
    if (css.includes('custom-invite')) return element.kind === 'connect';
    if (css.includes('send-invite')) return element.kind === 'inviteDialog';
    if (css.includes('pvs-profile-actions')) return element.kind === 'profileActions';
    if (css.includes('dropdown__content') || css.includes('[role="menu"]')) return element.kind === 'dropdown';
    if (css.includes('artdeco-dropdown__item') || css.includes('[role="menuitem"]')) return element.kind === 'dropdownItem';
    if (css.includes('textarea[name="message"]')) {
      return element.kind === 'note' || element.kind === 'restoredNote';
    }
    if (css.includes('aria-label="message"')) return element.kind === 'messageControl' || element.kind === 'editor';
    if (css.trim() === 'header') return element.kind === 'header' || element.kind === 'profileHeader';
    if (css.trim() === 'img' || css.endsWith(' img')) return element.kind === 'image';
    return false;
  }

  private matches(spec: unknown, scope?: Element): Element[] {
    let list = this.elements();
    if (scope !== undefined && scope.bubbleIndex !== undefined) {
      list = list.filter((element) => element.bubbleIndex === scope.bubbleIndex && element.kind !== 'bubble');
    }
    if (scope !== undefined && scope.scopeKey !== undefined) {
      list = list.filter((element) => element.scopeKey === scope.scopeKey);
    }
    if (typeof spec === 'string') return list.filter((element) => this.matchesCss(element, spec));
    if (spec === null || typeof spec !== 'object') return [];
    const record = spec as Record<string, unknown>;
    if (typeof record.pinned === 'string') {
      const index = this.pinned.get(record.pinned);
      if (index === undefined || this.discardDialogPending) return [];
      const inner = { ...record };
      delete inner.pinned;
      return this.matches(inner, { kind: 'bubble', text: '', value: '', src: '', bubbleIndex: index });
    }
    if (record.within !== undefined) {
      const hosts = this.matches(record.within);
      const inner = { ...record };
      delete inner.within;
      return [...new Set(hosts.flatMap((host) => this.matches(inner, host)))];
    }
    if (typeof record.selector === 'string') list = list.filter((element) => this.matchesCss(element, record.selector as string));
    else if (typeof record.role === 'string') list = list.filter((element) => element.role === String(record.role).toLowerCase());
    else if (typeof record.regex === 'string') {
      const re = new RegExp(String(record.regex), typeof record.flags === 'string' ? record.flags : '');
      list = list.filter((element) => re.test(element.text));
    }
    if (typeof record.hasText === 'string') list = list.filter((element) => element.text.includes(String(record.hasText)));
    if (typeof record.name === 'string') {
      list = list.filter((element) => (element.name ?? element.text).toLowerCase().includes(String(record.name).toLowerCase()));
    }
    if (typeof record.nameRegex === 'string') {
      const re = new RegExp(String(record.nameRegex), typeof record.nameFlags === 'string' ? record.nameFlags : 'i');
      list = list.filter((element) => re.test(element.name ?? element.text));
    }
    if (typeof record.index === 'number') return list[record.index] === undefined ? [] : [list[record.index] as Element];
    return list;
  }

  private click(spec: unknown): void {
    if (typeof spec === 'object' && spec !== null && JSON.stringify(spec).includes('pin-cancel')) {
      this.discardCancellationCount += 1;
      this.discardDialogPending = false;
      return;
    }
    const element = this.matches(spec)[0];
    if (element === undefined) return;
    if (element.kind === 'messageControl') {
      this.messageClicks += 1;
      // LinkedIn reuses an open bubble instead of opening the profile's thread.
      if (this.openRecipient !== null && this.bubbles.length === 0 && this.messageClicks >= this.openMessageAfterClicks) {
        this.bubbles.push({ recipient: this.openRecipient, editor: '', bodies: [] });
      }
      this.messageClicked = true;
    } else if (element.kind === 'editor') {
      this.activeField = 'editor';
    } else if (element.kind === 'note') {
      this.activeField = 'note';
    } else if (element.kind === 'restoredNote') {
      this.activeField = 'restoredDraft';
    } else if (element.kind === 'send' && element.bubbleIndex !== undefined) {
      this.sendClickCount += 1;
      if (this.sendClicksToDrop > 0) { this.sendClicksToDrop -= 1; return; }
      const bubble = this.bubbles[element.bubbleIndex] as Bubble;
      bubble.bodies = [...(bubble.bodies ?? []), this.lastInsert || bubble.editor || ''];
      this.bubblesAtSend.push([...bubble.bodies]);
      bubble.editor = '';
      if (this.bubbleDisappearsOnSend) this.bubbles = [];
    } else if (element.kind === 'close' && element.bubbleIndex !== undefined) {
      this.bubbles.splice(element.bubbleIndex, 1);
    } else if (element.kind === 'more') {
      this.openMoreScope = element.scopeKey ?? null;
      this.moreClickScopes.push(element.scopeKey ?? 'page');
    } else if (element.kind === 'dropdownItem' || element.kind === 'connect') {
      this.connectClicks.push(element.href ?? '');
      this.inviteDialog = true;
    } else if (element.kind === 'addNote' || element.kind === 'decoyAddNote') {
      this.addNoteScopes.push(element.scopeKey ?? 'page');
      this.addNoteClicked = true;
    } else if (element.kind === 'inviteSend') {
      this.pending = !this.withholdInvitePending;
    }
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
    if (msg.method === 'Page.captureScreenshot') return { data: Buffer.from('media').toString('base64') };
    if (msg.method === 'Network.getCookies') {
      return { cookies: [{ name: 'li_at', value: 'x'.repeat(120), domain: '.linkedin.com', path: '/' }] };
    }
    if (msg.method === 'Input.dispatchMouseEvent') {
      if (msg.params?.type === 'mousePressed') this.lastMouseSpec = this.mouseSpec;
      return {};
    }
    if (msg.method !== 'Runtime.evaluate') return {};
    const expression = String(msg.params?.expression ?? '');
    if (expression.includes('__jobhuntQuery.discardDialogCancelSpec()')) {
      return { result: { value: this.discardDialogPending ? { pinned: 'pin-cancel' } : null } };
    }
    if (expression.includes('__jobhuntQuery.activeMatches(')) {
      const spec = argumentAt(expression, 'activeMatches');
      const encoded = JSON.stringify(spec);
      if (encoded.includes('"within"') && encoded.includes('send-invite')) this.activeField = 'note';
      else if (encoded.includes('textarea[name="message"]')) this.activeField = 'restoredDraft';
      else this.activeField = 'editor';
      return { result: { value: true } };
    }
    if (expression.includes('__jobhuntQuery.pin(')) {
      if (this.swapBubblesOnPin) this.bubbles.reverse();
      const spec = argumentAt(expression, 'pin');
      const index = this.matches(spec)[0]?.bubbleIndex;
      if (index === undefined) return { exceptionDetails: { text: 'nothing to pin' } };
      const token = `pin-${++this.pinCounter}`;
      this.pinned.set(token, index);
      if (this.reopenDialogAfterPin) this.discardDialogPending = true;
      return { result: { value: token } };
    }
    if (expression.includes('__jobhuntQuery.release(')) {
      const token = argumentAt(expression, 'release');
      if (typeof token === 'string') this.pinned.delete(token);
      return { result: { value: true } };
    }
    if (expression.includes('document.readyState') || expression.includes('setTimeout')) return { result: { value: true } };
    if (expression.includes('fetch(')) return { result: { value: [] } };
    if (expression.includes('__jobhuntQuery.url()')) return { result: { value: this.url } };
    if (expression.includes('__jobhuntQuery.html(')) return { result: { value: this.html() } };
    if (expression.includes('__jobhuntQuery.title()')) return { result: { value: 'Fixture' } };
    if (expression.includes('__jobhuntQuery.hitPoint(')) {
      const spec = argumentAt(expression, 'hitPoint');
      this.mouseSpec = spec;
      const record = spec as Record<string, unknown>;
      const trailingIndex = expression.match(/,\s*(\d+)\s*\)\s*$/);
      const index = typeof record.index === 'number' ? record.index : Number(trailingIndex?.[1] ?? 0);
      const covered = this.coveredFirstConnect && String(spec).includes('custom-invite') && index === 0;
      return {
        result: {
          value: {
            x: 60, y: 40, ok: !covered,
            top: covered ? { tag: 'DIV', text: 'sticky header', ariaLabel: '' } : null,
          },
        },
      };
    }
    if (expression.includes('__jobhuntQuery.hitTest(')) {
      const spec = argumentAt(expression, 'hitTest');
      this.mouseSpec = spec;
      const record = spec as Record<string, unknown>;
      const trailingIndex = expression.match(/,\s*(\d+)\s*\)\s*$/);
      const index = typeof record.index === 'number' ? record.index : Number(trailingIndex?.[1] ?? 0);
      const covered = this.coveredFirstConnect && String(spec).includes('custom-invite') && index === 0;
      return {
        result: {
          value: {
            x: 60, y: 40, ok: !covered,
            top: covered ? { tagName: 'DIV', text: 'sticky header', ariaLabel: '' } : null,
          },
        },
      };
    }
    if (expression.includes('__jobhuntQuery.point(') || expression.includes('__jobhuntQuery.rect(')) {
      const spec = argumentAt(expression, expression.includes('__jobhuntQuery.point(') ? 'point' : 'rect');
      if (expression.includes('__jobhuntQuery.point(')) this.mouseSpec = spec;
      const element = this.matches(spec)[0];
      const rect = element?.kind === 'image' ? { x: 1, y: 2, width: 3, height: 4 } : { x: 10, y: 20, width: 100, height: 40 };
      const value = expression.includes('__jobhuntQuery.point(')
        ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
        : rect;
      return { result: { value } };
    }
    if (expression.includes('__jobhuntQuery.count(')) {
      const spec = argumentAt(expression, 'count');
      if (this.failOverlayInspection && String(spec).includes('msg-overlay-conversation-bubble')) {
        return { exceptionDetails: { text: 'overlay inspection failed' } };
      }
      if (this.messageClicked && String(spec).includes('msg-overlay-conversation-bubble')) {
        this.bubbleCountsAfterMessage += 1;
        const reveal = this.revealRecipientAfterCounts;
        if (reveal !== undefined && this.bubbleCountsAfterMessage >= reveal.counts) {
          this.bubbles = [{ recipient: reveal.recipient, editor: reveal.editor ?? '', bodies: [] }];
        }
      }
      return { result: { value: this.matches(spec).length } };
    }
    if (expression.includes('__jobhuntQuery.resolve(')) {
      if (this.failReads && /header|contenteditable/.test(expression)) {
        return { exceptionDetails: { text: 'injected read failure' } };
      }
      const spec = argumentAt(expression, 'resolve');
      const resolved = this.matches(spec).map((element) => ({
        text: element.text,
        value: element.value,
        src: element.src,
        href: element.href ?? '',
        html: `<${element.kind}>`,
      }));
      if (expression.includes('const found =')) {
        return { result: { value: resolved[0]?.value || resolved[0]?.text || '' } };
      }
      if (this.lateDialogArmed && expression.includes('contenteditable')) {
        this.discardDialogPending = true;
        this.lateDialogArmed = false;
      }
      return { result: { value: resolved } };
    }
    return { result: { value: undefined } };
  }

  private mouseSpec: unknown = undefined;
}

/** Ignore shim installation source; it contains selector strings but is not a page query. */
function queryExpressions(channel: WriteChannel): string[] {
  return channel.expressions.filter((expression) => !expression.includes('__jobhuntQuery ='));
}

function browserFor(opts: WriteStubOptions = {}, media?: MediaSink): { browser: CdpExtensionBrowser; channel: WriteChannel } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-cdp-writes-'));
  dirs.push(dir);
  const channel = new WriteChannel(opts);
  const browser = new CdpExtensionBrowser(createCdpTransport(channel), { artifactsDir: dir, media, now: opts.now });
  return { browser, channel };
}

describe('CdpExtensionBrowser writes', () => {
  it('checks the session without navigating away from an authenticated LinkedIn page', async () => {
    const profile = 'https://www.linkedin.com/in/mohamed-said-ba5484287/';
    const { browser, channel } = browserFor({ initialUrl: profile });
    await expect(browser.info()).resolves.toMatchObject({ valid: true });
    expect(channel.sent.filter((msg) => msg.method === 'Page.navigate')).toEqual([]);
  });

  it('navigates to the feed when the owned tab is not on LinkedIn', async () => {
    const { browser, channel } = browserFor({ initialUrl: 'about:blank' });
    await expect(browser.info()).resolves.toMatchObject({ valid: true });
    expect(channel.sent.some((msg) => msg.method === 'Page.navigate'
      && msg.params?.url === 'https://www.linkedin.com/feed/')).toBe(true);
  });

  it('rejects a login wall without navigating away from it', async () => {
    const { browser, channel } = browserFor({ initialUrl: 'https://www.linkedin.com/authwall?sessionExpired=true' });
    await expect(browser.info()).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(channel.sent.filter((msg) => msg.method === 'Page.navigate')).toEqual([]);
  });

  it('refuses to type when only the profile header names the recipient', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { browser, channel } = browserFor({
      openRecipient: '',
      now: () => now,
      onEvaluate: (expression) => {
        if (!expression.includes('__jobhuntQuery =') && expression.includes('msg-overlay-conversation-bubble')) {
          now = new Date(now.getTime() + 20_000);
        }
      },
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    expect(channel.insertTexts).toEqual([]);
  });

  it('blocks a send when no verified recipient appears', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Grace Hopper' }],
      openRecipient: null,
      now: () => now,
      onEvaluate: (expression) => {
        // Advance only the post-cleanup conversation poll, not overlay inspection itself.
        if (expression.includes(':not(.msg-overlay-conversation-bubble--is-minimized)')) {
          now = new Date(now.getTime() + 20_000);
        }
      },
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    expect(channel.insertTexts).toEqual([]);
  });

  it('refuses to overwrite an unsent draft in the verified conversation', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed', editor: 'old draft' }] });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).rejects.toMatchObject({
      code: 'STALE_THREAD',
      details: { drafts: ['Dana Reed'] },
    });
    expect(channel.insertTexts).toEqual([]);
  });

  it('clears only the unsent draft in the verified conversation without sending', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed', editor: 'old draft' }] });
    await expect(browser.clearDraft('dana-reed', 'Dana Reed')).resolves.toEqual({ cleared: true, text: 'old draft' });
    expect(channel.draftTexts()).toEqual(['']);
    expect(channel.insertTexts).toEqual(['']);
    expect(queryExpressions(channel).some((expression) => expression.includes('"nameRegex":"^send"'))).toBe(false);
  });

  it('reports no draft to clear when the verified editor is empty', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed' }] });
    await expect(browser.clearDraft('dana-reed', 'Dana Reed')).resolves.toEqual({ cleared: false });
    expect(channel.insertTexts).toEqual([]);
  });

  it('refuses to clear a draft held by a different recipient', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Grace Hopper', editor: 'private draft' }],
      openRecipient: null,
      now: () => now,
      onEvaluate: (expression) => {
        if (expression.includes(':not(.msg-overlay-conversation-bubble--is-minimized)')) {
          now = new Date(now.getTime() + 20_000);
        }
      },
    });
    await expect(browser.clearDraft('dana-reed', 'Dana Reed')).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    expect(channel.insertTexts).toEqual([]);
    expect(channel.draftTexts()).toEqual(['private draft']);
  });

  it('sets an exact draft in the verified conversation without sending', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed' }] });
    await expect(browser.setDraft('dana-reed', 'Dana Reed', 'Hello Dana')).resolves.toEqual({ ok: true, text: 'Hello Dana' });
    expect(channel.draftTexts()).toEqual(['Hello Dana']);
    expect(channel.insertTexts).toEqual(['Hello Dana']);
    expect(queryExpressions(channel).some((expression) => expression.includes('"nameRegex":"^send"'))).toBe(false);
  });

  it('refuses to overwrite a different unsent draft when setting a draft', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed', editor: 'old draft' }] });
    await expect(browser.setDraft('dana-reed', 'Dana Reed', 'Hello Dana')).rejects.toMatchObject({ code: 'STALE_THREAD' });
    expect(channel.insertTexts).toEqual([]);
    expect(channel.draftTexts()).toEqual(['old draft']);
  });

  it('opens the profile thread through the exact Message link and skips a covered match', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed' }] });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    const messageHit = queryExpressions(channel).find((expression) =>
      expression.includes('__jobhuntQuery.hitPoint(') && expression.includes('"role":"link"'));
    expect(messageHit).toBeDefined();
    expect(argumentAt(messageHit!, 'hitPoint')).toEqual({
      role: 'link', nameRegex: '^message$', nameFlags: 'i',
    });
    expect(queryExpressions(channel).some((expression) => expression.includes(':has-text("Message")'))).toBe(false);
  });

  it('closes a restored conversation before sending to the requested recipient', async () => {
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Grace Hopper' }],
      openRecipient: 'Dana Reed',
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.bubbleRecipients()).toEqual(['Dana Reed']);
    expect(channel.insertTexts).toEqual(['Hello Dana']);
  });

  it('refuses to send when a preserved draft keeps another conversation open', async () => {
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Grace Hopper', editor: 'private draft' }],
      openRecipient: 'Dana Reed',
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).rejects.toMatchObject({ code: 'STALE_THREAD' });
    expect(channel.insertTexts).toEqual([]);
    expect(channel.bubbleRecipients()).toEqual(['Grace Hopper']);
  });

  it('refuses to send when the restored overlay could not be inspected', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed' }], failOverlayInspection: true });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
    expect(channel.insertTexts).toEqual([]);
    expect(channel.sent.some((msg) => msg.method === 'Input.dispatchMouseEvent')).toBe(false);
  });

  it('rechecks the pinned recipient before typing when bubbles reorder during pinning', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Dana Reed' }, { recipient: 'Grace Hopper' }],
      swapBubblesOnPin: true,
      now: () => now,
      onEvaluate: (expression) => {
        if (expression.includes('__jobhuntQuery.pin(')) now = new Date(now.getTime() + 20_000);
      },
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    expect(channel.insertTexts).toEqual([]);
  });

  it('activates the verified Send button with a trusted CDP mouse click', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed' }] });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    const sendHit = queryExpressions(channel).find((expression) =>
      expression.includes('__jobhuntQuery.hitPoint(') && expression.includes('"nameRegex":"^send"'));
    expect(sendHit).toBeDefined();
    expect(channel.sent.some((msg) => msg.method === 'Input.dispatchMouseEvent'
      && msg.params?.type === 'mouseReleased')).toBe(true);
    expect(queryExpressions(channel).some((expression) => expression.includes('__jobhuntQuery.click('))).toBe(false);
    expect(channel.insertTexts).toEqual(['Hello Dana']);
    expect(channel.bubbleRecipients()).toEqual(['Dana Reed']);
  });

  it('clicks Send exactly once when the first click registers', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed' }] });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.sendClickCount).toBe(1);
  });

  it('clicks Send once more when LinkedIn swallowed the first click and the draft is still there', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed' }], dropSendClicks: 1 });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.sendClickCount).toBe(2);
    expect(channel.bubbleRecipients()).toEqual(['Dana Reed']);
  });

  it('never clicks Send a third time when LinkedIn keeps ignoring it', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed' }], dropSendClicks: 99 });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'ambiguous' });
    expect(channel.sendClickCount).toBe(2);
  }, 30_000);

  it('does not click Send again when the conversation disappears after the click', async () => {
    vi.useFakeTimers();
    try {
      const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed' }], bubbleDisappearsOnSend: true });
      const pending = browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed');
      await vi.advanceTimersByTimeAsync(20_000);
      await expect(pending).resolves.toMatchObject({ status: 'ambiguous' });
      expect(channel.sendClickCount).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries the profile Message click when LinkedIn ignores the first one', async () => {
    const { browser, channel } = browserFor({
      bubbles: [],
      openRecipient: 'Dana Reed',
      openMessageAfterClicks: 2,
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.messageClickCount).toBe(2);
    expect(channel.insertTexts).toEqual(['Hello Dana']);
  });

  it('waits through a briefly wrong conversation for the verified recipient', async () => {
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Grace Hopper' }],
      openRecipient: 'Grace Hopper',
      revealRecipientAfterCounts: { counts: 2, recipient: 'Dana Reed' },
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.insertTexts).toEqual(['Hello Dana']);
  });

  it('closes a restored conversation before reading another person\'s thread', async () => {
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Grace Hopper' }],
      openRecipient: 'Dana Reed',
    });
    await expect(browser.readThread('dana-reed', 'Dana Reed')).resolves.toEqual(expect.any(Array));
    expect(channel.bubbleRecipients()).toEqual([]);
  });

  it('sends an existing exact draft instead of retyping or rejecting it', async () => {
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Dana Reed', editor: 'Hello Dana', bodies: ['Earlier message'] }],
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.insertTexts).toEqual([]);
    expect(queryExpressions(channel).some((expression) => expression.includes('__jobhuntQuery.focus('))).toBe(false);
    expect(channel.bubblesAtSend.at(-1)).toEqual(['Earlier message', 'Hello Dana']);
  });

  it('reuses an exact draft restored after the initial overlay inspection', async () => {
    const { browser, channel } = browserFor({
      bubbles: [],
      revealRecipientAfterCounts: { counts: 1, recipient: 'Dana Reed', editor: 'Hello Dana' },
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.insertTexts).toEqual([]);
    expect(channel.bubblesAtSend.at(-1)).toEqual(['Hello Dana']);
  });

  it('cancels a discard dialog that accompanies a late-restored exact draft', async () => {
    const { browser, channel } = browserFor({
      bubbles: [],
      revealRecipientAfterCounts: { counts: 1, recipient: 'Dana Reed', editor: 'Hello Dana' },
      reopenDialogAfterEditorRead: true,
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.discardCancellations).toBeGreaterThan(0);
    expect(channel.insertTexts).toEqual([]);
    expect(channel.bubblesAtSend.at(-1)).toEqual(['Hello Dana']);
  });

  it('cancels a discard dialog that reappears before Send is activated', async () => {
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Dana Reed', editor: 'Hello Dana' }],
      reopenDialogAfterPin: true,
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.discardCancellations).toBeGreaterThan(1);
    expect(channel.bubblesAtSend.at(-1)).toEqual(['Hello Dana']);
  });

  it('does not reuse a draft held by a different recipient', async () => {
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Grace Hopper', editor: 'Hello Dana' }],
      openRecipient: 'Dana Reed',
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).rejects.toMatchObject({ code: 'STALE_THREAD' });
    expect(channel.insertTexts).toEqual([]);
  });

  it('focuses and selects the verified editor with trusted CDP input before inserting text', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed' }] });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    const keys = channel.sent.filter((msg) => msg.method === 'Input.dispatchKeyEvent');
    expect(keys.some((msg) => String(msg.params?.key) === 'a' && msg.params?.modifiers === 2)).toBe(true);
    expect(queryExpressions(channel).some((expression) => expression.includes('__jobhuntQuery.activeMatches('))).toBe(true);
    expect(queryExpressions(channel).some((expression) => expression.includes('__jobhuntQuery.focus('))).toBe(false);
    expect(channel.insertTexts).toEqual(['Hello Dana']);
    expect(queryExpressions(channel).some((expression) =>
      expression.includes('const found =') && expression.includes('"pinned"'))).toBe(true);
  });

  it('resolves Send and delivered bodies inside the verified bubble', async () => {
    const { browser, channel } = browserFor({
      bubbles: [
        { recipient: 'Dana Reed' },
        { recipient: 'Grace Hopper', bodies: ['Hello Dana'] },
      ],
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    const bodyExpressions = queryExpressions(channel).filter((expression) => expression.includes('msg-s-event-listitem__body'));
    expect(bodyExpressions.length).toBeGreaterThan(0);
    expect(bodyExpressions.every((expression) => expression.includes('"within"') && expression.includes('"pinned"'))).toBe(true);
    expect(bodyExpressions.some((expression) => expression.includes('"index":1'))).toBe(false);
    expect(queryExpressions(channel).some((expression) => expression.includes('"nameRegex":"^send"') && expression.includes('"pinned"'))).toBe(true);
  });

  it('confirms a send only when a new exact delivered body appears', async () => {
    const { browser, channel } = browserFor({ bubbles: [{ recipient: 'Dana Reed', bodies: ['Hello Dana'] }] });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.insertTexts).toEqual(['Hello Dana']);
  });

  it('keeps confirmation pinned to the verified bubble and gives up within 15 seconds', async () => {
    vi.useFakeTimers();
    try {
      const { browser, channel } = browserFor({
        bubbles: [{ recipient: 'Dana Reed' }],
        bubbleDisappearsOnSend: true,
      });
      const pending = browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed');
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(16_000);
      await expect(pending).resolves.toMatchObject({ status: 'ambiguous' });
      const sendAt = queryExpressions(channel).findIndex((expression) => expression.includes('"nameRegex":"^send"'));
      expect(sendAt).toBeGreaterThanOrEqual(0);
      const afterSend = queryExpressions(channel).slice(sendAt + 1);
      expect(afterSend.some((expression) => expression.includes('msg-overlay-conversation-bubble'))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops sibling bubble reads once the deadline is exhausted', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Dana Reed' }],
      now: () => now,
      onEvaluate: (expression) => {
        if (expression.includes('__jobhuntQuery.resolve(') && expression.includes('"selector":"header"') && expression.includes('"within"')) {
          now = new Date(now.getTime() + 20_000);
        }
      },
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    const headerReads = queryExpressions(channel).filter((expression) =>
      expression.includes('__jobhuntQuery.resolve(') && expression.includes('"selector":"header"') && expression.includes('"within"'));
    expect(headerReads.length).toBeGreaterThan(0);
    const pillReads = queryExpressions(channel).filter((expression) =>
      expression.includes('__jobhuntQuery.resolve(') && expression.includes('msg-connections-typeahead') && expression.includes('"within"'));
    expect(pillReads).toEqual([]);
  });

  it('bounds conversation discovery by injected wall-clock time', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { browser, channel } = browserFor({
      bubbles: [],
      openRecipient: null,
      now: () => now,
      onEvaluate: (expression) => {
        if (!expression.includes('__jobhuntQuery =') && expression.includes('msg-overlay-conversation-bubble')) {
          now = new Date(now.getTime() + 20_000);
        }
      },
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    const polls = queryExpressions(channel).filter((expression) => expression.includes('msg-overlay-conversation-bubble'));
    expect(polls.length).toBeLessThanOrEqual(2);
  });

  it('bounds send confirmation by injected wall-clock time', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Dana Reed' }],
      bubbleDisappearsOnSend: true,
      now: () => now,
      onEvaluate: (expression) => {
        if (!expression.includes('__jobhuntQuery =') && expression.includes('msg-s-event-listitem__body')) {
          now = new Date(now.getTime() + 20_000);
        }
      },
    });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).resolves.toMatchObject({ status: 'ambiguous' });
    const polls = queryExpressions(channel).filter((expression) =>
      expression.includes('msg-s-event-listitem__body') && expression.includes('"pinned"'));
    // The pre-send read, the post-click register check, and at most one confirmation read.
    expect(polls.length).toBeLessThanOrEqual(3);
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

  it('preserves drafts while closing other bubbles through their own controls', async () => {
    const { browser } = browserFor({
      bubbles: [{ recipient: 'Dana Reed', editor: 'draft' }, { recipient: 'Grace Hopper' }],
    });
    await expect(browser.closeOverlay()).resolves.toEqual({
      closed: false,
      complete: true,
      remaining: 1,
      recipients: ['Dana Reed'],
      drafts: ['Dana Reed'],
    });
  });

  it('bounds overlay cleanup by injected wall-clock time', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { browser, channel } = browserFor({
      bubbles: [{ recipient: 'Grace Hopper' }],
      now: () => now,
      onEvaluate: (expression) => {
        if (!expression.includes('__jobhuntQuery =') && expression.includes('msg-overlay-conversation-bubble')) {
          now = new Date(now.getTime() + 20_000);
        }
      },
    });
    await expect(browser.closeOverlay()).resolves.toMatchObject({ complete: false });
    const editorReads = queryExpressions(channel).filter((expression) => expression.includes('contenteditable'));
    expect(editorReads).toEqual([]);
  });

  it('reports an incomplete overlay when a bubble read fails', async () => {
    const { browser } = browserFor({ bubbles: [{ recipient: 'Grace Hopper' }], failReads: true });
    await expect(browser.closeOverlay()).resolves.toMatchObject({ closed: false, complete: false });
  });

  it('activates the invitation Send control with a trusted CDP click', async () => {
    const html = profileHtml.replace('· 1st', '· 2nd');
    const { browser, channel } = browserFor({ htmlOverride: html });
    await expect(browser.sendInvite('dana-reed')).resolves.toMatchObject({ status: 'sent' });
    const sendHit = queryExpressions(channel).find((expression) =>
      expression.includes('__jobhuntQuery.hitPoint(') && expression.includes('"nameRegex":"^send"'));
    expect(sendHit).toBeDefined();
    expect(queryExpressions(channel).some((expression) => expression.includes('__jobhuntQuery.click('))).toBe(false);
  });

  it('does not activate a restored conversation Send while inviting', async () => {
    const html = profileHtml.replace('· 1st', '· 2nd');
    const { browser, channel } = browserFor({
      htmlOverride: html,
      bubbles: [{ recipient: 'Grace Hopper', editor: 'unsent text' }],
    });
    await expect(browser.sendInvite('dana-reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.bubblesAtSend).toEqual([]);
    expect(channel.invitePending).toBe(true);
  });

  it('tries the last visible Connect candidate first when an earlier copy is covered', async () => {
    const html = profileHtml.replace('· 1st', '· 2nd');
    const { browser, channel } = browserFor({ htmlOverride: html, coveredFirstConnect: true });
    await expect(browser.sendInvite('dana-reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.connectClicks).toEqual([
      'https://www.linkedin.com/in/dana-reed/?custom-invite&vanityName=dana-reed',
    ]);
  });

  it('activates Add a note before filling a gated invitation note', async () => {
    const html = profileHtml.replace('· 1st', '· 2nd');
    const { browser, channel } = browserFor({ htmlOverride: html, noteFlow: 'gated' });
    await expect(browser.sendInvite('dana-reed', 'Hello Dana')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.insertTexts).toEqual(['Hello Dana']);
    expect(queryExpressions(channel).some((expression) => expression.includes('__jobhuntQuery.hitPoint(')
      && expression.includes('add a note'))).toBe(true);
  });

  it('keeps a restored messaging draft intact while filling a scoped invitation note', async () => {
    const html = profileHtml.replace('· 1st', '· 2nd');
    const { browser, channel } = browserFor({
      htmlOverride: html,
      noteFlow: 'gated',
      decoyInviteComposer: true,
      bubbles: [{ recipient: 'Grace Hopper', editor: 'unsent text' }],
    });
    await expect(browser.sendInvite('dana-reed', 'Hello Dana')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.draftTexts()).toEqual(['unsent text']);
    expect(channel.inviteNote).toBe('Hello Dana');
    expect(channel.addNoteClickScopes).toEqual(['inviteDialog']);
  });

  it('does not confirm an invitation from unrelated page pending text', async () => {
    const html = profileHtml.replace('· 1st', '· 2nd');
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { browser, channel } = browserFor({
      htmlOverride: html,
      decoyPending: true,
      withholdInvitePending: true,
      now: () => now,
      onEvaluate: (expression) => {
        if (expression.includes('__jobhuntQuery.count(') && expression.includes('pending')) {
          now = new Date(now.getTime() + 10_000);
        }
      },
    });
    await expect(browser.sendInvite('dana-reed')).resolves.toMatchObject({ status: 'ambiguous' });
    expect(channel.invitePending).toBe(false);
    expect(queryExpressions(channel).some((expression) =>
      expression.includes('pending') && expression.includes('send-invite'))).toBe(true);
  });

  it('reports NOTE_UNAVAILABLE when Add a note reveals no note box', async () => {
    const html = profileHtml.replace('· 1st', '· 2nd');
    const { browser } = browserFor({ htmlOverride: html, noteFlow: 'unavailable' });
    await expect(browser.sendInvite('dana-reed', 'Hello Dana')).rejects.toMatchObject({ code: 'NOTE_UNAVAILABLE' });
  });

  it('never activates a stranger Connect item from the More dropdown', async () => {
    const html = profileHtml.replace('· 1st', '· 2nd');
    const { browser, channel } = browserFor({ inviteMode: 'more', htmlOverride: html, strangerConnect: true });
    await expect(browser.sendInvite('dana-reed')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.moreClickScopes).toEqual(['profileActions']);
    expect(channel.connectClicks).toEqual([
      'https://www.linkedin.com/in/dana-reed/?custom-invite&vanityName=dana-reed',
    ]);
  });

  it('uses the More dropdown fallback and confirms a pending invitation', async () => {
    const html = profileHtml.replace('· 1st', '· 2nd');
    const { browser, channel } = browserFor({ inviteMode: 'more', htmlOverride: html });
    await expect(browser.sendInvite('dana-reed', 'Hello Dana')).resolves.toMatchObject({ status: 'sent' });
    expect(channel.insertTexts).toEqual(['Hello Dana']);
    expect(queryExpressions(channel).some((expression) => expression.includes('dropdown__content'))).toBe(true);
    expect(queryExpressions(channel).some((expression) => expression.includes('pending'))).toBe(true);
  });

  it('refuses an invitation that is already pending without clicking', async () => {
    const html = profileHtml
      .replace('<p><span>· 1st</span></p>', '<p><span>Pending</span></p>')
      .replace('Profile 1st', 'Profile 2nd');
    const { browser, channel } = browserFor({ htmlOverride: html });
    await expect(browser.sendInvite('dana-reed')).resolves.toMatchObject({ status: 'already_pending' });
    expect(channel.sent.filter((msg) => msg.method === 'Input.dispatchMouseEvent')).toEqual([]);
  });

  it('captures company media through the injected sink', async () => {
    const seen: MediaCaptureInput[] = [];
    const media: MediaSink = {
      async capture(input, writePng) {
        seen.push(input);
        await writePng('/tmp/opencode/cdp-company-media.png');
        const record: MediaRecord = {
          id: `media-${seen.length}`, kind: input.kind, key: input.key,
          file: 'cdp-company-media.png', capturedAt: '2026-01-01T00:00:00.000Z', source: input.source,
        };
        return record;
      },
    };
    const { browser, channel } = browserFor({}, media);
    await browser.captureCompanyMedia({ company: 'Acme, Inc.', pageUrl: 'https://www.linkedin.com/company/2711891/' });
    expect(seen).toEqual([{ kind: 'company', key: expect.stringContaining('acme-inc'), source: 'company_page' }]);
    expect(channel.screenshots[0]?.clip).toEqual({ x: 1, y: 2, width: 3, height: 4, scale: 1 });
  });
});
