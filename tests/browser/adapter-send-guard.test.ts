import { describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';

function guardedSession() {
  const calls: string[] = [];
  const loc: Record<string, unknown> = {};
  const self = new Proxy(loc, {
    get: (_t, prop: string) => {
      if (prop === 'then') return undefined;
      if (['fill', 'type', 'click', 'press', 'pressSequentially'].includes(prop)) {
        return async () => { calls.push(prop); };
      }
      return () => self;
    },
  });
  const page = new Proxy({}, {
    get: (_t, prop: string) => {
      if (prop === 'goto') return async () => { calls.push('goto'); return null; };
      if (['fill', 'type', 'click'].includes(prop)) return async () => { calls.push(prop); };
      if (prop === 'keyboard') return { press: async () => { calls.push('press'); }, type: async () => { calls.push('type'); } };
      if (prop === 'url') return () => 'https://www.linkedin.com/in/dana/';
      if (prop === 'content') return async () => '<html></html>';
      return () => self;
    },
  });
  const handle: SessionHandle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] } as never,
    page: page as never,
    close: async () => undefined,
  };
  return { handle, calls };
}

describe('send guard', () => {
  it('sendMessage refuses forbidden characters before touching the page', async () => {
    const { handle, calls } = guardedSession();
    await expect(new PlaywrightBrowser(handle, '/tmp/lmcp-unused').sendMessage('dana', 'Hi [x]', 'Dana Reed'))
      .rejects.toMatchObject({ code: 'FORBIDDEN_CHARACTERS' });
    expect(calls).toEqual([]);
  });

  it('sendInvite refuses a note with forbidden characters before touching the page', async () => {
    const { handle, calls } = guardedSession();
    await expect(new PlaywrightBrowser(handle, '/tmp/lmcp-unused').sendInvite('dana', 'Hi <3'))
      .rejects.toMatchObject({ code: 'FORBIDDEN_CHARACTERS' });
    expect(calls).toEqual([]);
  });

  it('sendMessage and sendInvite refuse look-alike brackets NFKC leaves alone', async () => {
    for (const ch of ['\u3008', '\u2329', '\u27E8', '\u2039', '\u3010', '\u276E', '\uFF1C']) {
      const { handle, calls } = guardedSession();
      await expect(new PlaywrightBrowser(handle, '/tmp/lmcp-unused').sendMessage('dana', `Hi ${ch}Dana`, 'Dana Reed'))
        .rejects.toMatchObject({ code: 'FORBIDDEN_CHARACTERS' });
      await expect(new PlaywrightBrowser(handle, '/tmp/lmcp-unused').sendInvite('dana', `Hi ${ch}`))
        .rejects.toMatchObject({ code: 'FORBIDDEN_CHARACTERS' });
      expect(calls).toEqual([]);
    }
  });
});
