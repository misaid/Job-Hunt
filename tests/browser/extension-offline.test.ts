import { describe, expect, it } from 'vitest';
import { CdpExtensionBrowser } from '../../src/browser/extension/browser.js';
import { createCdpTransport, type CdpChannel, type CdpRequest, type CdpResponse } from '../../src/browser/extension/transport.js';
import { useTempDir } from '../helpers/temp.js';

const tmp = useTempDir();

class OfflineChannel implements CdpChannel {
  readonly sent: CdpRequest[] = [];
  isConnected(): boolean { return false; }
  send(msg: CdpRequest): void { this.sent.push(msg); }
  onResponse(_cb: (msg: CdpResponse) => void): () => void { return () => undefined; }
}

describe('CdpExtensionBrowser with no extension connected', () => {
  it('reports EXTENSION_OFFLINE quickly instead of a selector failure after timeouts', async () => {
    const channel = new OfflineChannel();
    const browser = new CdpExtensionBrowser(createCdpTransport(channel), { artifactsDir: tmp.dir });
    const started = Date.now();
    const failure = await browser.getProfile('dana-reed').catch((err: unknown) => err);
    expect(failure).toMatchObject({ code: 'EXTENSION_OFFLINE' });
    expect((failure as { remedy: string }).remedy).toMatch(/extension/i);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(channel.sent).toEqual([]);
  });

  it('is not ready, and says so, without waiting on a timeout', async () => {
    const browser = new CdpExtensionBrowser(createCdpTransport(new OfflineChannel()), { artifactsDir: tmp.dir });
    const started = Date.now();
    await expect(browser.isReady()).resolves.toEqual({ ready: false });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('marks an offline send as failed in the precheck, before anything was sent', async () => {
    const browser = new CdpExtensionBrowser(createCdpTransport(new OfflineChannel()), { artifactsDir: tmp.dir });
    await expect(browser.sendInvite('dana-reed')).rejects.toMatchObject({ code: 'EXTENSION_OFFLINE', details: { step: 'invite-precheck' } });
    await expect(browser.sendMessage('dana-reed', 'Hello Dana', 'Dana Reed')).rejects.toMatchObject({ code: 'EXTENSION_OFFLINE', details: { step: 'message-precheck' } });
  });
});
