import { describe, expect, it, vi } from 'vitest';
import { CdpPage } from '../../src/browser/extension/page.js';
import type { CdpEvent, CdpTransport } from '../../src/browser/extension/transport.js';

interface Call { method: string; params?: Record<string, unknown>; phase: string }

class ScriptedTransport implements CdpTransport {
  readonly calls: Call[] = [];
  phase = 'old';
  editorText = '';
  omitFrameEvent = false;
  emitDialogOnNavigate = false;
  evalReply: unknown | ((expression: string) => unknown) | undefined;
  rejectMethods = new Set<string>();
  private readonly events = new Set<(msg: CdpEvent) => void>();

  send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    this.calls.push({ method, params, phase: this.phase });
    if (this.rejectMethods.has(method)) return Promise.reject(new Error(`${method} unsupported`));
    if (method === 'Page.navigate') {
      queueMicrotask(() => {
        if (this.emitDialogOnNavigate) {
          this.emit({ method: 'Page.javascriptDialogOpening', params: { type: 'beforeunload', message: 'Leave site?' } });
        }
        this.phase = 'new';
        if (!this.omitFrameEvent) {
          this.emit({ method: 'Page.frameNavigated', params: { frame: { id: 'main', url: params?.url } } });
        }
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
    if (method === 'Network.getCookies') {
      return { cookies: [
        { name: 'lidc', value: '1', domain: '.linkedin.com', path: '/foo' },
        { name: 'li_at', value: 'session', domain: '.linkedin.com', path: '/foo' },
      ] };
    }
    if (method === 'Page.captureScreenshot') return { data: Buffer.from('png').toString('base64') };
    return {};
  }
}

describe('CdpPage', () => {
  it('keeps the page visible without stealing focus, so a background tab can still be driven', async () => {
    const transport = new ScriptedTransport();
    await new CdpPage(transport).goto('https://www.linkedin.com/feed/');
    const focus = transport.calls.find((call) => call.method === 'Emulation.setFocusEmulationEnabled');
    expect(focus?.params).toEqual({ enabled: true });
    expect(transport.calls.some((call) => call.method === 'Page.bringToFront')).toBe(false);
    const order = transport.calls.map((call) => call.method);
    expect(order.indexOf('Emulation.setFocusEmulationEnabled')).toBeLessThan(order.indexOf('Page.navigate'));
  });

  it('carries on when focus emulation is unavailable', async () => {
    const transport = new ScriptedTransport();
    transport.rejectMethods.add('Emulation.setFocusEmulationEnabled');
    await expect(new CdpPage(transport).goto('https://www.linkedin.com/feed/')).resolves.toBeUndefined();
  });

  it('does not grant in-page user activation to shim evaluations', async () => {
    const transport = new ScriptedTransport();
    await new CdpPage(transport).eval('1 + 1');
    expect(transport.calls[0]?.method).toBe('Runtime.evaluate');
    expect(transport.calls[0]?.params).toEqual({
      expression: '1 + 1', returnByValue: true, awaitPromise: true,
    });
  });

  it('installs the shim again after the navigation commits', async () => {
    const transport = new ScriptedTransport();
    const page = new CdpPage(transport);
    await page.goto('https://www.linkedin.com/feed/');
    expect(transport.calls.map((call) => call.method)).toEqual(expect.arrayContaining(['Page.enable', 'Runtime.enable', 'Page.navigate']));
    const installs = transport.calls.filter((call) => call.method === 'Runtime.evaluate' && String(call.params?.expression).includes('__jobhuntQuery ='));
    expect(installs.length).toBeGreaterThan(0);
    expect(installs.some((call) => call.phase === 'new')).toBe(true);
  });

  it('lets LinkedIn render after a navigation before returning', async () => {
    const transport = new ScriptedTransport();
    const page = new CdpPage(transport);
    await page.goto('https://www.linkedin.com/feed/');
    const settle = transport.calls.find((call) => call.method === 'Runtime.evaluate'
      && String(call.params?.expression).includes('__jobhuntRenderSettle(2000)'));
    expect(settle).toBeDefined();
  });

  it('cancels a blocking JavaScript dialog before enabling CDP domains', async () => {
    const transport = new ScriptedTransport();
    const page = new CdpPage(transport);
    await page.goto('https://www.linkedin.com/feed/');
    const dismiss = transport.calls.findIndex((call) => call.method === 'Page.handleJavaScriptDialog');
    expect(dismiss).toBeGreaterThanOrEqual(0);
    expect(transport.calls[dismiss]?.params).toEqual({ accept: false });
    expect(dismiss).toBeLessThan(transport.calls.findIndex((call) => call.method === 'Page.enable'));
  });

  it('cancels a dialog opened by the navigation itself', async () => {
    const transport = new ScriptedTransport();
    transport.emitDialogOnNavigate = true;
    const page = new CdpPage(transport);
    await page.goto('https://www.linkedin.com/feed/');
    const navigate = transport.calls.findIndex((call) => call.method === 'Page.navigate');
    expect(transport.calls.slice(navigate + 1).some((call) => call.method === 'Page.handleJavaScriptDialog'
      && call.params?.accept === false)).toBe(true);
  });

  it('cancels LinkedIn discard dialogs before navigating away', async () => {
    const transport = new ScriptedTransport();
    const target = 'https://www.linkedin.com/feed/';
    transport.evalReply = (expression) => {
      if (expression.includes('__jobhuntQuery.discardDialogCancelSpec()')) return { pinned: 'pin-1' };
      if (expression.includes('__jobhuntQuery.hitPoint(')) return { x: 70, y: 80, ok: true, top: null };
      if (expression.includes('__jobhuntQuery.release(')) return true;
      if (expression.includes('__jobhuntQuery.url()')) return 'https://www.linkedin.com/in/mohamed-said-ba5484287/';
      return undefined;
    };
    const page = new CdpPage(transport);
    await page.goto(target);
    const cancel = transport.calls.findIndex((call) => call.method === 'Runtime.evaluate'
      && String(call.params?.expression).includes('__jobhuntQuery.discardDialogCancelSpec()'));
    const click = transport.calls.findIndex((call) => call.method === 'Input.dispatchMouseEvent'
      && call.params?.type === 'mouseReleased');
    const navigate = transport.calls.findIndex((call) => call.method === 'Page.navigate');
    expect(cancel).toBeGreaterThanOrEqual(0);
    expect(click).toBeGreaterThan(cancel);
    expect(navigate).toBeGreaterThan(click);
  });

  it('does not navigate when the tab is already on the requested URL', async () => {
    const transport = new ScriptedTransport();
    const target = 'https://www.linkedin.com/in/mohamed-said-ba5484287/';
    transport.evalReply = (expression) => {
      if (expression.includes('__jobhuntQuery.discardDialogCancelSpec()')) return null;
      if (expression.includes('__jobhuntQuery.url()')) return target;
      return undefined;
    };
    const page = new CdpPage(transport);
    await page.goto(target);
    expect(transport.calls.some((call) => call.method === 'Page.navigate')).toBe(false);
  });

  it('rejects a navigation without an unhandled load-event timeout', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    vi.useFakeTimers();
    try {
      const transport = new ScriptedTransport();
      transport.omitFrameEvent = true;
      const page = new CdpPage(transport);
      const navigation = page.goto('https://www.linkedin.com/feed/');
      const assertion = expect(navigation).rejects.toThrow(/Timed out waiting for Page.frameNavigated/);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(30_000);
      await assertion;
      await vi.advanceTimersByTimeAsync(0);
      expect(unhandled).toEqual([]);
    } finally {
      vi.useRealTimers();
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('activates and selects the editor with trusted CDP input before inserting approved text', async () => {
    const transport = new ScriptedTransport();
    transport.evalReply = (expression) => {
      if (expression.includes('__jobhuntQuery.hitPoint(')) return { x: 40, y: 50, ok: true, top: null };
      if (expression.includes('__jobhuntQuery.activeMatches(')) return true;
      if (expression.includes('const found =')) return transport.editorText;
      return undefined;
    };
    const page = new CdpPage(transport);
    await page.fill('[data-test="editor"]', 'Hello');
    const mouse = transport.calls.filter((call) => call.method === 'Input.dispatchMouseEvent').map((call) => call.params);
    expect(mouse).toEqual([
      expect.objectContaining({ type: 'mouseMoved', x: 40, y: 50, buttons: 0 }),
      expect.objectContaining({ type: 'mousePressed', x: 40, y: 50, button: 'left', buttons: 1, clickCount: 1 }),
      expect.objectContaining({ type: 'mouseReleased', x: 40, y: 50, button: 'left', buttons: 0, clickCount: 1 }),
    ]);
    const keys = transport.calls.filter((call) => call.method === 'Input.dispatchKeyEvent').map((call) => call.params);
    expect(keys).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'keyDown', key: 'Control', modifiers: 2 }),
      expect.objectContaining({ type: 'keyDown', key: 'a', modifiers: 2, windowsVirtualKeyCode: 65 }),
      expect.objectContaining({ type: 'keyUp', key: 'a', modifiers: 2 }),
      expect.objectContaining({ type: 'keyUp', key: 'Control' }),
    ]));
    expect(transport.calls.some((call) => call.method === 'Input.insertText' && call.params?.text === 'Hello')).toBe(true);
    expect(transport.calls.some((call) => call.method === 'Runtime.evaluate'
      && String(call.params?.expression).includes('__jobhuntQuery.focus('))).toBe(false);
  });

  it('refuses to insert text when the trusted click did not focus the editor', async () => {
    const transport = new ScriptedTransport();
    transport.evalReply = (expression) => {
      if (expression.includes('__jobhuntQuery.hitPoint(')) return { x: 40, y: 50, ok: true, top: null };
      if (expression.includes('__jobhuntQuery.activeMatches(')) return false;
      if (expression.includes('const found =')) return transport.editorText;
      return undefined;
    };
    const page = new CdpPage(transport);
    await expect(page.fill('[data-test="editor"]', 'Hello')).rejects.toThrow(/did not take focus/);
    expect(transport.calls.some((call) => call.method === 'Input.insertText')).toBe(false);
  });

  it('cancels a discard dialog through trusted CDP input instead of an in-page click', async () => {
    const transport = new ScriptedTransport();
    transport.evalReply = (expression) => {
      if (expression.includes('__jobhuntQuery.discardDialogCancelSpec()')) return { pinned: 'pin-1' };
      if (expression.includes('__jobhuntQuery.hitPoint(')) return { x: 70, y: 80, ok: true, top: null };
      if (expression.includes('__jobhuntQuery.release(')) return true;
      return undefined;
    };
    const page = new CdpPage(transport);
    await expect(page.cancelDiscardDialog()).resolves.toBe(true);
    expect(transport.calls.filter((call) => call.method === 'Input.dispatchMouseEvent')).toHaveLength(3);
    expect(transport.calls.some((call) => call.method === 'Runtime.evaluate'
      && String(call.params?.expression).includes('__jobhuntQuery.cancelDiscardDialog()'))).toBe(false);
    expect(transport.calls.some((call) => call.method === 'Runtime.evaluate'
      && String(call.params?.expression).includes('__jobhuntQuery.release("pin-1")'))).toBe(true);
  });

  it('rejects when the editor does not contain the inserted text', async () => {
    const transport = new ScriptedTransport();
    transport.send('Input.insertText', { text: 'ignored' }).catch(() => undefined);
    transport.editorText = 'stale';
    const page = new CdpPage(transport);
    await expect(page.verifyText('[data-test="editor"]', 'Hello')).rejects.toThrow(/editor text/);
  });

  it('exposes structured page diagnostics through the in-page shim', async () => {
    const transport = new ScriptedTransport();
    const dump = { url: 'https://www.linkedin.com/feed/', messageControls: [] };
    transport.evalReply = dump;
    const page = new CdpPage(transport);
    await expect(page.diagnostics()).resolves.toEqual(dump);
    expect(transport.calls.some((call) => call.method === 'Runtime.evaluate'
      && String(call.params?.expression).includes('__jobhuntQuery.diagnostics()'))).toBe(true);
  });

  it('includes the required CDP scale when passing a screenshot clip', async () => {
    const transport = new ScriptedTransport();
    const page = new CdpPage(transport);
    const clip = { x: 1, y: 2, width: 3, height: 4 };
    await expect(page.screenshot({ clip })).resolves.toEqual(Buffer.from('png'));
    expect(transport.calls.find((call) => call.method === 'Page.captureScreenshot')?.params?.clip).toEqual({ ...clip, scale: 1 });
  });

  it('returns only the session cookie needed by checkSession, filtered by URL pathname', async () => {
    const transport = new ScriptedTransport();
    const page = new CdpPage(transport);
    await expect(page.sessionCookie('https://www.linkedin.com/foo/bar')).resolves.toEqual({ name: 'li_at', value: 'session' });
    await expect(page.sessionCookie('https://www.linkedin.com/other')).resolves.toBeUndefined();
  });

  it('asks Chrome only for the cookies that apply to the LinkedIn URL', async () => {
    const transport = new ScriptedTransport();
    await new CdpPage(transport).sessionCookie('https://www.linkedin.com/foo/bar');
    const request = transport.calls.find((call) => call.method.endsWith('getCookies'));
    expect(request).toMatchObject({ method: 'Network.getCookies', params: { urls: ['https://www.linkedin.com/foo/bar'] } });
  });

  it('dispatches a trusted mouse sequence at an actionable point', async () => {
    const transport = new ScriptedTransport();
    transport.evalReply = (expression) => expression.includes('__jobhuntQuery.hitPoint(')
      ? { x: 120, y: 130, ok: true, top: null }
      : undefined;
    const page = new CdpPage(transport);
    await page.click('a[aria-label="Message"]');
    const mouse = transport.calls.filter((call) => call.method === 'Input.dispatchMouseEvent').map((call) => call.params);
    expect(mouse).toEqual([
      expect.objectContaining({ type: 'mouseMoved', x: 120, y: 130, buttons: 0 }),
      expect.objectContaining({ type: 'mousePressed', x: 120, y: 130, button: 'left', buttons: 1, clickCount: 1 }),
      expect.objectContaining({ type: 'mouseReleased', x: 120, y: 130, button: 'left', buttons: 0, clickCount: 1 }),
    ]);
    expect(transport.calls.some((call) => call.method === 'Runtime.evaluate'
      && String(call.params?.expression).includes('__jobhuntQuery.click('))).toBe(false);
  });

  it('refuses a covered control instead of falling back to an in-page click', async () => {
    const transport = new ScriptedTransport();
    transport.evalReply = (expression) => expression.includes('__jobhuntQuery.hitPoint(')
      ? { x: 10, y: 20, ok: false, top: { tag: 'a', href: 'https://www.linkedin.com/premium/products/', text: 'Premium for your Page' } }
      : undefined;
    const page = new CdpPage(transport);
    await expect(page.click('a[aria-label="Message"]', 0, 200)).rejects.toThrow(/covered by/);
    expect(transport.calls.some((call) => call.method === 'Input.dispatchMouseEvent')).toBe(false);
    expect(transport.calls.some((call) => call.method === 'Runtime.evaluate' && String(call.params?.expression).includes('__jobhuntQuery.click('))).toBe(false);
  });

  it('clicks the first unobstructed control with CDP mouse events, skipping a covered match', async () => {
    const transport = new ScriptedTransport();
    transport.evalReply = (expression) => {
      if (expression.includes('__jobhuntQuery.count(')) return 3;
      if (expression.includes('__jobhuntQuery.hitPoint(')) {
        return expression.includes(', 1)')
          ? { x: 450, y: 480, ok: true, top: null }
          : { x: 1456, y: 27, ok: false, top: { tag: 'a', text: 'Premium for your Page' } };
      }
      return undefined;
    };
    const page = new CdpPage(transport);
    await page.clickFirstActionable('a[aria-label="Message"]');
    const released = transport.calls.find((call) => call.method === 'Input.dispatchMouseEvent'
      && call.params?.type === 'mouseReleased');
    expect(released?.params).toMatchObject({ x: 450, y: 480, button: 'left', buttons: 0, clickCount: 1 });
    expect(transport.calls.some((call) => call.method === 'Runtime.evaluate'
      && String(call.params?.expression).includes('__jobhuntQuery.click('))).toBe(false);
  });

  it('waits through a briefly covered control instead of giving up on the first probe', async () => {
    vi.useFakeTimers();
    try {
      const transport = new ScriptedTransport();
      let probes = 0;
      transport.evalReply = (expression) => {
        if (expression.includes('__jobhuntQuery.count(')) return 1;
        if (expression.includes('__jobhuntQuery.hitPoint(')) {
          probes += 1;
          return probes === 1
            ? { x: 1456, y: 27, ok: false, top: { tag: 'iframe' } }
            : { x: 450, y: 480, ok: true, top: null };
        }
        return undefined;
      };
      const page = new CdpPage(transport);
      const pending = page.clickFirstActionable('a[aria-label="Message"]', 1_000);
      const assertion = expect(pending).resolves.toBeUndefined();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(100);
      await assertion;
      expect(probes).toBe(2);
      const released = transport.calls.find((call) => call.method === 'Input.dispatchMouseEvent'
        && call.params?.type === 'mouseReleased');
      expect(released?.params).toMatchObject({ x: 450, y: 480, button: 'left', buttons: 0, clickCount: 1 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails fast when a trusted-click target does not exist, instead of waiting for coverage', async () => {
    vi.useFakeTimers();
    try {
      const transport = new ScriptedTransport();
      transport.evalReply = () => { throw new Error('element not found: "[data-optional]"'); };
      const page = new CdpPage(transport);
      await expect(page.click('[data-optional]', 0, 1_000)).rejects.toThrow(/element not found/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits through a briefly covered single control before dispatching a trusted click', async () => {
    vi.useFakeTimers();
    try {
      const transport = new ScriptedTransport();
      let probes = 0;
      transport.evalReply = (expression) => {
        if (expression.includes('__jobhuntQuery.hitPoint(')) {
          probes += 1;
          return probes === 1
            ? { x: 900, y: 25, ok: false, top: { tag: 'iframe' } }
            : { x: 320, y: 410, ok: true, top: null };
        }
        return undefined;
      };
      const page = new CdpPage(transport);
      const pending = page.click('button[aria-label="Send"]', 0, 1_000);
      const assertion = expect(pending).resolves.toBeUndefined();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(100);
      await assertion;
      expect(probes).toBe(2);
      const released = transport.calls.find((call) => call.method === 'Input.dispatchMouseEvent'
        && call.params?.type === 'mouseReleased');
      expect(released?.params).toMatchObject({ x: 320, y: 410, button: 'left', buttons: 0, clickCount: 1 });
    } finally {
      vi.useRealTimers();
    }
  });
});
