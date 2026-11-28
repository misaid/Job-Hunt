// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUERY_SHIM_SOURCE } from '../../src/browser/extension/query-shim.js';

interface Shim {
  resolve(spec: unknown, filter?: { hasText?: string; visibleOnly?: boolean }): Array<{ text: string; value: string; html: string }>;
  point(spec: unknown, index?: number): { x: number; y: number };
  count(spec: unknown): number;
  html(): string;
  url(): string;
  title(): string;
}

declare global {
  interface Window { __jobhuntQuery?: Shim }
}

beforeEach(() => {
  document.title = 'Ada Lovelace';
  document.body.innerHTML = `
    <button aria-label="Connect">Connect</button>
    <button aria-label="Follow" style="display:none">Follow</button>
    <input value="hello">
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
    expect(q.count('button')).toBe(1);
    expect(q.resolve('button', { visibleOnly: false })).toHaveLength(2);
    expect(q.resolve({ role: 'button', name: 'connect' }).map((el) => el.text)).toEqual(['Connect']);
    expect(q.resolve('button', { hasText: 'Connect' })).toHaveLength(1);
    expect(q.resolve('button:has-text("Connect")')).toHaveLength(1);
    expect(q.resolve('button', { hasText: 'Missing' })).toHaveLength(0);
  });

  it('resolves input values and viewport centre points', () => {
    const q = window.__jobhuntQuery!;
    expect(q.resolve('input')[0]!.value).toBe('hello');
    expect(q.point('button')).toEqual({ x: 60, y: 40 });
    expect(() => q.point('.missing')).toThrow(/element not found/);
  });

  it('exposes document html, url and title', () => {
    const q = window.__jobhuntQuery!;
    expect(q.html()).toContain('<button aria-label="Connect">Connect</button>');
    expect(q.url()).toBe(window.location.href);
    expect(q.title()).toBe('Ada Lovelace');
  });
});
