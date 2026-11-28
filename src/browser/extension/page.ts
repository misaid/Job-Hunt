import fs from 'node:fs';
import path from 'node:path';
import { QUERY_SHIM_SOURCE } from './query-shim.js';
import type { CdpEvent, CdpTransport } from './transport.js';

export interface ScreenshotClip {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScreenshotOptions {
  path?: string;
  fullPage?: boolean;
  clip?: ScreenshotClip;
}

interface EvaluateResult<T> {
  result?: { value?: T };
  exceptionDetails?: { text?: string; exception?: { description?: string } };
  value?: T;
}

export interface ResolvedElement {
  text: string;
  value: string;
  src: string;
  href: string;
  html: string;
}

/** Make a selector spec safe to send through JSON to the in-page shim. */
export function encodeSelectorSpec(spec: unknown): unknown {
  if (spec instanceof RegExp) return { regex: spec.source, flags: spec.flags };
  if (Array.isArray(spec)) return spec.map(encodeSelectorSpec);
  if (spec !== null && typeof spec === 'object') {
    const encoded: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(spec)) encoded[key] = encodeSelectorSpec(value);
    return encoded;
  }
  return spec;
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

  async resolve(spec: unknown, timeoutMs = this.timeoutMs): Promise<ResolvedElement[]> {
    return this.eval<ResolvedElement[]>(`window.__jobhuntQuery.resolve(${JSON.stringify(encodeSelectorSpec(spec))})`, timeoutMs);
  }

  private onceEvent(method: string, match: (params: unknown) => boolean, timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let off = (): void => undefined;
      const timer = setTimeout(() => {
        off();
        reject(new Error(`Timed out waiting for ${method}`));
      }, timeoutMs);
      off = this.transport.onEvent((msg: CdpEvent) => {
        if (msg.method !== method || !match(msg.params)) return;
        clearTimeout(timer);
        off();
        resolve();
      });
    });
  }

  /**
   * Cancel a blocking JavaScript dialog (for example LinkedIn's unsent-draft beforeunload prompt).
   * Accepting would discard the draft, so always dismiss. No dialog is a normal error and is ignored.
   */
  private async cancelBlockingDialog(): Promise<void> {
    await this.transport.send(
      'Page.handleJavaScriptDialog', { accept: false }, Math.min(this.timeoutMs, 5_000),
    ).catch(() => undefined);
  }

  /** Cancel LinkedIn's DOM confirm dialog for an unsent draft; Cancel keeps the text. */
  async cancelDiscardDialog(): Promise<boolean> {
    return this.eval<boolean>('window.__jobhuntQuery.cancelDiscardDialog()');
  }

  async goto(url: string): Promise<void> {
    await this.cancelBlockingDialog();
    await this.transport.send('Page.enable', {}, this.timeoutMs);
    await this.transport.send('Runtime.enable', {}, this.timeoutMs);
    // Pre-navigation checks need the shim on the current document. A second install after
    // navigation covers the new document when the tab really has to move.
    await this.install();
    const cancelled = await this.cancelDiscardDialog().catch(() => false);
    const currentUrl = await this.url().catch(() => '');
    if (currentUrl === url) {
      await this.wait('document.readyState !== "loading"', 30_000);
      await this.settle();
      return;
    }

    const watchEvents = this.transport.supportsEvents !== false;
    const navigated = watchEvents
      ? this.onceEvent(
        'Page.frameNavigated',
        (params) => (params as { frame?: { parentId?: string } } | undefined)?.frame?.parentId === undefined,
        30_000,
      )
      : undefined;
    const loaded = watchEvents ? this.onceEvent('Page.loadEventFired', () => true, 30_000) : undefined;
    // Either watcher can time out before the other is awaited (or while install() throws).
    // Mark both as handled immediately so a navigation failure cannot crash the server process.
    navigated?.catch(() => undefined);
    loaded?.catch(() => undefined);
    // LinkedIn raises beforeunload when an unsent draft is open. The dialog can appear after
    // Page.navigate returns, so cancel it as it opens instead of accepting and losing the draft.
    const offDialog = watchEvents ? this.transport.onEvent((msg) => {
      if (msg.method !== 'Page.javascriptDialogOpening') return;
      void this.transport.send('Page.handleJavaScriptDialog', { accept: false }, 5_000).catch(() => undefined);
    }) : undefined;
    try {
      await this.transport.send('Page.navigate', { url }, 30_000);
      if (navigated !== undefined && loaded !== undefined) {
        // Install into the committed document; the outgoing document is gone by now.
        await navigated;
        await this.install();
        await loaded;
      }
      await this.install();
      await this.wait('document.readyState !== "loading"', 30_000);
      await this.settle();
    } finally {
      offDialog?.();
    }
  }

  /** Give LinkedIn's SPA a bounded moment to paint after DOM-ready, matching headless navigate(). */
  settle(ms = 2_000): Promise<void> {
    return this.eval<void>(`window.__jobhuntRenderSettle(${ms})`, ms + 1_000);
  }

  html(): Promise<string> { return this.eval<string>('window.__jobhuntQuery.html()'); }
  /** Serialize one resolved node (including its shadow tree) rather than the whole document. */
  htmlOf(spec: unknown, timeoutMs = this.timeoutMs): Promise<string> {
    return this.eval<string>(`window.__jobhuntQuery.html(${JSON.stringify(encodeSelectorSpec(spec))})`, timeoutMs);
  }
  content(): Promise<string> { return this.html(); }
  /** Compact, structured page state written beside every artifact for fast triage. */
  diagnostics(): Promise<unknown> { return this.eval<unknown>('window.__jobhuntQuery.diagnostics()'); }
  url(): Promise<string> { return this.eval<string>('window.__jobhuntQuery.url()'); }
  title(): Promise<string> { return this.eval<string>('window.__jobhuntQuery.title()'); }

  count(spec: unknown, timeoutMs = this.timeoutMs): Promise<number> {
    return this.eval<number>(`window.__jobhuntQuery.count(${JSON.stringify(encodeSelectorSpec(spec))})`, timeoutMs);
  }

  /** Keep a stable handle on one node so later scoped reads cannot drift to a sibling. */
  pin(spec: unknown, index = 0, timeoutMs = this.timeoutMs): Promise<string> {
    return this.eval<string>(`window.__jobhuntQuery.pin(${JSON.stringify(encodeSelectorSpec(spec))}, ${index})`, timeoutMs);
  }

  release(token: string, timeoutMs = this.timeoutMs): Promise<void> {
    return this.eval<void>(`window.__jobhuntQuery.release(${JSON.stringify(token)})`, timeoutMs);
  }

  async text(spec: unknown, timeoutMs = this.timeoutMs): Promise<string[]> {
    return (await this.resolve(spec, timeoutMs)).map((element) => element.text);
  }

  point(spec: unknown, index = 0, timeoutMs = this.timeoutMs): Promise<{ x: number; y: number }> {
    return this.eval(`window.__jobhuntQuery.point(${JSON.stringify(encodeSelectorSpec(spec))}, ${index})`, timeoutMs);
  }

  rect(spec: unknown, index = 0): Promise<ScreenshotClip & { x: number; y: number }> {
    return this.eval(`window.__jobhuntQuery.rect(${JSON.stringify(encodeSelectorSpec(spec))}, ${index})`);
  }

  scrollTop(spec: unknown, value?: number): Promise<number> {
    const arg = value === undefined ? '' : `, ${value}`;
    return this.eval<number>(`window.__jobhuntQuery.scrollTop(${JSON.stringify(encodeSelectorSpec(spec))}${arg})`);
  }

  scrollIntoView(spec: unknown): Promise<void> {
    return this.eval<void>(`window.__jobhuntQuery.scrollIntoView(${JSON.stringify(encodeSelectorSpec(spec))})`);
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
    return this.wait(`window.__jobhuntQuery.count(${JSON.stringify(encodeSelectorSpec(spec))}) > 0`, timeoutMs);
  }

  async click(spec: unknown, index = 0, timeoutMs = this.timeoutMs): Promise<void> {
    const encoded = encodeSelectorSpec(spec);
    const hit = await this.eval<{ x: number; y: number; ok: boolean; top: unknown }>(
      `window.__jobhuntQuery.hitTest(${JSON.stringify(encoded)}, ${index})`, timeoutMs,
    );
    // LinkedIn's sticky upsell banners can cover a real control at its centre. A raw
    // coordinate click would go to the banner, so click the verified node itself instead.
    if (!hit.ok) {
      await this.eval<void>(`window.__jobhuntQuery.click(${JSON.stringify(encoded)}, ${index})`, timeoutMs);
      return;
    }
    await this.dispatchClick(hit.x, hit.y, timeoutMs);
  }

  /**
   * Click the first matching control that is actually on top at its own centre. LinkedIn's sticky
   * Premium banner permanently covers the first "Message" link on a profile, which sends the browser
   * to the upsell page when clicked. Input.dispatchMouseEvent at a later match also fails to trigger
   * LinkedIn's messaging interop in regular Chrome, while the node's own click() works, so this
   * verifies actionability by hit test but activates the node directly.
   */
  async clickFirstActionable(spec: unknown, timeoutMs = this.timeoutMs): Promise<void> {
    const encoded = encodeSelectorSpec(spec);
    const count = await this.count(spec, timeoutMs);
    let lastError = 'no matching element';
    for (let index = 0; index < count; index += 1) {
      try {
        const hit = await this.eval<{ x: number; y: number; ok: boolean; top: unknown }>(
          `window.__jobhuntQuery.hitTest(${JSON.stringify(encoded)}, ${index})`, timeoutMs,
        );
        if (!hit.ok) {
          lastError = `match ${index} is covered by another element`;
          continue;
        }
        await this.eval<void>(`window.__jobhuntQuery.click(${JSON.stringify(encoded)}, ${index})`, timeoutMs);
        return;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
    throw new Error(`no actionable element for ${JSON.stringify(encoded)}: ${lastError}`);
  }

  /**
   * Verify a pinned control resolves, then activate the node directly. LinkedIn's React buttons do
   * not reliably receive CDP mouse events in regular Chrome, and a confirmation overlay may cover
   * them even after Cancel, so an obstructed hit test is not a reason to skip activation.
   */
  async clickVerifiedNode(spec: unknown, index = 0, timeoutMs = this.timeoutMs): Promise<void> {
    const encoded = encodeSelectorSpec(spec);
    await this.eval<{ ok: boolean; top: unknown }>(
      `window.__jobhuntQuery.hitTest(${JSON.stringify(encoded)}, ${index})`, timeoutMs,
    );
    await this.eval<void>(`window.__jobhuntQuery.click(${JSON.stringify(encoded)}, ${index})`, timeoutMs);
  }

  private async dispatchClick(x: number, y: number, timeoutMs: number): Promise<void> {
    await this.transport.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1,
    }, timeoutMs);
    await this.transport.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1,
    }, timeoutMs);
  }

  /**
   * Replaces the field's contents without a document-level Ctrl+A. LinkedIn's contenteditable does not
   * reliably take focus from CDP mouse events in regular Chrome, which leaves the whole page selected
   * and sends the text nowhere. Focus the node in-page and select only its contents before inserting.
   */
  async fill(spec: unknown, text: string): Promise<void> {
    await this.eval<void>(`window.__jobhuntQuery.focus(${JSON.stringify(encodeSelectorSpec(spec))}, 0)`, this.timeoutMs);
    await this.transport.send('Input.insertText', { text }, this.timeoutMs);
    await this.verifyText(spec, text);
  }

  async verifyText(spec: unknown, expected: string): Promise<void> {
    const expression = `(() => {
      const found = window.__jobhuntQuery.resolve(${JSON.stringify(encodeSelectorSpec(spec))}, { visibleOnly: false })[0];
      if (!found) return '';
      return String(found.value || found.text || '');
    })()`;
    const actual = await this.eval<string>(expression);
    if (actual.trim() !== expected.trim()) {
      throw new Error(`editor text mismatch: expected "${expected}" but found "${actual}"`);
    }
  }

  async type(spec: unknown, text: string): Promise<void> {
    await this.fill(spec, text);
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
      format: 'png',
      captureBeyondViewport: options.clip === undefined && options.fullPage !== false,
      ...(options.clip !== undefined ? { clip: options.clip } : {}),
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
    const parsed = new URL(url);
    return (out.cookies ?? []).filter((cookie) => {
      const domain = cookie.domain.replace(/^\./, '');
      const matches = parsed.hostname === domain || parsed.hostname.endsWith(`.${domain}`);
      const pathMatches = cookie.path === '/'
        || parsed.pathname === cookie.path
        || parsed.pathname.startsWith(cookie.path.endsWith('/') ? cookie.path : `${cookie.path}/`);
      return matches && pathMatches;
    }).map(({ name, value }) => ({ name, value }));
  }
}
