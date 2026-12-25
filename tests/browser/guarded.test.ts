import { describe, expect, it } from 'vitest';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';
import { withBrowserMutex } from '../../src/browser/guarded.js';
import type { Browser } from '../../src/browser/contract.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fakeBrowser(log: string[]): Browser {
  const names = ['info', 'ensure', 'searchPeople', 'resolveCompanyId', 'getProfile', 'checkRelationship', 'searchJobs', 'sendInvite', 'sendMessage', 'readThread', 'readThreadFull', 'readInboxList', 'closeOverlay', 'getJobDescription', 'isReady'];
  const o: Record<string, unknown> = {};
  for (const n of names) o[n] = async () => { log.push(`${n}:start`); await sleep(10); log.push(`${n}:end`); return undefined; };
  return o as unknown as Browser;
}

describe('withBrowserMutex', () => {
  it('never interleaves concurrent calls', async () => {
    const log: string[] = [];
    const b = withBrowserMutex(fakeBrowser(log), new BrowserMutex());
    await Promise.all([b.readThread('a', 'A'), b.sendMessage('a', 't', 'A')]);
    expect(log).toEqual(['readThread:start', 'readThread:end', 'sendMessage:start', 'sendMessage:end']);
  });

  it('wraps every method of the Browser interface', async () => {
    const log: string[] = [];
    const fake = fakeBrowser(log);
    const m = new BrowserMutex();
    const b = withBrowserMutex(fake, m);
    for (const key of Object.keys(fake) as Array<keyof Browser>) {
      expect(typeof b[key]).toBe('function');
      const seen: Array<string | null> = [];
      (fake as unknown as Record<string, unknown>)[key] = async () => { seen.push(m.current()); };
      await (b[key] as () => Promise<unknown>)();
      expect(seen).toEqual([key]);
    }
  });

  it('does not deadlock when wrapped calls run inside mutex.run with the same mutex', async () => {
    const log: string[] = [];
    const m = new BrowserMutex({ waitMs: 50 });
    const b = withBrowserMutex(fakeBrowser(log), m);
    await m.run('sendMessage', async () => {
      await b.readThread('a', 'A');
      await sleep(80);
      await b.sendMessage('a', 't', 'A');
    });
    expect(log).toEqual(['readThread:start', 'readThread:end', 'sendMessage:start', 'sendMessage:end']);
  });
});
