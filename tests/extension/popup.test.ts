// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type PopupModule = typeof import('../../extension/popup.js');

function renderSkeleton(): void {
  document.body.innerHTML = `
    <main>
      <span id="overall">Checking…</span>
      <span id="status-detail"></span>
      <span id="native-bridge">—</span>
      <span id="owned-tab">—</span>
      <span id="debugger">—</span>
      <span id="tab-group">—</span>
      <span id="last-error">—</span>
      <span id="last-updated">—</span>
      <span id="version">—</span>
    </main>
  `;
}

function stubChrome(sendMessage: (message: unknown) => Promise<unknown>): void {
  vi.stubGlobal('chrome', { runtime: { sendMessage } });
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const ready = {
  nativeBridge: 'connected',
  ownedTab: 'open',
  ownedTabId: 100,
  debugger: 'attached',
  tabGroup: 'jobhunt',
  lastError: null,
  extensionId: 'ponkpcmonngadhomogdfhmggohoegimg',
  version: '1.0.0',
};

describe('extension popup', () => {
  let popup: PopupModule | undefined;

  beforeEach(() => {
    vi.resetModules();
    renderSkeleton();
  });

  afterEach(async () => {
    popup?.stopPolling();
    popup = undefined;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('renders a ready snapshot with literal status labels and no secrets', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, status: ready });
    stubChrome(sendMessage);

    popup = await import('../../extension/popup.js');
    await flush();

    expect(sendMessage).toHaveBeenCalledWith({ type: 'jobhunt:status' });
    expect(document.querySelector('#overall')?.textContent).toBe('Ready');
    expect(document.querySelector('#status-detail')?.textContent).toBe('One owned LinkedIn tab');
    expect(document.querySelector('#native-bridge')?.textContent).toBe('Connected');
    expect(document.querySelector('#owned-tab')?.textContent).toBe('Open · 100');
    expect(document.querySelector('#debugger')?.textContent).toBe('Attached');
    expect(document.querySelector('#tab-group')?.textContent).toBe('jobhunt');
    expect(document.querySelector('#last-error')?.textContent).toBe('None');
    expect(document.querySelector('#last-updated')?.textContent).toBe('Updated just now');
    expect(document.querySelector('#version')?.textContent).toBe('v1.0.0');
    expect(document.querySelector('#extension-id')).toBeNull();
    expect(document.body.textContent).not.toContain(ready.extensionId);
    expect(document.body.textContent).not.toMatch(/token|bearer|allowedHosts/i);
  });

  it('reports ready while idle before the first CDP reply when the owned tab is attached', async () => {
    const idle = { ...ready, nativeBridge: 'connecting' };
    stubChrome(vi.fn().mockResolvedValue({ ok: true, status: idle }));

    popup = await import('../../extension/popup.js');
    await flush();

    expect(document.querySelector('#overall')?.textContent).toBe('Ready');
    expect(document.querySelector('#native-bridge')?.textContent).toBe('Connecting…');
  });

  it('renders a reconnecting bridge and the exact last error', async () => {
    const status = { ...ready, nativeBridge: 'reconnecting', lastError: 'Native host disconnected; retrying…' };
    stubChrome(vi.fn().mockResolvedValue({ ok: true, status }));

    popup = await import('../../extension/popup.js');
    await flush();

    expect(document.querySelector('#overall')?.textContent).toBe('Reconnecting…');
    expect(document.querySelector('#native-bridge')?.textContent).toBe('Reconnecting…');
    expect(document.querySelector('#last-error')?.textContent).toBe('Native host disconnected; retrying…');
    expect(document.querySelector('#overall')?.getAttribute('data-state')).toBe('warn');
  });

  it('recovers from a transient background failure by polling', async () => {
    vi.useFakeTimers();
    const sendMessage = vi.fn()
      .mockRejectedValueOnce(new Error('no receiver'))
      .mockResolvedValue({ ok: true, status: ready });
    stubChrome(sendMessage);

    popup = await import('../../extension/popup.js');
    await vi.advanceTimersByTimeAsync(0);

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#overall')?.textContent).toBe('Retrying…');
    expect(document.querySelector('#status-detail')?.textContent).toBe('Background did not answer; checking again in 2s');
    expect(document.querySelector('#last-error')?.textContent).toBe('Could not read extension status.');
    expect(document.querySelector('#last-updated')?.textContent).toBe('Last check failed');
    expect(document.querySelector('#overall')?.getAttribute('data-state')).toBe('warn');

    await vi.advanceTimersByTimeAsync(2_000);

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(document.querySelector('#overall')?.textContent).toBe('Ready');
    expect(document.querySelector('#last-updated')?.textContent).toBe('Updated just now');
    expect(document.querySelector('#overall')?.getAttribute('data-state')).toBe('ok');
  });

  it('stops polling and asks for a reopen when the popup context is stale', async () => {
    vi.useFakeTimers();
    const sendMessage = vi.fn().mockRejectedValue(new Error('Extension context invalidated.'));
    stubChrome(sendMessage);

    popup = await import('../../extension/popup.js');
    await vi.advanceTimersByTimeAsync(0);

    expect(document.querySelector('#overall')?.textContent).toBe('Reload popup');
    expect(document.querySelector('#status-detail')?.textContent).toBe('Close and reopen this popup after reloading the extension');
    expect(document.querySelector('#last-error')?.textContent).toBe('Extension context invalidated.');
    expect(document.querySelector('#overall')?.getAttribute('data-state')).toBe('error');

    await vi.advanceTimersByTimeAsync(6_000);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('does not stack polls while a status request is still in flight', async () => {
    vi.useFakeTimers();
    let resolveFirst: (value: unknown) => void = () => undefined;
    const sendMessage = vi.fn(() => new Promise((resolve) => { resolveFirst = resolve; }));
    stubChrome(sendMessage);

    popup = await import('../../extension/popup.js');
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(6_000);

    expect(sendMessage).toHaveBeenCalledTimes(1);

    resolveFirst({ ok: true, status: ready });
    await vi.advanceTimersByTimeAsync(0);

    expect(document.querySelector('#overall')?.textContent).toBe('Ready');
  });

  it('refreshes immediately when the popup becomes visible again', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, status: ready });
    stubChrome(sendMessage);

    popup = await import('../../extension/popup.js');
    await flush();
    expect(sendMessage).toHaveBeenCalledTimes(1);

    document.dispatchEvent(new Event('visibilitychange'));
    await flush();

    expect(sendMessage).toHaveBeenCalledTimes(2);
    if (descriptor !== undefined) Object.defineProperty(document, 'visibilityState', descriptor);
  });

  it('declares the branded read-only popup and icons', () => {
    const manifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
    const html = readFileSync('extension/popup.html', 'utf8');
    expect(manifest.name).toContain('J*b Hunt');
    expect(manifest.action.default_popup).toBe('popup.html');
    expect(manifest.action.default_icon['48']).toBe('icons/icon-48.png');
    expect(manifest.icons['128']).toBe('icons/icon-128.png');
    expect(html).toContain('id="last-updated"');
    expect(html).not.toMatch(/<button|<input|<a\s/i);
  });
});
