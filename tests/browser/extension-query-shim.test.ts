// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUERY_SHIM_SOURCE } from '../../src/browser/extension/query-shim.js';

interface Resolved {
  text: string;
  value: string;
  src: string;
  href: string;
  html: string;
}
interface Shim {
  resolve(spec: unknown, filter?: { hasText?: string; visibleOnly?: boolean }): Resolved[];
  point(spec: unknown, index?: number): { x: number; y: number };
  hitTest(spec: unknown, index?: number): {
    x: number; y: number; ok: boolean; top: { tag: string; href: string; text: string } | null;
  };
  hitPoint(spec: unknown, index?: number): {
    x: number; y: number; ok: boolean; top: { tag: string; href: string; text: string } | null; reason?: string;
  };
  activeMatches(spec: unknown, index?: number): boolean;
  rect(spec: unknown, index?: number): { x: number; y: number; width: number; height: number };
  count(spec: unknown): number;
  pin(spec: unknown, index?: number): string;
  release(token: string): void;
  scrollTop(spec: unknown, value?: number): number;
  scrollIntoView(spec: unknown): void;
  html(spec?: unknown): string;
  discardDialogCancelSpec(): { pinned: string } | null;
  url(): string;
  title(): string;
  diagnostics(): {
    url: string;
    title: string;
    readyState: string;
    activeElement: { tag: string; ariaLabel: string; text: string } | null;
    dialogs: number;
    messageControls: Array<{
      tag: string; text: string; ariaLabel: string; href: string; visible: boolean;
      hit: { ok: boolean; top: { tag: string; href: string; text: string } | null };
    }>;
    bubbleCount: number;
    conversationBubbles: Array<{
      active: boolean;
      header: string;
      editors: string[];
      bodies: string[];
      sendButtons: Array<{ text: string; disabled: boolean; ariaDisabled: string }>;
    }>;
  };
}

declare global {
  interface Window { __jobhuntQuery?: Shim }
}

beforeEach(() => {
  document.title = 'Ada Lovelace';
  document.body.innerHTML = `
    <div id="interop-outlet"></div>
    <button aria-label="Connect">Connect</button>
    <button aria-label="Follow" style="display:none">Follow</button>
    <input value="hello">
    <button aria-label="Send">Send</button>
    <a id="profile-link" href="https://www.linkedin.com/in/ada-lovelace/">Ada Lovelace</a>
  `;
  const outlet = document.querySelector('#interop-outlet')!;
  const shadow = outlet.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <div data-test="bubble">
      <header data-test="header">Grace Hopper</header>
      <p data-test="body">Hello from the shadow root</p>
      <textarea data-test="editor"></textarea>
      <button data-test="send">Send</button>
    </div>
  `;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 10, y: 20, left: 10, top: 20, width: 100, height: 40, right: 110, bottom: 60, toJSON: () => ({}),
  } as DOMRect);
  new Function(QUERY_SHIM_SOURCE)();
});
afterEach(() => {
  delete window.__jobhuntQuery;
  vi.restoreAllMocks();
});

describe('QUERY_SHIM_SOURCE', () => {
  it('installs a shim that resolves visible elements by selector, role and text', () => {
    const q = window.__jobhuntQuery!;
    expect(q.count('button')).toBe(3);
    expect(q.resolve('button', { visibleOnly: false })).toHaveLength(4);
    expect(q.resolve({ role: 'button', name: 'connect' }).map((el) => el.text)).toEqual(['Connect']);
    expect(q.resolve('button', { hasText: 'Connect' })).toHaveLength(1);
    expect(q.resolve('button:has-text("Connect")')).toHaveLength(1);
    expect(q.resolve('button', { hasText: 'Missing' })).toHaveLength(0);
  });

  it('finds elements inside open shadow roots and flattens them into html()', () => {
    const q = window.__jobhuntQuery!;
    expect(q.count('[data-test="bubble"]')).toBe(1);
    expect(q.resolve('[data-test="body"]')[0]!.text).toContain('Hello from the shadow root');
    expect(q.point('[data-test="bubble"]')).toEqual({ x: 60, y: 40 });
    expect(q.html()).toContain('data-test="body"');
    expect(q.html()).toContain('Hello from the shadow root');
  });

  it('serializes only the requested node when html() receives a spec', () => {
    const q = window.__jobhuntQuery!;
    expect(q.html('[data-test="bubble"]')).toContain('Hello from the shadow root');
    expect(q.html('[data-test="header"]')).not.toContain('Hello from the shadow root');
    expect(q.resolve('#profile-link')[0]!.href).toBe('https://www.linkedin.com/in/ada-lovelace/');
  });

  it('supports scoped, regex and role-regex selector specs', () => {
    const q = window.__jobhuntQuery!;
    expect(q.resolve({ within: '#interop-outlet', selector: '[data-test="editor"]' })).toHaveLength(1);
    expect(q.resolve({ regex: 'hello from', flags: 'i' }).map((el) => el.text)).toContain('Hello from the shadow root');
    expect(q.resolve({ role: 'button', nameRegex: '^send$' })).toHaveLength(2);
    expect(q.resolve({ within: { role: 'button', name: 'Send' }, index: 0 })).toHaveLength(1);
  });

  it('pins a resolved node so later scoped queries survive sibling changes', () => {
    const q = window.__jobhuntQuery!;
    const token = q.pin('[data-test="bubble"]');
    expect(q.count({ pinned: token, selector: '[data-test="body"]' })).toBe(1);
    const other = document.createElement('div');
    other.innerHTML = '<p data-test="body">Another body</p>';
    document.body.prepend(other);
    expect(q.resolve({ pinned: token, selector: '[data-test="body"]' }).map((el) => el.text)).toEqual(['Hello from the shadow root']);
    q.release(token);
    expect(q.resolve({ pinned: token, selector: '[data-test="body"]' })).toHaveLength(0);
  });

  it('applies :has-text() to each comma-separated selector independently', () => {
    const q = window.__jobhuntQuery!;
    expect(q.resolve('button[aria-label="Send"]:has-text("Send"), button[data-test="nope"]').map((el) => el.text)).toEqual(['Send']);
    expect(q.resolve('button:has-text("Nope"), button[aria-label="Send"]').map((el) => el.text)).toEqual(['Send']);
  });

  it('exposes rects, scroll helpers, values, sources and document metadata', () => {
    const q = window.__jobhuntQuery!;
    expect(q.rect('[data-test="bubble"]')).toEqual({ x: 10, y: 20, width: 100, height: 40 });
    expect(() => q.scrollIntoView('[data-test="bubble"]')).not.toThrow();
    expect(q.resolve('input')[0]!.value).toBe('hello');
    expect(q.resolve('input')[0]!.src).toBe('');
    expect(q.resolve('button')[0]!.html).toContain('<button');
    expect(q.scrollTop('[data-test="bubble"]', 12)).toBe(12);
    expect(q.url()).toBe(window.location.href);
    expect(q.title()).toBe('Ada Lovelace');
  });

  it('dumps message controls and conversation state for debugging', () => {
    const link = document.createElement('a');
    link.setAttribute('aria-label', 'Message Grace Hopper');
    link.href = 'https://www.linkedin.com/messaging/compose/?recipient=abc';
    link.textContent = 'Message';
    document.body.prepend(link);
    const bubble = document.querySelector('#interop-outlet')!.shadowRoot!.querySelector('[data-test="bubble"]')!;
    bubble.classList.add('msg-overlay-conversation-bubble', 'msg-overlay-conversation-bubble--is-active');
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.setAttribute('role', 'textbox');
    bubble.appendChild(editor);
    const q = window.__jobhuntQuery!;
    const dump = q.diagnostics();
    expect(dump.url).toBe(window.location.href);
    expect(dump.title).toBe('Ada Lovelace');
    expect(dump.messageControls).toEqual(expect.arrayContaining([
      expect.objectContaining({
        tag: 'a', text: 'Message', ariaLabel: 'Message Grace Hopper', href: link.href,
      }),
    ]));
    expect(dump.conversationBubbles[0]).toMatchObject({
      header: expect.stringContaining('Grace Hopper'),
      editors: [''],
      sendButtons: [expect.objectContaining({ text: 'Send' })],
    });
  });

  it('matches role names with leading whitespace in the visible label', () => {
    const button = document.createElement('button');
    button.id = 'whitespace-send';
    button.innerHTML = '\n      Send\n    ';
    document.body.appendChild(button);
    const q = window.__jobhuntQuery!;
    const matches = q.resolve({ role: 'button', nameRegex: '^send$' });
    expect(matches.some((element) => element.html.includes('whitespace-send'))).toBe(true);
  });

  it('exposes the discard-message Cancel target without activating it in-page', () => {
    const overlay = document.createElement('div');
    overlay.className = 'artdeco-modal-overlay--layer-confirmation';
    overlay.innerHTML = `
      <div role="alertdialog">
        <p>Leave? Are you sure you want to discard this message?</p>
        <button data-test="cancel">Cancel</button>
        <button data-test="discard">Discard</button>
      </div>
    `;
    document.body.appendChild(overlay);
    const cancel = overlay.querySelector('[data-test="cancel"]')!;
    const discard = overlay.querySelector('[data-test="discard"]')!;
    const cancelSpy = vi.spyOn(cancel, 'click');
    const discardSpy = vi.spyOn(discard, 'click');
    const q = window.__jobhuntQuery!;
    const spec = q.discardDialogCancelSpec();
    expect(spec?.pinned).toEqual(expect.any(String));
    expect(q.resolve(spec!).map((element) => element.text)).toEqual(['Cancel']);
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(discardSpy).not.toHaveBeenCalled();
    expect(overlay.isConnected).toBe(true);
    q.release(spec!.pinned);
  });

  it('leaves unrelated confirmation dialogs alone', () => {
    const overlay = document.createElement('div');
    overlay.className = 'artdeco-modal-overlay--layer-confirmation';
    overlay.innerHTML = `
      <div role="alertdialog">
        <p>Delete this job?</p>
        <button data-test="cancel">Cancel</button>
        <button data-test="delete">Delete</button>
      </div>
    `;
    document.body.appendChild(overlay);
    const cancelSpy = vi.spyOn(overlay.querySelector('[data-test="cancel"]')!, 'click');
    const q = window.__jobhuntQuery!;
    expect(q.discardDialogCancelSpec()).toBeNull();
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(overlay.isConnected).toBe(true);
  });

  it('reports when a premium overlay covers the intended click point', () => {
    const q = window.__jobhuntQuery!;
    const overlay = document.createElement('a');
    overlay.setAttribute('href', 'https://www.linkedin.com/premium/products/');
    overlay.textContent = 'Premium for your Page';
    document.body.prepend(overlay);
    const original = document.elementFromPoint;
    document.elementFromPoint = () => overlay;
    try {
      expect(q.hitTest('button[aria-label="Connect"]').ok).toBe(false);
      expect(q.hitTest('button[aria-label="Connect"]').top?.href).toBe('https://www.linkedin.com/premium/products/');
    } finally {
      document.elementFromPoint = original;
    }
  });

  it('finds an uncovered point inside the intended element instead of clicking through an overlay', () => {
    const q = window.__jobhuntQuery!;
    const button = document.querySelector('button[aria-label="Connect"]')!;
    const overlay = document.createElement('a');
    overlay.setAttribute('href', 'https://www.linkedin.com/premium/products/');
    overlay.textContent = 'Premium for your Page';
    document.body.prepend(overlay);
    const original = document.elementFromPoint;
    document.elementFromPoint = (x: number) => (x < 50 ? button : overlay);
    try {
      const hit = q.hitPoint('button[aria-label="Connect"]');
      expect(hit.ok).toBe(true);
      expect(hit.x).toBeLessThan(50);
      expect(hit.y).toBeGreaterThan(0);
    } finally {
      document.elementFromPoint = original;
    }
    expect((q as unknown as { click?: unknown }).click).toBeUndefined();
  });

  it('refuses a point whose topmost element is an ancestor of the intended control', () => {
    const q = window.__jobhuntQuery!;
    const button = document.querySelector('button[aria-label="Connect"]')!;
    const wrapper = document.createElement('div');
    button.parentNode!.insertBefore(wrapper, button);
    wrapper.appendChild(button);
    const original = document.elementFromPoint;
    // A click at any point in the button's rect currently lands on the wrapper, which would activate the
    // conversation bubble instead of the Send button. An ancestor is never a valid activation target.
    document.elementFromPoint = () => wrapper;
    try {
      expect(q.hitPoint('button[aria-label="Connect"]')).toMatchObject({ ok: false });
    } finally {
      document.elementFromPoint = original;
    }
  });

  it('accepts a point on a label inside the intended control', () => {
    const q = window.__jobhuntQuery!;
    const button = document.querySelector('button[aria-label="Connect"]')!;
    const label = document.createElement('span');
    label.textContent = 'Connect';
    button.appendChild(label);
    const original = document.elementFromPoint;
    document.elementFromPoint = () => label;
    try {
      expect(q.hitPoint('button[aria-label="Connect"]').ok).toBe(true);
    } finally {
      document.elementFromPoint = original;
    }
  });

  it('reports that a node is active through open shadow roots', () => {
    const q = window.__jobhuntQuery!;
    const editor = document.querySelector('#interop-outlet')!.shadowRoot!.querySelector('[data-test="editor"]')! as HTMLElement;
    editor.focus();
    expect(q.activeMatches({ within: '#interop-outlet', selector: '[data-test="editor"]' })).toBe(true);
    expect(q.activeMatches('[data-test="body"]')).toBe(false);
  });

  it('does not throw or claim actionability when the document has no elementFromPoint implementation', () => {
    const q = window.__jobhuntQuery!;
    const original = document.elementFromPoint;
    document.elementFromPoint = undefined as unknown as typeof document.elementFromPoint;
    try {
      expect(q.hitTest('button[aria-label="Connect"]')).toEqual({
        x: 60, y: 40, ok: false, top: null,
      });
      expect(q.hitPoint('button[aria-label="Connect"]')).toMatchObject({ ok: false, top: null });
    } finally {
      document.elementFromPoint = original;
    }
  });
});
