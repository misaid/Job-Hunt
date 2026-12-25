import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

export const ENGINE_SRC = fs.readFileSync(path.join('extension', 'apply', 'engine.js'), 'utf8');
export const CONTENT_SRC = fs.readFileSync(path.join('extension', 'apply', 'content.js'), 'utf8');
export const QUEUE_SRC = fs.readFileSync(path.join('extension', 'apply', 'queue.js'), 'utf8');
export const ADAPTERS_SRC = fs.readFileSync(path.join('extension', 'apply', 'adapters.js'), 'utf8');

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Loaded {
  win: any;
  doc: Document;
  api: any;
}

/** Evaluate the engine inside a jsdom window the way the content script world would. */
export function loadEngine(html = '<!doctype html><html><body></body></html>', opts: { stubFiles?: boolean; url?: string } = {}): Loaded {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: opts.url ?? 'https://boards.greenhouse.io/acme/jobs/1' });
  const win = dom.window as any;
  if (opts.stubFiles !== false) stubFileApis(win);
  win.eval(ENGINE_SRC);
  return { win, doc: win.document, api: win.__jobhuntApply };
}

/** jsdom has no DataTransfer and a read-only FileList; give it the minimum the browser provides. */
export function stubFileApis(win: any): void {
  class FakeDataTransfer {
    private list: unknown[] = [];
    items = { add: (f: unknown) => { this.list.push(f); } };
    get files() { return this.list; }
  }
  win.DataTransfer = FakeDataTransfer;
  const store = new WeakMap<object, unknown[]>();
  Object.defineProperty(win.HTMLInputElement.prototype, 'files', {
    configurable: true,
    get() { return store.get(this) ?? []; },
    set(v: unknown[]) { store.set(this, Array.from(v)); },
  });
}

export function plain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
