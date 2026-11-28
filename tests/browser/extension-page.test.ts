import { describe, expect, it } from 'vitest';
import { CdpPage } from '../../src/browser/extension/page.js';
import type { CdpEvent, CdpTransport } from '../../src/browser/extension/transport.js';

interface Call { method: string; params?: Record<string, unknown>; phase: string }

class ScriptedTransport implements CdpTransport {
  readonly calls: Call[] = [];
  phase = 'old';
  editorText = '';
  evalReply: unknown | ((expression: string) => unknown) | undefined;
  private readonly events = new Set<(msg: CdpEvent) => void>();

  send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    this.calls.push({ method, params, phase: this.phase });
    if (method === 'Page.navigate') {
      queueMicrotask(() => {
        this.phase = 'new';
        this.emit({ method: 'Page.frameNavigated', params: { frame: { id: 'main', url: params?.url } } });
        this.emit({ method: 'Page.loadEventFired', params: {} });
      });
    }
    if (method === 'Input.insertText') this.editorText = String(params?.text ?? '');
    if (method === 'Runtime.evaluate' && this.evalReply !== undefined) {
      const value = typeof this.evalReply === 'function' ? this.evalReply(String(params?.expression ?? '')) : this.evalReply;
      return Promise.resolve({ result: { value } });
    }
    return Promise.resolve(this.reply(method));
  }

  onEvent(cb: (msg: CdpEvent) => void): () => void {
    this.events.add(cb);
    return () => { this.events.delete(cb); };
  }

  pendingCount(): number { return 0; }
  close(): void { this.events.clear(); }

  private emit(msg: CdpEvent): void {
    for (const handler of this.events) handler(msg);
  }

  private reply(method: string): unknown {
    if (method === 'Runtime.evaluate') return { result: { value: this.editorText } };
    if (method === 'Storage.getCookies') {
      return { cookies: [{ name: 'lidc', value: '1', domain: '.linkedin.com', path: '/foo' }] };
    }
    if (method === 'Page.captureScreenshot') return { data: Buffer.from('png').toString('base64') };
    return {};
  }
}

describe('CdpPage', () => {
  it('enables CDP domains and installs the shim only after the navigation commits', async () => {
    const transport = new ScriptedTransport();
    const page = new CdpPage(transport);
    await page.goto('https://www.linkedin.com/feed/');
    expect(transport.calls.map((call) => call.method)).toEqual(expect.arrayContaining(['Page.enable', 'Runtime.enable', 'Page.navigate']));
    const installs = transport.calls.filter((call) => call.method === 'Runtime.evaluate' && String(call.params?.expression).includes('__jobhuntQuery ='));
    expect(installs.length).toBeGreaterThan(0);
    expect(installs.every((call) => call.phase === 'new')).toBe(true);
    expect(transport.calls.findIndex((call) => call.method === 'Page.navigate'))
      .toBeLessThan(installs[0] === undefined ? -1 : transport.calls.indexOf(installs[0]!));
  });

  it('clears the editor before inserting approved text and verifies the result', async () => {
    const transport = new ScriptedTransport();
    const page = new CdpPage(transport);
    await page.fill('[data-test="editor"]', 'Hello');
    const methods = transport.calls.map((call) => call.method);
    expect(methods.indexOf('Input.dispatchKeyEvent')).toBeLessThan(methods.indexOf('Input.insertText'));
    expect(transport.calls.some((call) => call.method === 'Input.dispatchKeyEvent' && String(call.params?.key) === 'a')).toBe(true);
    expect(transport.calls.some((call) => call.method === 'Input.insertText' && call.params?.text === 'Hello')).toBe(true);
  });

  it('rejects when the editor does not contain the inserted text', async () => {
    const transport = new ScriptedTransport();
    transport.send('Input.insertText', { text: 'ignored' }).catch(() => undefined);
    transport.editorText = 'stale';
    const page = new CdpPage(transport);
    await expect(page.verifyText('[data-test="editor"]', 'Hello')).rejects.toThrow(/editor text/);
  });

  it('passes a screenshot clip through to CDP', async () => {
    const transport = new ScriptedTransport();
    const page = new CdpPage(transport);
    const clip = { x: 1, y: 2, width: 3, height: 4 };
    await expect(page.screenshot({ clip })).resolves.toEqual(Buffer.from('png'));
    expect(transport.calls.find((call) => call.method === 'Page.captureScreenshot')?.params?.clip).toEqual(clip);
  });

  it('filters cookies by the URL pathname', async () => {
    const transport = new ScriptedTransport();
    const page = new CdpPage(transport);
    await expect(page.cookies('https://www.linkedin.com/foo/bar')).resolves.toEqual([{ name: 'lidc', value: '1' }]);
    await expect(page.cookies('https://www.linkedin.com/other')).resolves.toEqual([]);
  });

  it('does not dispatch mouse events when another element covers the click point', async () => {
    const transport = new ScriptedTransport();
    transport.evalReply = (expression) => expression.includes('__jobhuntQuery.hitTest')
      ? { x: 10, y: 20, ok: false, top: { tag: 'a', href: 'https://www.linkedin.com/premium/products/', text: 'Premium for your Page' } }
      : undefined;
    const page = new CdpPage(transport);
    await page.click('a[aria-label="Message"]');
    expect(transport.calls.some((call) => call.method === 'Input.dispatchMouseEvent')).toBe(false);
    expect(transport.calls.some((call) => call.method === 'Runtime.evaluate' && String(call.params?.expression).includes('__jobhuntQuery.click('))).toBe(true);
  });
});
