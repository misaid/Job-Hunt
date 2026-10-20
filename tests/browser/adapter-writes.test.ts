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

/**
 * Models two facts of the real LinkedIn DOM that the old fake did not:
 *  - the profile's Message action is a LINK (getByRole('link')), never a button;
 *  - the composer editor lives in a CHILD FRAME, not the main document, so the
 *    main document's locator for it never resolves.
 */
function fakeSession(outcome: Outcome) {
  const clicks: string[] = [];
  const pageRoles: string[] = [];
  const frameRoles: string[] = [];
  let confirmed = false;

  const locator = (kind: string) => {
    const self = {
      first: () => self,
      click: async () => { clicks.push(kind); if (outcome === 'send' && kind !== 'editor') confirmed = true; },
      fill: async () => undefined,
      waitFor: async () => { if (outcome === 'no-composer' || (outcome === 'no-confirmation' && !confirmed && kind === 'text')) throw new Error('timeout'); },
      count: async () => 1,
      isVisible: async () => true,
      getByText: () => self,
    };
    return self;
  };

  // The main document has no composer editor: count 0 and a waitFor that fails,
  // exactly as real profile HTML behaves (the editor is in a frame).
  const mainDocLocator = {
    first: () => mainDocLocator,
    click: async () => { clicks.push('main'); },
    fill: async () => undefined,
    waitFor: async () => { throw new Error('not in the main document'); },
    count: async () => 0,
    isVisible: async () => false,
    getByText: () => mainDocLocator,
  };

  const editor = locator('editor');
  const send = locator('send');
  const text = locator('text');
  const action = locator('action');
  const link = locator('link');

  const composer = {
    locator: () => editor,
    getByRole: (role: string) => { frameRoles.push(role); return send; },
    getByText: () => text,
  };
  const mainFrame = {
    locator: () => mainDocLocator,
    getByRole: () => text,
    getByText: () => text,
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
    getByRole: (role: string) => { pageRoles.push(role); return role === 'link' ? link : action; },
    getByText: () => text,
    locator: () => mainDocLocator,
    frames: () => (outcome === 'no-composer' ? [mainFrame] : [mainFrame, composer]),
    mainFrame: () => mainFrame,
    screenshot: async () => undefined,
    keyboard: { press: async () => undefined },
  };
  const handle: SessionHandle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] } as never,
    page: page as never,
    close: async () => undefined,
  };
  return { handle, clicks, pageRoles, frameRoles };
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

  it('clicks the Message LINK (not a button) and sends from the composer frame', async () => {
    const { handle, pageRoles, frameRoles } = fakeSession('send');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('dana-reed', 'Hello')).resolves.toEqual({ status: 'sent' });
    expect(pageRoles).toContain('link');
    expect(pageRoles).not.toContain('button');
    expect(frameRoles).toContain('button');
  });

  it('reports ambiguous when the message send is not confirmed', async () => {
    const { handle } = fakeSession('no-confirmation');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('dana-reed', 'Hello')).resolves.toEqual({ status: 'ambiguous' });
  });
});
