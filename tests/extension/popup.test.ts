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
      <span id="needs-attention">—</span>
      <span id="replies-waiting">—</span>
      <span id="browser-queue">—</span>
      <div class="ring" data-ring="applied" data-goal="idle"><circle class="ring-arc" style="stroke-dasharray: 106.81415022205297; stroke-dashoffset: 106.81415022205297"></circle><span class="ring-value">— / —</span><span class="ring-check"></span><span class="ring-note"></span></div>
      <div class="ring" data-ring="invites" data-goal="idle"><circle class="ring-arc" style="stroke-dasharray: 106.81415022205297; stroke-dashoffset: 106.81415022205297"></circle><span class="ring-value">— / —</span><span class="ring-check"></span><span class="ring-note"></span></div>
      <div class="ring" data-ring="messages" data-goal="idle"><circle class="ring-arc" style="stroke-dasharray: 106.81415022205297; stroke-dashoffset: 106.81415022205297"></circle><span class="ring-value">— / —</span><span class="ring-check"></span><span class="ring-note"></span></div>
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

const todaySummary = {
  goals: {
    applied: { value: 2, goal: 5 },
    invites: { value: 15, goal: 15 },
    messages: { value: 0, goal: 5 },
  },
  needsAttention: 3,
  repliesWaiting: 4,
  browserQueue: { holding: 'Claude', waiting: 2 },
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
    expect(document.querySelector('#status-detail')?.textContent).toBe('');
    expect(document.body.textContent).not.toContain('One owned LinkedIn tab');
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

  it('seeds every ring arc empty in the markup so the first summary fills it', () => {
    const html = readFileSync('extension/popup.html', 'utf8');
    const arcs = html.match(/<circle class="ring-arc"[^>]*>/g) ?? [];
    const circumference = String(2 * Math.PI * 17);

    expect(arcs).toHaveLength(3);
    for (const arc of arcs) {
      expect(arc).toContain(`stroke-dasharray: ${circumference}`);
      expect(arc).toContain(`stroke-dashoffset: ${circumference}`);
    }
  });

  it('keeps ring arcs empty when the summary is unavailable', async () => {
    stubChrome(vi.fn().mockResolvedValue({ ok: true, status: ready }));

    popup = await import('../../extension/popup.js');
    await flush();

    for (const key of ['applied', 'invites', 'messages']) {
      const style = document.querySelector(`[data-ring="${key}"] .ring-arc`)?.getAttribute('style') ?? '';
      expect(style).toContain('stroke-dashoffset: 106.81415022205297');
    }
  });

  it('renders daily rings and attention rows from the status summary', async () => {
    const status = { ...ready, summary: todaySummary };
    stubChrome(vi.fn().mockResolvedValue({ ok: true, status }));

    popup = await import('../../extension/popup.js');
    await flush();

    const applied = document.querySelector('[data-ring="applied"]');
    expect(applied?.getAttribute('data-goal')).toBe('progress');
    const offset = Number(/stroke-dashoffset:\s*([\d.]+)/.exec(applied?.querySelector('.ring-arc')?.getAttribute('style') ?? '')?.[1]);
    expect(offset).toBeCloseTo(106.81415022205297 * 0.6, 10);
    expect(applied?.querySelector('.ring-value')?.textContent).toBe('2 / 5');

    const invites = document.querySelector('[data-ring="invites"]');
    expect(invites?.getAttribute('data-goal')).toBe('done');
    expect(invites?.querySelector('.ring-check')?.getAttribute('aria-hidden')).toBe('false');

    const messages = document.querySelector('[data-ring="messages"]');
    expect(messages?.getAttribute('data-goal')).toBe('idle');
    expect(messages?.querySelector('.ring-value')?.textContent).toBe('0 / 5');

    expect(document.querySelector('#needs-attention')?.textContent).toBe('3 approvals');
    expect(document.querySelector('#replies-waiting')?.textContent).toBe('4');
    expect(document.querySelector('#browser-queue')?.textContent).toBe('Claude · 2 waiting');
  });

  it('shows unavailable rings and rows when the summary is missing', async () => {
    stubChrome(vi.fn().mockResolvedValue({ ok: true, status: ready }));

    popup = await import('../../extension/popup.js');
    await flush();

    for (const id of ['applied', 'invites', 'messages']) {
      const ring = document.querySelector(`[data-ring="${id}"]`);
      expect(ring?.getAttribute('data-goal')).toBe('idle');
      expect(ring?.querySelector('.ring-value')?.textContent).toBe('— / —');
      expect(ring?.querySelector('.ring-check')?.getAttribute('aria-hidden')).toBe('true');
      expect(ring?.hasAttribute('hidden')).toBe(false);
    }
    expect(document.querySelector('#needs-attention')?.textContent).toBe('—');
    expect(document.querySelector('#replies-waiting')?.textContent).toBe('—');
    expect(document.querySelector('#browser-queue')?.textContent).toBe('—');
  });

  it('hides a ring whose daily goal is zero and never prints summary text', async () => {
    const status = {
      ...ready,
      summary: {
        ...todaySummary,
        goals: { ...todaySummary.goals, invites: { value: 0, goal: 0 } },
        needsAttention: 1,
        repliesWaiting: 2,
        browserQueue: { holding: null, waiting: 0 },
      },
    };
    stubChrome(vi.fn().mockResolvedValue({ ok: true, status }));

    popup = await import('../../extension/popup.js');
    await flush();

    expect(document.querySelector('[data-ring="invites"]')?.hasAttribute('hidden')).toBe(true);
    expect(document.querySelector('#needs-attention')?.textContent).toBe('1 approval');
    expect(document.querySelector('#browser-queue')?.textContent).toBe('Idle');
    expect(document.body.textContent).not.toMatch(/token|bearer|dashboard/i);
  });

  it('does not claim ready while the native bridge is still connecting', async () => {
    const idle = { ...ready, nativeBridge: 'connecting' };
    stubChrome(vi.fn().mockResolvedValue({ ok: true, status: idle }));

    popup = await import('../../extension/popup.js');
    await flush();

    expect(document.querySelector('#overall')?.textContent).toBe('Connecting…');
    expect(document.querySelector('#overall')?.getAttribute('data-state')).toBe('warn');
    expect(document.querySelector('#status-detail')?.textContent).toBe('Waiting for the native bridge');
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

  it('asks for an extension reload when the background has no status listener', async () => {
    vi.useFakeTimers();
    const sendMessage = vi.fn().mockResolvedValue(null);
    stubChrome(sendMessage);

    popup = await import('../../extension/popup.js');
    await vi.advanceTimersByTimeAsync(0);

    expect(document.querySelector('#overall')?.textContent).toBe('Reload extension');
    expect(document.querySelector('#status-detail')?.textContent).toBe('Reload the bridge at chrome://extensions, then reopen this popup');
    expect(document.querySelector('#last-error')?.textContent).toBe('Background has no status listener');
    expect(document.querySelector('#overall')?.getAttribute('data-state')).toBe('error');

    await vi.advanceTimersByTimeAsync(6_000);
    expect(sendMessage).toHaveBeenCalledTimes(1);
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
