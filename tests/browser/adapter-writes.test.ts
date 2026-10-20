import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

type Outcome = 'send' | 'pending-before' | 'connected-before' | 'no-confirmation' | 'no-composer';

function fakeSession(outcome: Outcome) {
  const clicks: string[] = [];
  let confirmed = false;
  const locator = {
    first: () => locator,
    click: async () => { clicks.push('click'); if (outcome === 'send') confirmed = true; },
    fill: async () => undefined,
    waitFor: async () => { if (outcome === 'no-composer' || (!confirmed && outcome === 'no-confirmation')) throw new Error('timeout'); },
    count: async () => (outcome === 'pending-before' || outcome === 'connected-before' ? 0 : 1),
    isVisible: async () => outcome !== 'pending-before' && outcome !== 'connected-before',
    getByText: () => locator,
  };
  const page = {
    goto: async () => null,
    url: () => 'https://www.linkedin.com/in/dana-reed/',
    content: async () => (
      outcome === 'pending-before'
        ? '<a href="https://www.linkedin.com/in/dana-reed/"><div aria-label="Dana Reed Verified Profile 2nd"><p>· 2nd</p><button>Pending</button></div></a>'
        : outcome === 'connected-before'
          ? '<a href="https://www.linkedin.com/in/dana-reed/"><div aria-label="Dana Reed Verified Profile 1st"><p>· 1st</p><button>Message</button></div></a>'
          : '<html></html>'
    ),
    waitForTimeout: async () => undefined,
    waitForSelector: async () => ({}),
    getByRole: () => locator,
    getByText: () => locator,
    locator: () => locator,
    screenshot: async () => undefined,
    keyboard: { press: async () => undefined },
  };
  const handle: SessionHandle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] } as never,
    page: page as never,
    close: async () => undefined,
  };
  return { handle, clicks };
}

describe('PlaywrightBrowser writes', () => {
  it('reports already_pending without clicking when the profile is pending', async () => {
    const { handle, clicks } = fakeSession('pending-before');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed')).resolves.toEqual({ status: 'already_pending' });
    expect(clicks).toHaveLength(0);
  });

  it('reports already_connected when the profile is 1st degree', async () => {
    const { handle, clicks } = fakeSession('connected-before');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed')).resolves.toEqual({ status: 'already_connected' });
    expect(clicks).toHaveLength(0);
  });

  it('reports sent when the send click is confirmed', async () => {
    const { handle } = fakeSession('send');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed', 'Hi Dana')).resolves.toEqual({ status: 'sent' });
  });

  it('reports ambiguous when the click happens without readable confirmation', async () => {
    const { handle, clicks } = fakeSession('no-confirmation');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed', 'Hi Dana')).resolves.toEqual({ status: 'ambiguous' });
    expect(clicks.length).toBeGreaterThan(0);
  });

  it('sends without a note when none is given', async () => {
    const { handle } = fakeSession('send');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed')).resolves.toEqual({ status: 'sent' });
  });

  it('raises a typed failure instead of ambiguous when the composer never opens', async () => {
    const { handle } = fakeSession('no-composer');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('dana-reed', 'Hello')).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });

  it('sends a message and reports sent', async () => {
    const { handle } = fakeSession('send');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('dana-reed', 'Hello')).resolves.toEqual({ status: 'sent' });
  });
});
