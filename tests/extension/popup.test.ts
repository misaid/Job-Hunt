// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
      <span id="extension-id">—</span>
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
  beforeEach(() => {
    vi.resetModules();
    renderSkeleton();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders a ready snapshot with literal status labels and no secrets', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, status: ready });
    stubChrome(sendMessage);

    await import('../../extension/popup.js');
    await flush();

    expect(sendMessage).toHaveBeenCalledWith({ type: 'jobhunt:status' });
    expect(document.querySelector('#overall')?.textContent).toBe('Ready');
    expect(document.querySelector('#status-detail')?.textContent).toBe('One owned LinkedIn tab');
    expect(document.querySelector('#native-bridge')?.textContent).toBe('Connected');
    expect(document.querySelector('#owned-tab')?.textContent).toBe('Open · 100');
    expect(document.querySelector('#debugger')?.textContent).toBe('Attached');
    expect(document.querySelector('#tab-group')?.textContent).toBe('jobhunt');
    expect(document.querySelector('#last-error')?.textContent).toBe('None');
    expect(document.querySelector('#extension-id')?.textContent).toBe(ready.extensionId);
    expect(document.querySelector('#version')?.textContent).toBe('v1.0.0');
    expect(document.body.textContent).not.toMatch(/token|bearer|allowedHosts/i);
  });

  it('renders a reconnecting bridge and the exact last error', async () => {
    const status = { ...ready, nativeBridge: 'reconnecting', lastError: 'Native host disconnected; retrying…' };
    stubChrome(vi.fn().mockResolvedValue({ ok: true, status }));

    await import('../../extension/popup.js');
    await flush();

    expect(document.querySelector('#overall')?.textContent).toBe('Reconnecting…');
    expect(document.querySelector('#native-bridge')?.textContent).toBe('Reconnecting…');
    expect(document.querySelector('#last-error')?.textContent).toBe('Native host disconnected; retrying…');
    expect(document.querySelector('#overall')?.getAttribute('data-state')).toBe('warn');
  });

  it('renders an unavailable state when the background cannot answer', async () => {
    stubChrome(vi.fn().mockRejectedValue(new Error('no receiver')));

    await import('../../extension/popup.js');
    await flush();

    expect(document.querySelector('#overall')?.textContent).toBe('Unavailable');
    expect(document.querySelector('#last-error')?.textContent).toBe('Could not read extension status.');
    expect(document.querySelector('#overall')?.getAttribute('data-state')).toBe('error');
  });

  it('declares the branded popup and icons in the manifest', () => {
    const manifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
    expect(manifest.name).toContain('J*b Hunt');
    expect(manifest.action.default_popup).toBe('popup.html');
    expect(manifest.action.default_icon['48']).toBe('icons/icon-48.png');
    expect(manifest.icons['128']).toBe('icons/icon-128.png');
  });

  it('leaves enough room for the full 32-character extension ID', () => {
    const css = readFileSync('extension/popup.css', 'utf8');
    const match = /#extension-id\s*\{[^}]*max-width:\s*(\d+)px/s.exec(css);
    expect(match).not.toBeNull();
    expect(Number(match![1])).toBeGreaterThanOrEqual(210);
  });
});
