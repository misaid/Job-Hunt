import fs from 'node:fs';
import path from 'node:path';
import { QUERY_SHIM_SOURCE } from './query-shim.js';
import type { CdpTransport } from './transport.js';

export interface ScreenshotOptions {
  path?: string;
  fullPage?: boolean;
}

interface EvaluateResult<T> {
  result?: { value?: T };
  exceptionDetails?: { text?: string; exception?: { description?: string } };
  value?: T;
}

/** The page-facing half of the bridge: CDP commands plus the in-page query shim. */
export class CdpPage {
  constructor(
    private readonly transport: CdpTransport,
    private readonly timeoutMs = 10_000,
  ) {}

  async eval<T>(expression: string, timeoutMs = this.timeoutMs): Promise<T> {
    const out = await this.transport.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    }, timeoutMs) as EvaluateResult<T>;
    if (out.exceptionDetails) {
      throw new Error(out.exceptionDetails.exception?.description ?? out.exceptionDetails.text ?? 'Runtime.evaluate failed');
    }
    return (out.result?.value ?? out.value) as T;
  }

  async install(): Promise<void> {
    await this.transport.send('Runtime.evaluate', { expression: QUERY_SHIM_SOURCE }, this.timeoutMs);
  }

  async goto(url: string): Promise<void> {
    await this.transport.send('Page.navigate', { url }, 30_000);
    await this.install();
    await this.wait('document.readyState !== "loading"', 30_000);
  }

  html(): Promise<string> { return this.eval<string>('window.__jobhuntQuery.html()'); }
  content(): Promise<string> { return this.html(); }
  url(): Promise<string> { return this.eval<string>('window.__jobhuntQuery.url()'); }
  title(): Promise<string> { return this.eval<string>('window.__jobhuntQuery.title()'); }

  count(spec: unknown): Promise<number> {
    return this.eval<number>(`window.__jobhuntQuery.count(${JSON.stringify(spec)})`);
  }

  text(spec: unknown): Promise<string[]> {
    return this.eval<string[]>(`window.__jobhuntQuery.resolve(${JSON.stringify(spec)}).map(x => x.text)`);
  }

  point(spec: unknown, index = 0): Promise<{ x: number; y: number }> {
    return this.eval(`window.__jobhuntQuery.point(${JSON.stringify(spec)}, ${index})`);
  }

  scrollTop(spec: unknown, value?: number): Promise<number> {
    const arg = value === undefined ? '' : `, ${value}`;
    return this.eval<number>(`window.__jobhuntQuery.scrollTop(${JSON.stringify(spec)}${arg})`);
  }

  wait(expression: string, timeoutMs: number): Promise<boolean> {
    return this.eval<boolean>(`new Promise(resolve => {
      const start = Date.now();
      const tick = () => {
        if (${expression}) return resolve(true);
        if (Date.now() - start > ${timeoutMs}) return resolve(false);
        setTimeout(tick, 100);
      };
      tick();
    })`, timeoutMs + 1_000);
  }

  waitForSelector(spec: unknown, timeoutMs = 10_000): Promise<boolean> {
    return this.wait(`window.__jobhuntQuery.count(${JSON.stringify(spec)}) > 0`, timeoutMs);
  }

  async click(spec: unknown, index = 0): Promise<void> {
    const { x, y } = await this.point(spec, index);
    await this.transport.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x, y, button: 'left', clickCount: 1,
    }, this.timeoutMs);
    await this.transport.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x, y, button: 'left', clickCount: 1,
    }, this.timeoutMs);
  }

  async type(spec: unknown, text: string): Promise<void> {
    await this.click(spec);
    await this.transport.send('Input.insertText', { text }, this.timeoutMs);
  }

  async press(key: string): Promise<void> {
    const windowsVirtualKeyCode = key === 'Escape' ? 27 : 0;
    await this.transport.send('Input.dispatchKeyEvent', {
      type: 'keyDown', key, code: key, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode,
    }, this.timeoutMs);
    await this.transport.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key, code: key,
    }, this.timeoutMs);
  }

  async screenshot(options: ScreenshotOptions = {}): Promise<Buffer> {
    const out = await this.transport.send('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: options.fullPage !== false,
    }, this.timeoutMs) as { data?: string };
    const buffer = Buffer.from(out.data ?? '', 'base64');
    if (options.path !== undefined) {
      fs.mkdirSync(path.dirname(options.path), { recursive: true, mode: 0o700 });
      fs.writeFileSync(options.path, buffer);
    }
    return buffer;
  }

  async cookies(url: string): Promise<Array<{ name: string; value: string }>> {
    const out = await this.transport.send('Storage.getCookies', {}, this.timeoutMs) as {
      cookies?: Array<{ name: string; value: string; domain: string; path: string }>;
    };
    const hostname = new URL(url).hostname;
    return (out.cookies ?? []).filter((cookie) => {
      const domain = cookie.domain.replace(/^\./, '');
      const matches = hostname === domain || hostname.endsWith(`.${domain}`);
      return matches && (cookie.path === '/' || hostname.startsWith(cookie.path));
    });
  }
}
