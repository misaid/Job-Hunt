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

/** How often to re-probe a control covered by a transient overlay, like Playwright's actionability wait. */
const CLICK_POLL_MS = 100;

/**
 * Extra time an in-page promise gets beyond its own duration before the CDP call gives up. Timer-driven
 * waits run late in a throttled tab, so a tight margin turns slowness into a false failure.
 */
const EVAL_SLACK_MS = 3_000;

/** Only actionability failures are worth waiting out; a missing or broken selector must fail fast. */
const isCoverageError = (message: string): boolean => /is covered by|outside viewport/.test(message);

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
    }, timeoutMs) as EvaluateResult<T>;
    if (out.exceptionDetails) {
      throw new Error(out.exceptionDetails.exception?.description ?? out.exceptionDetails.text ?? 'Runtime.evaluate failed');
    }
    // A shim result of null is meaningful (for example "no discard dialog"). Do not collapse it
    // into undefined with ??, or the caller will treat it as a missing reply and click anyway.
    if (out.result !== undefined && Object.prototype.hasOwnProperty.call(out.result, 'value')) {
      return out.result.value as T;
    }
    if (Object.prototype.hasOwnProperty.call(out, 'value')) return out.value as T;
    return undefined as T;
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
   * The owned tab lives in the background, where Chrome reports it hidden: timers are throttled, animation
   * frames never fire, and Input.dispatchMouseEvent is dropped, so a click on Send silently does nothing.
   * Focus emulation makes the page behave as visible and focused without raising the tab or taking focus.
   * It is best effort; the session carries on without it.
   */
  async keepVisible(): Promise<void> {
    await this.transport.send(
      'Emulation.setFocusEmulationEnabled', { enabled: true }, Math.min(this.timeoutMs, 5_000),
    ).catch(() => undefined);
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

  /** Cancel LinkedIn's DOM confirm dialog for an unsent draft with trusted input; Cancel keeps the text. */
  async cancelDiscardDialog(): Promise<boolean> {
    const spec = await this.eval<{ pinned: string } | null>(
      'window.__jobhuntQuery.discardDialogCancelSpec()',
    );
    if (spec === null || spec === undefined || typeof spec.pinned !== 'string') return false;
    try {
      await this.clickVerifiedNode(spec, 0, Math.min(this.timeoutMs, 5_000));
      return true;
    } finally {
      await this.release(spec.pinned, Math.min(this.timeoutMs, 5_000)).catch(() => undefined);
    }
  }

  async goto(url: string): Promise<void> {
    await this.cancelBlockingDialog();
    await this.transport.send('Page.enable', {}, this.timeoutMs);
    await this.transport.send('Runtime.enable', {}, this.timeoutMs);
    await this.keepVisible();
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
    return this.eval<void>(`window.__jobhuntRenderSettle(${ms})`, ms + EVAL_SLACK_MS);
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

  /** The element's rectangle in document coordinates, which is what a CDP screenshot clip expects. */
  rect(spec: unknown, index = 0): Promise<ScreenshotClip & { x: number; y: number }> {
    return this.eval(`window.__jobhuntQuery.rect(${JSON.stringify(encodeSelectorSpec(spec))}, ${index})`);
  }

  scrollTop(spec: unknown, value?: number): Promise<number> {
    const arg = value === undefined ? '' : `, ${value}`;
    return this.eval<number>(`window.__jobhuntQuery.scrollTop(${JSON.stringify(encodeSelectorSpec(spec))}${arg})`);
  }

  scrollIntoView(spec: unknown, index = 0): Promise<void> {
    return this.eval<void>(`window.__jobhuntQuery.scrollIntoView(${JSON.stringify(encodeSelectorSpec(spec))}, ${index})`);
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
    })`, timeoutMs + EVAL_SLACK_MS);
  }

  waitForSelector(spec: unknown, timeoutMs = 10_000): Promise<boolean> {
    return this.wait(`window.__jobhuntQuery.count(${JSON.stringify(encodeSelectorSpec(spec))}) > 0`, timeoutMs);
  }

  private async trustedClickPoint(
    spec: unknown,
    index: number,
    timeoutMs: number,
  ): Promise<{ x: number; y: number }> {
    const encoded = encodeSelectorSpec(spec);
    const hit = await this.eval<{ x: number; y: number; ok: boolean; top?: unknown; reason?: string }>(
      `window.__jobhuntQuery.hitPoint(${JSON.stringify(encoded)}, ${index})`, timeoutMs,
    );
    if (!hit?.ok) {
      const reason = hit?.reason === undefined || hit.reason === '' ? 'no uncovered point' : hit.reason;
      throw new Error(`${JSON.stringify(encoded)} is covered by ${JSON.stringify(hit?.top ?? null)}: ${reason}`);
    }
    return { x: hit.x, y: hit.y };
  }

  /** Keep probing a single control until an uncovered point appears or the caller's deadline expires. */
  private async waitForClickPoint(
    spec: unknown,
    index: number,
    timeoutMs: number,
  ): Promise<{ x: number; y: number }> {
    const deadline = Date.now() + timeoutMs;
    let lastError = 'no actionable point';
    for (;;) {
      try {
        return await this.trustedClickPoint(spec, index, Math.max(1, deadline - Date.now()));
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        if (!isCoverageError(lastError)) throw err;
      }
      const left = deadline - Date.now();
      if (left <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(CLICK_POLL_MS, left)));
    }
    throw new Error(lastError);
  }

  /** Activate a control with browser-generated mouse input, never with an in-page click(). */
  async click(spec: unknown, index = 0, timeoutMs = this.timeoutMs): Promise<void> {
    const hit = await this.waitForClickPoint(spec, index, timeoutMs);
    await this.dispatchClick(hit.x, hit.y, timeoutMs);
  }

  /**
   * Click the first matching control with an uncovered point. LinkedIn's sticky Premium banner
   * covers the first "Message" link on a profile, so coordinate-based input must skip a covered
   * match instead of sending the browser to the upsell page.
   */
  async clickFirstActionable(spec: unknown, timeoutMs = this.timeoutMs): Promise<void> {
    const encoded = encodeSelectorSpec(spec);
    const deadline = Date.now() + timeoutMs;
    let lastError = 'no matching element';
    for (;;) {
      const budget = Math.max(1, deadline - Date.now());
      const count = await this.count(spec, budget).catch((err: unknown) => {
        lastError = err instanceof Error ? err.message : String(err);
        return 0;
      });
      for (let index = 0; index < count; index += 1) {
        try {
          const remaining = Math.max(1, deadline - Date.now());
          const hit = await this.trustedClickPoint(spec, index, remaining);
          await this.dispatchClick(hit.x, hit.y, Math.max(1, deadline - Date.now()));
          return;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          if (!isCoverageError(lastError)) throw err;
        }
      }
      const left = deadline - Date.now();
      if (left <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(CLICK_POLL_MS, left)));
    }
    throw new Error(`no actionable element for ${JSON.stringify(encoded)}: ${lastError}`);
  }

  /** Verify a pinned control is actionable, then activate it with trusted CDP mouse input. */
  async clickVerifiedNode(spec: unknown, index = 0, timeoutMs = this.timeoutMs): Promise<void> {
    const hit = await this.waitForClickPoint(spec, index, timeoutMs);
    await this.dispatchClick(hit.x, hit.y, timeoutMs);
  }

  private async dispatchClick(x: number, y: number, timeoutMs: number): Promise<void> {
    await this.transport.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x, y, button: 'none', buttons: 0, pointerType: 'mouse',
    }, timeoutMs);
    await this.transport.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse',
    }, timeoutMs);
    await this.transport.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse',
    }, timeoutMs);
  }

  /**
   * Trusted CDP click + Ctrl+A selects only this editor's contents, then Input.insertText replaces
   * them. Focus is verified by reading activeElement; no in-page focus or selection is performed.
   */
  async fill(spec: unknown, text: string): Promise<void> {
    const encoded = encodeSelectorSpec(spec);
    await this.click(spec, 0, this.timeoutMs);
    const focused = await this.eval<boolean>(
      `window.__jobhuntQuery.activeMatches(${JSON.stringify(encoded)}, 0)`, this.timeoutMs,
    );
    if (!focused) throw new Error(`editor did not take focus: ${JSON.stringify(encoded)}`);
    const control = {
      key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17, modifiers: 2,
    };
    const selectAll = {
      key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 2,
    };
    await this.transport.send('Input.dispatchKeyEvent', { type: 'keyDown', ...control }, this.timeoutMs);
    await this.transport.send('Input.dispatchKeyEvent', { type: 'keyDown', ...selectAll }, this.timeoutMs);
    await this.transport.send('Input.dispatchKeyEvent', { type: 'keyUp', ...selectAll }, this.timeoutMs);
    await this.transport.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17,
    }, this.timeoutMs);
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
      ...(options.clip !== undefined ? { clip: { ...options.clip, scale: 1 } } : {}),
    }, this.timeoutMs) as { data?: string };
    const buffer = Buffer.from(out.data ?? '', 'base64');
    if (options.path !== undefined) {
      fs.mkdirSync(path.dirname(options.path), { recursive: true, mode: 0o700 });
      fs.writeFileSync(options.path, buffer);
    }
    return buffer;
  }

  /**
   * The LinkedIn session cookie, if one applies to `url`. Chrome filters to the cookies that apply to
   * the URL before they cross the bridge (unrelated sites' cookies are never requested), and only the
   * li_at name and value are kept from what comes back.
   */
  async sessionCookie(url: string): Promise<{ name: string; value: string } | undefined> {
    const out = await this.transport.send('Network.getCookies', { urls: [url] }, this.timeoutMs) as {
      cookies?: Array<{ name: string; value: string; domain: string; path: string }>;
    };
    const parsed = new URL(url);
    return (out.cookies ?? []).filter((cookie) => {
      if (cookie.name !== 'li_at') return false;
      const domain = cookie.domain.replace(/^\./, '');
      const matches = parsed.hostname === domain || parsed.hostname.endsWith(`.${domain}`);
      const pathMatches = cookie.path === '/'
        || parsed.pathname === cookie.path
        || parsed.pathname.startsWith(cookie.path.endsWith('/') ? cookie.path : `${cookie.path}/`);
      return matches && pathMatches;
    }).map(({ name, value }) => ({ name, value }))[0];
  }
}
